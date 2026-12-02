import { getFirebaseAdminAuth, getFirestoreClient, FieldValue } from './firebase.js';
import { authenticateOperator } from './operator-auth.js';
import { normalizeLoginId, syntheticEmailForLoginId } from './login-id-reservation.js';
import { recordAuditLog } from './audit.js';

export async function getProvisioningStatus({ loginId }) {
  const normId = normalizeLoginId(loginId);
  if (normId.length < 3 || normId.length > 48) {
    throw new Error('Login ID must be 3–48 characters (letters, numbers, ., _, -).');
  }

  const auth = getFirebaseAdminAuth();
  const db = getFirestoreClient();
  const email = syntheticEmailForLoginId(normId);

  let authUser = null;
  try {
    authUser = await auth.getUserByEmail(email);
  } catch {
    authUser = null;
  }

  const loginDocRef = db.collection('login_ids').doc(normId);
  const loginSnap = await loginDocRef.get();
  const loginData = loginSnap.exists ? loginSnap.data() : null;

  let userProfile = null;
  if (authUser) {
    const profileSnap = await db.collection('users').doc(authUser.uid).get();
    userProfile = profileSnap.exists ? profileSnap.data() : null;
  } else if (loginData?.uid) {
    const profileSnap = await db.collection('users').doc(loginData.uid).get();
    userProfile = profileSnap.exists ? profileSnap.data() : null;
  }

  let statusSummary = 'CLEAN';
  if (authUser && userProfile && loginData?.state === 'ACTIVE' && !authUser.disabled) {
    statusSummary = 'HEALTHY_ACTIVE';
  } else if (authUser && !userProfile) {
    statusSummary = 'ORPHAN_AUTH_ACCOUNT';
  } else if (!authUser && loginData) {
    statusSummary = 'INCOMPLETE_RESERVATION';
  } else if (authUser || loginData || userProfile) {
    statusSummary = 'MISMATCH_OR_RECOVERY_REQUIRED';
  }

  return {
    loginId: normId,
    email,
    authUid: authUser ? authUser.uid : null,
    authDisabled: authUser ? Boolean(authUser.disabled) : null,
    hasProfile: Boolean(userProfile),
    profileStatus: userProfile?.status || null,
    reservationState: loginData ? loginData.state || 'LEGACY_NO_STATE' : null,
    reservationOperationId: loginData?.operationId || null,
    statusSummary
  };
}

export async function recoverProvisioningOperation({
  loginId,
  operationId = 'manual-check',
  disableOrphan = false,
  confirmDisable = false
}) {
  const normId = normalizeLoginId(loginId);
  console.log(`[RECOVERY] Inspecting state for Login ID: ${normId} (Operation: ${operationId})`);

  const inspection = await getProvisioningStatus({ loginId: normId });

  console.log(
    `[RECOVERY STATUS] Auth User: ${inspection.authUid || 'NOT FOUND'} (Disabled: ${inspection.authDisabled}), Firestore Profile: ${inspection.hasProfile ? 'EXISTS' : 'MISSING'}, Login Reservation State: ${inspection.reservationState || 'NONE'}, Summary: ${inspection.statusSummary}`
  );

  if (!disableOrphan) {
    return {
      ...inspection,
      disabledOrphanApplied: false
    };
  }

  // Explicit Orphan Disable Workflow (NEVER calls auth.deleteUser)
  if (confirmDisable !== true) {
    throw new Error(
      'Recovery disable aborted: Explicit confirmation (confirmDisable: true) is required to disable an orphan Auth account.'
    );
  }

  const operator = await authenticateOperator();

  if (!inspection.authUid) {
    throw new Error(`No Firebase Auth account exists for "${inspection.email}". Nothing to disable.`);
  }

  if (inspection.hasProfile) {
    throw new Error(
      `Refusing to disable Auth account (${inspection.authUid}): An employee Firestore profile exists for "${normId}". Active or profiled employee accounts cannot be disabled via orphan recovery.`
    );
  }

  const auth = getFirebaseAdminAuth();
  const db = getFirestoreClient();

  if (!inspection.authDisabled) {
    await auth.updateUser(inspection.authUid, { disabled: true });
  }

  await db.collection('login_ids').doc(normId).set(
    {
      loginId: normId,
      uid: inspection.authUid,
      operationId,
      state: 'DISABLED_ORPHAN',
      disabledByOperator: operator.operatorEmail,
      disabledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    },
    { merge: true }
  );

  await recordAuditLog({
    operationId,
    operatorEmail: operator.operatorEmail,
    adminUid: operator.adminUid,
    employeeUid: inspection.authUid,
    loginId: normId,
    action: 'RECOVER_DISABLE_ORPHAN',
    result: 'SUCCESS',
    details: { previousReservationState: inspection.reservationState }
  });

  console.log(
    `[RECOVERY ACTION] Disabled orphan Auth user UID ${inspection.authUid} (loginId: ${normId}). Auth record preserved (never deleted).`
  );

  return {
    ...inspection,
    authDisabled: true,
    reservationState: 'DISABLED_ORPHAN',
    disabledOrphanApplied: true
  };
}
