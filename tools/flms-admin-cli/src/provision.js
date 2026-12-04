import { authenticateOperator } from './operator-auth.js';
import { getFirebaseAdminAuth, getFirestoreClient, FieldValue } from './firebase.js';
import { generateSecureTempPassword } from './password-generator.js';
import {
  normalizeLoginId,
  reserveLoginId,
  finalizeLoginReservation,
  markReservationFailed,
  assertLoginReservationAvailable,
  syntheticEmailForLoginId
} from './login-id-reservation.js';
import { recordAuditLog } from './audit.js';

const VALID_ROLES = new Set(['RM', 'LO', 'BM', 'CPA', 'COO', 'CEO', 'ADMIN']);

export async function executeProvisioning({
  loginId,
  name,
  mobile,
  role,
  designation,
  branchId,
  branchName,
  contactEmail = '',
  department = 'Field Sales',
  reportsTo = 'Branch Manager',
  monthlyTarget = 20,
  monthlyVolumeTarget = 5000000,
  tempPassword: requestedTempPassword = '',
  tempPasswordExpiryHours = 24,
  dryRun = false,
  suppressSecretStdout = false,
  operationId: customOperationId = ''
}) {
  const operationId =
    customOperationId || `OP-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  console.log(`[INIT] Starting FLMS Employee Provisioning (Operation ID: ${operationId})`);

  // 1. Authenticate Operator via ADC & /admins
  console.log('[AUTH] Authenticating Google operator via ADC...');
  const operator = await authenticateOperator();
  console.log(
    `[AUTH] Verified operator: ${operator.operatorEmail} (Role: ${operator.role}, UID: ${operator.adminUid})`
  );

  // 2. Validate Employee Details
  const cleanRole = String(role || '').trim().toUpperCase();
  if (!VALID_ROLES.has(cleanRole)) {
    throw new Error(
      `Invalid role "${cleanRole}". Allowed: ${Array.from(VALID_ROLES).join(', ')}`
    );
  }
  if (cleanRole === 'ADMIN' || cleanRole === 'OWNER' || cleanRole === 'SUPER_ADMIN') {
    if (operator.role !== 'OWNER' && operator.role !== 'SUPER_ADMIN') {
      throw new Error(
        'Access Denied: Only SUPER_ADMIN or OWNER can provision administrative accounts.'
      );
    }
  }

  const cleanMobile = String(mobile || '').replace(/\D/g, '');
  if (cleanMobile.length < 10 || cleanMobile.length > 15) {
    throw new Error('Invalid mobile number. Must be 10–15 digits.');
  }

  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) {
    throw new Error('Employee full name is required (min 2 characters).');
  }

  const normId = normalizeLoginId(loginId);
  if (normId.length < 3 || normId.length > 48) {
    throw new Error('Login ID must be 3–48 characters (letters, numbers, ., _, -).');
  }
  const authEmail = syntheticEmailForLoginId(normId);

  const db = getFirestoreClient();
  const auth = getFirebaseAdminAuth();

  // Validate Branch against master data
  if (!branchId || typeof branchId !== 'string') {
    throw new Error('Branch ID is required.');
  }
  const branchDoc = await db.collection('branches').doc(branchId).get();
  if (!branchDoc.exists) {
    throw new Error(`Invalid branch: Branch "${branchId}" does not exist in master data.`);
  }
  const branchData = branchDoc.data() || {};
  if (branchData.active === false || branchData.archived === true) {
    throw new Error(
      `Invalid or inactive branch: Branch "${branchId}" is disabled or archived.`
    );
  }
  const resolvedBranchName = branchName || branchData.name || 'Default Branch';

  // Read-only reservation availability check before any dry-run exit or Auth creation
  const existingLoginSnap = await db.collection('login_ids').doc(normId).get();
  if (existingLoginSnap.exists) {
    assertLoginReservationAvailable(existingLoginSnap.data(), normId, operationId);
  }

  // Check if Auth account already exists
  let existingAuth = null;
  try {
    existingAuth = await auth.getUserByEmail(authEmail);
  } catch (lookupErr) {
    if (lookupErr?.code && lookupErr.code !== 'auth/user-not-found') {
      throw lookupErr;
    }
    existingAuth = null;
  }
  if (existingAuth) {
    throw new Error(
      `Auth account for email "${authEmail}" already exists. Cannot overwrite existing user.`
    );
  }

  if (dryRun) {
    console.log('[DRY-RUN] Validation passed successfully. No writes executed.');
    return {
      dryRun: true,
      operationId,
      loginId: normId,
      authEmail,
      name: cleanName,
      role: cleanRole,
      branchId,
      branchName: resolvedBranchName
    };
  }

  // 3. Reserve Login ID transactionally
  console.log(`[RESERVE] Reserving login ID "${normId}" in Firestore...`);
  let reservationAcquired = false;
  await reserveLoginId({
    loginId: normId,
    operationId,
    operatorEmail: operator.operatorEmail
  });
  reservationAcquired = true;

  const expiryHoursNum = Number(tempPasswordExpiryHours);
  const clampedExpiryHours = Number.isFinite(expiryHoursNum)
    ? Math.min(168, Math.max(1, Math.round(expiryHoursNum)))
    : 24;

  let tempPassword = '';
  if (requestedTempPassword && String(requestedTempPassword).trim().length > 0) {
    const candidate = String(requestedTempPassword);
    if (
      candidate.length < 10 ||
      !/[A-Z]/.test(candidate) ||
      !/[a-z]/.test(candidate) ||
      !/[0-9]/.test(candidate) ||
      !/[^A-Za-z0-9]/.test(candidate)
    ) {
      throw new Error(
        'Custom temporary password must be at least 10 characters with uppercase, lowercase, digit, and special character.'
      );
    }
    tempPassword = candidate;
  } else {
    tempPassword = generateSecureTempPassword(14);
  }
  let newUid = '';

  try {
    // 4. Create Firebase Auth User
    console.log('[AUTH] Creating Firebase Authentication user...');
    const userRecord = await auth.createUser({
      email: authEmail,
      password: tempPassword,
      displayName: cleanName,
      emailVerified: false
    });
    newUid = userRecord.uid;
    console.log(`[AUTH] Created Firebase Auth user UID: ${newUid}`);

    // 5. Create Firestore User Profile in Named Database
    console.log('[FIRESTORE] Creating employee profile in named database...');
    if (process.env.TEST_SIMULATE_PROFILE_FAILURE === 'true') {
      throw new Error('SIMULATED_FIRESTORE_WRITE_FAILURE');
    }
    const empCode = `FLMS-${normId.toUpperCase().slice(0, 10)}`;
    const expiresAt = new Date(Date.now() + clampedExpiryHours * 3600 * 1000);

    const profilePayload = {
      userId: newUid,
      employeeId: empCode,
      loginId: normId,
      name: cleanName,
      email: authEmail,
      contactEmail: String(contactEmail || '').trim(),
      mobile: cleanMobile,
      role: cleanRole,
      designation: String(designation || cleanRole).trim(),
      department: String(department || 'Field Sales').trim(),
      branchId,
      branchName: resolvedBranchName,
      reportsTo: reportsTo || 'Branch Manager',
      status: 'ACTIVE',
      archived: false,
      authLinkedPassword: true,
      mustChangePassword: true,
      tempPasswordUsed: false,
      tempPasswordIssuedAt: FieldValue.serverTimestamp(),
      tempPasswordExpiresAt: expiresAt,
      monthlyTarget: Math.max(0, Number(monthlyTarget || 20)),
      monthlyVolumeTarget: Math.max(0, Number(monthlyVolumeTarget || 5000000)),
      biometricEnabled: false,
      notificationsEnabled: true,
      darkThemeEnabled: false,
      createdBy: operator.adminUid,
      createdByName: operator.operatorEmail,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };

    await db.collection('users').doc(newUid).set(profilePayload);

    if (cleanRole === 'ADMIN') {
      await db.collection('admins').doc(newUid).set({
        uid: newUid,
        email: authEmail,
        role: 'ADMIN',
        isOwner: false,
        status: 'active',
        grantedBy: operator.adminUid,
        createdAt: FieldValue.serverTimestamp()
      });
    }

    // 6. Finalize Login Reservation
    console.log('[RESERVE] Finalizing login ID reservation...');
    if (process.env.TEST_SIMULATE_FINALIZATION_FAILURE === 'true') {
      throw new Error('SIMULATED_FINALIZATION_FAILURE');
    }
    await finalizeLoginReservation({
      loginId: normId,
      uid: newUid,
      operationId
    });

    // 7. Record Audit Log (non-fatal if Firestore logging fails after provisioning succeeds)
    console.log('[AUDIT] Recording success audit log...');
    const auditResult = await recordAuditLog({
      operationId,
      operatorEmail: operator.operatorEmail,
      adminUid: operator.adminUid,
      employeeUid: newUid,
      loginId: normId,
      action: 'PROVISION_EMPLOYEE',
      result: 'SUCCESS',
      details: { role: cleanRole, branchId }
    });
    const auditRecorded = Boolean(auditResult.localRecorded && auditResult.firestoreRecorded);

    if (!suppressSecretStdout) {
      console.log('\n========================================');
      console.log('EMPLOYEE PROVISIONING SUCCESSFUL');
      console.log(`Login ID:           ${normId}`);
      console.log(`Synthetic Email:    ${authEmail}`);
      console.log(`Assigned UID:       ${newUid}`);
      console.log(`Temporary Password: ${tempPassword}`);
      console.log(
        'IMPORTANT: Provide this temporary password securely to the employee. It will not be shown again.'
      );
      console.log('========================================\n');
    } else {
      console.log(
        `[SUCCESS] Employee "${normId}" (UID: ${newUid}) provisioned via Local Admin Bridge (Operation ID: ${operationId}).`
      );
    }

    return {
      success: true,
      operationId,
      loginId: normId,
      authEmail,
      uid: newUid,
      role: cleanRole,
      branchId,
      branchName: resolvedBranchName,
      tempPassword,
      tempPasswordExpiresAtIso: expiresAt.toISOString(),
      auditRecorded
    };
  } catch (err) {
    console.error(`[ERROR] Provisioning failed during execution: ${err.message}`);
    if (newUid) {
      // Disable the newly created unlinked account so it cannot be abused (never delete)
      await auth.updateUser(newUid, { disabled: true }).catch(() => {});
      const loginDocRef = db.collection('login_ids').doc(normId);
      await loginDocRef
        .set(
          {
            loginId: normId,
            uid: newUid,
            operationId,
            state: 'RECOVERY_REQUIRED',
            failureReason: err.message,
            updatedAt: FieldValue.serverTimestamp()
          },
          { merge: true }
        )
        .catch(() => {});
    } else if (reservationAcquired) {
      await markReservationFailed({
        loginId: normId,
        operationId,
        reason: err.message
      }).catch(() => {});
    }

    await recordAuditLog({
      operationId,
      operatorEmail: operator.operatorEmail,
      adminUid: operator.adminUid,
      employeeUid: newUid || null,
      loginId: normId,
      action: 'PROVISION_EMPLOYEE',
      result: 'FAILED',
      details: { error: err.message }
    }).catch(() => {});

    throw err;
  }
}
