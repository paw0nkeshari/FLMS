/**
 * FLMS Secure Staging Bootstrap CLI
 * Idempotently provisions staging Owner, branches, and test employees in flms-staging-2026 / (default).
 * Defaults to DRY-RUN. Requires --execute and --confirm-project flms-staging-2026 to commit writes.
 *
 * Manual Recovery Procedure (for interrupted or RECOVERY_REQUIRED operations):
 * 1. Inspect unresolved operations, lock ownership, and account linkage safely (zero writes):
 *      npm run bootstrap:staging -- --inspect-recovery [--operation-id <opId>]
 * 2. Review any disabled incomplete Auth accounts, ambiguous Auth creation records,
 *    owned orphaned login_ids/{loginId} reservations, or incomplete staging_bootstrap_records/{uid}
 *    documents reported by the inspection. Never delete or overwrite foreign conflicts.
 * 3. Manually remediate only owned incomplete Firestore artifacts in Firebase Console / authorized
 *    admin workflow for project "flms-staging-2026" database "(default)".
 *    NEVER delete Firebase Auth accounts automatically; keep disabled or remediate carefully.
 * 4. Once all affected accounts are verified LINKED (or incomplete/ambiguous Auth accounts are
 *    confirmed disabled/resolved) and owned orphaned artifacts are cleared, resolve manually:
 *      npm run bootstrap:staging -- --resolve-operation --operation-id <opId> --execute --confirm-project flms-staging-2026 [--confirm-process-stopped]
 */

import crypto from 'node:crypto';
import {
  STAGING_PROJECT_ID,
  STAGING_DATABASE_ID,
  DEFAULT_PROJECT_ID as PRODUCTION_PROJECT_ID,
  getProjectId,
  getDatabaseId,
  getStagingFirebaseClients,
  assertStagingClientBindings
} from './firebase.js';
import { generateSecureTempPassword } from './password-generator.js';
import { resolveHumanOperatorEmail } from './operator-auth.js';
import { normalizeLoginId, syntheticEmailForLoginId } from './login-id-reservation.js';

export const STAGING_LOCK_PATH = 'staging_bootstrap_locks/active_operation';

export const STAGING_BRANCHES = [
  { branchId: 'br_mumbai', name: 'Mumbai Staging Branch', region: 'West' },
  { branchId: 'br_delhi', name: 'Delhi Staging Branch', region: 'North' }
];

export const STAGING_OWNER_SPEC = {
  loginId: 'staging_owner',
  name: 'Staging Owner Admin',
  role: 'OWNER',
  branchId: 'br_mumbai',
  branchName: 'Mumbai Staging Branch'
};

export const STAGING_EMPLOYEES = [
  {
    loginId: 'rm_mumbai_1',
    name: 'Aarav Mumbai RM',
    role: 'RM',
    branchId: 'br_mumbai',
    branchName: 'Mumbai Staging Branch'
  },
  {
    loginId: 'rm_delhi_1',
    name: 'Vikram Delhi RM',
    role: 'RM',
    branchId: 'br_delhi',
    branchName: 'Delhi Staging Branch'
  }
];

const CI_ENV_VARS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'JENKINS_URL',
  'TF_BUILD',
  'BUILDKITE',
  'CIRCLECI'
];

function getCanonicalSpecByLoginId(loginId) {
  const all = [STAGING_OWNER_SPEC, ...STAGING_EMPLOYEES];
  return all.find((s) => normalizeLoginId(s.loginId) === normalizeLoginId(loginId)) || null;
}

/**
 * Redacts generated temporary passwords and sensitive strings from messages before logging or throwing.
 */
export function sanitizeSecretOutput(message, secretValues = []) {
  let sanitized = String(message || 'Unknown error');
  for (const secret of secretValues) {
    if (secret && typeof secret === 'string' && secret.length >= 4) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }
  return sanitized;
}

/**
 * Builds a sanitized error message including nested error cause text without leaking secrets.
 */
function buildSanitizedErrorMessage(err, secretValues = []) {
  const msg = sanitizeSecretOutput(err?.message || 'Unknown error', secretValues);
  if (err?.cause) {
    const rawCause = typeof err.cause === 'object' ? err.cause.message || String(err.cause) : String(err.cause);
    const safeCause = sanitizeSecretOutput(rawCause, secretValues);
    if (safeCause && !msg.includes(safeCause)) {
      return `${msg} (cause: ${safeCause})`;
    }
  }
  return msg;
}

/**
 * Throws a clean Error whose message and cause are fully redacted. Never rethrows raw secret-bearing errors.
 */
function throwSanitizedError(err, secretValues = []) {
  const safeMsg = buildSanitizedErrorMessage(err, secretValues);
  const sanitizedErr = new Error(safeMsg);
  if (err?.code !== undefined) {
    sanitizedErr.code = err.code;
  }
  throw sanitizedErr;
}

/**
 * Enforces that --execute runs only on an interactive local terminal and never inside automated CI logs.
 */
export function assertSafeCredentialPresentation({ dryRun, isCi, isInteractiveTty } = {}) {
  if (dryRun) {
    return;
  }

  const detectedCi =
    isCi !== undefined
      ? Boolean(isCi)
      : CI_ENV_VARS.some((key) => {
          const val = String(process.env[key] || '').trim().toLowerCase();
          return val !== '' && val !== 'false' && val !== '0';
        });

  if (detectedCi) {
    throw new Error(
      'CRITICAL SECURITY ABORT: Automated CI environment detected during --execute mode. Staging bootstrap must run in an authorized local interactive admin workstation so one-time temporary credentials are never written to CI logs.'
    );
  }

  const interactive =
    isInteractiveTty !== undefined
      ? Boolean(isInteractiveTty)
      : Boolean(process.stdout?.isTTY && process.stdin?.isTTY);

  if (!interactive) {
    throw new Error(
      'CRITICAL SECURITY ABORT: Safe interactive TTY terminal is unavailable for --execute mode. Aborting before creating accounts so temporary credentials are never lost or leaked into non-interactive logs.'
    );
  }
}

/**
 * Strictly requires Firestore DocumentReference.create() to prevent accidental overwrites.
 */
export async function atomicCreateDoc(docRef, data) {
  if (!docRef || typeof docRef.create !== 'function') {
    throw new Error(
      `CRITICAL SECURITY ERROR: DocumentReference for "${docRef?.path || 'unknown'}" does not support atomic create(). Silent downgrade to set() is strictly forbidden.`
    );
  }
  return await docRef.create(data);
}

/**
 * Updates an operation record only after verifying it exists and matches operationId + staging project/database.
 */
export async function updateVerifiedOperationRecord(opRef, expectedOperationId, updateData) {
  if (!opRef || typeof opRef.get !== 'function' || typeof opRef.update !== 'function') {
    throw new Error(
      `CRITICAL SECURITY ERROR: Operation DocumentReference for "${opRef?.path || 'unknown'}" does not support verified update(). Silent downgrade to set() is strictly forbidden.`
    );
  }

  const snap = await opRef.get();
  if (!snap || !snap.exists) {
    throw new Error(
      `CRITICAL SECURITY ERROR: Operation record "${expectedOperationId}" does not exist. Refusing to create via update.`
    );
  }

  const existing = snap.data() || {};
  if (
    existing.operationId !== expectedOperationId ||
    existing.projectId !== STAGING_PROJECT_ID ||
    existing.databaseId !== STAGING_DATABASE_ID
  ) {
    throw new Error(
      `CRITICAL SECURITY ERROR: Operation record "${expectedOperationId}" failed provenance verification (found operationId="${existing.operationId}", projectId="${existing.projectId}", databaseId="${existing.databaseId}"). Refusing to overwrite.`
    );
  }

  return await opRef.update(updateData);
}

/**
 * Atomically acquires the single-operation staging bootstrap lock and creates the operation record.
 * Never takes over an existing lock regardless of age.
 */
export async function acquireBootstrapLockAndCreateOperation(
  db,
  { operationId, operatorEmail, stage, step }
) {
  if (!db || typeof db.runTransaction !== 'function') {
    throw new Error(
      'CRITICAL SECURITY ERROR: Firestore client does not support runTransaction() for atomic lock acquisition. Non-transactional locking is forbidden.'
    );
  }

  const lockRef = db.doc(STAGING_LOCK_PATH);
  const opRef = db.doc(`staging_bootstrap_operations/${operationId}`);

  await db.runTransaction(async (tx) => {
    if (!tx || typeof tx.get !== 'function' || typeof tx.create !== 'function') {
      throw new Error(
        'CRITICAL SECURITY ERROR: Firestore transaction does not support get() and atomic create().'
      );
    }

    const lockSnap = await tx.get(lockRef);
    if (lockSnap && lockSnap.exists) {
      const existingLock = lockSnap.data() || {};
      throw new Error(
        `CRITICAL SECURITY ABORT: Staging bootstrap lock "${STAGING_LOCK_PATH}" is already held by operation "${existingLock.operationId || 'unknown'}" (status="${existingLock.status || 'unknown'}", acquiredAt="${existingLock.acquiredAt || 'unknown'}"). Concurrent execution and stale lock auto-takeover are strictly forbidden.`
      );
    }

    const nowIso = new Date().toISOString();
    await tx.create(lockRef, {
      lockId: 'active_operation',
      operationId,
      projectId: STAGING_PROJECT_ID,
      databaseId: STAGING_DATABASE_ID,
      status: 'IN_PROGRESS',
      operatorEmail,
      acquiredAt: nowIso,
      updatedAt: nowIso
    });

    await tx.create(opRef, {
      operationId,
      status: 'IN_PROGRESS',
      stage,
      step,
      provisioningStarted: false,
      projectId: STAGING_PROJECT_ID,
      databaseId: STAGING_DATABASE_ID,
      operatorEmail,
      accountIntents: [],
      affectedUids: [],
      accountStages: [],
      ambiguousAuthCreations: [],
      foreignConflictArtifacts: [],
      startedAt: nowIso,
      updatedAt: nowIso
    });
  });
}

/**
 * Updates the staging bootstrap lock status only if held by expectedOperationId for flms-staging-2026/(default).
 */
export async function updateOwnedBootstrapLockStatus(db, expectedOperationId, nextStatus) {
  if (!db || typeof db.runTransaction !== 'function') {
    throw new Error(
      'CRITICAL SECURITY ERROR: Firestore client does not support runTransaction() for lock update.'
    );
  }

  const lockRef = db.doc(STAGING_LOCK_PATH);
  await db.runTransaction(async (tx) => {
    if (!tx || typeof tx.get !== 'function' || typeof tx.update !== 'function') {
      throw new Error(
        'CRITICAL SECURITY ERROR: Firestore transaction does not support get() and update().'
      );
    }

    const lockSnap = await tx.get(lockRef);
    if (!lockSnap || !lockSnap.exists) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Staging bootstrap lock "${STAGING_LOCK_PATH}" does not exist for operation "${expectedOperationId}".`
      );
    }

    const existing = lockSnap.data() || {};
    if (
      existing.lockId !== 'active_operation' ||
      existing.operationId !== expectedOperationId ||
      existing.projectId !== STAGING_PROJECT_ID ||
      existing.databaseId !== STAGING_DATABASE_ID
    ) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Lock ownership verification failed (held by "${existing.operationId || 'unknown'}", expected "${expectedOperationId}"). Refusing to modify lock.`
      );
    }

    await tx.update(lockRef, {
      status: nextStatus,
      updatedAt: new Date().toISOString()
    });
  });
}

/**
 * Releases the staging bootstrap lock transactionally only after verifying ownership by expectedOperationId.
 */
export async function releaseOwnedBootstrapLock(
  db,
  expectedOperationId,
  { allowAbsent = false } = {}
) {
  if (!db || typeof db.runTransaction !== 'function') {
    throw new Error(
      'CRITICAL SECURITY ERROR: Firestore client does not support runTransaction() for lock release.'
    );
  }

  const lockRef = db.doc(STAGING_LOCK_PATH);
  return await db.runTransaction(async (tx) => {
    if (!tx || typeof tx.get !== 'function' || typeof tx.delete !== 'function') {
      throw new Error(
        'CRITICAL SECURITY ERROR: Firestore transaction does not support get() and delete().'
      );
    }

    const lockSnap = await tx.get(lockRef);
    if (!lockSnap || !lockSnap.exists) {
      if (allowAbsent) {
        return { released: false, reason: 'absent' };
      }
      throw new Error(
        `CRITICAL SECURITY ABORT: Staging bootstrap lock "${STAGING_LOCK_PATH}" is missing for operation "${expectedOperationId}".`
      );
    }

    const existing = lockSnap.data() || {};
    if (
      existing.lockId !== 'active_operation' ||
      existing.operationId !== expectedOperationId ||
      existing.projectId !== STAGING_PROJECT_ID ||
      existing.databaseId !== STAGING_DATABASE_ID
    ) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Lock ownership mismatch (held by "${existing.operationId || 'unknown'}", expected "${expectedOperationId}"). Refusing to release foreign lock.`
      );
    }

    await tx.delete(lockRef);
    return { released: true };
  });
}

/**
 * Atomically updates an operation record (COMPLETED, MANUALLY_RESOLVED, or clean FAILED)
 * and deletes its owned active lock within the same Firestore transaction.
 * Uses real Firestore transaction ordering: all reads precede all writes.
 */
export async function finalizeOperationAndReleaseOwnedLock(
  db,
  { operationId, nextStatus, updateData = {} }
) {
  if (!['COMPLETED', 'MANUALLY_RESOLVED', 'FAILED'].includes(nextStatus)) {
    throw new Error(
      `CRITICAL SECURITY ERROR: Invalid finalization status "${nextStatus}". Expected COMPLETED, MANUALLY_RESOLVED, or FAILED.`
    );
  }

  if (!db || typeof db.runTransaction !== 'function') {
    throw new Error(
      'CRITICAL SECURITY ERROR: Firestore client does not support runTransaction() for atomic operation finalization and lock release.'
    );
  }

  const expectedOpPath = `staging_bootstrap_operations/${operationId}`;
  const opRef = db.doc(expectedOpPath);
  const lockRef = db.doc(STAGING_LOCK_PATH);

  return await db.runTransaction(async (tx) => {
    if (
      !tx ||
      typeof tx.get !== 'function' ||
      typeof tx.update !== 'function' ||
      typeof tx.delete !== 'function'
    ) {
      throw new Error(
        'CRITICAL SECURITY ERROR: Firestore transaction does not support get(), update(), and delete().'
      );
    }

    // All reads must occur before any writes (Firestore transaction API semantics)
    const opSnap = await tx.get(opRef);
    const lockSnap = await tx.get(lockRef);

    if (!opSnap || !opSnap.exists) {
      throw new Error(
        `CRITICAL SECURITY ERROR: Operation record "${operationId}" does not exist. Refusing to finalize or release lock.`
      );
    }

    const docId = opSnap.id || expectedOpPath.split('/').pop();
    const existingOp = opSnap.data() || {};
    if (
      opRef.path !== expectedOpPath ||
      docId !== operationId ||
      existingOp.operationId !== operationId ||
      existingOp.projectId !== STAGING_PROJECT_ID ||
      existingOp.databaseId !== STAGING_DATABASE_ID
    ) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation record "${operationId}" failed provenance verification (path="${opRef.path}", id="${docId}", operationId="${existingOp.operationId}", projectId="${existingOp.projectId}", databaseId="${existingOp.databaseId}").`
      );
    }

    if (!lockSnap || !lockSnap.exists) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Staging bootstrap lock "${STAGING_LOCK_PATH}" is missing for operation "${operationId}". Missing lock cannot finalize or resolve an operation.`
      );
    }

    const existingLock = lockSnap.data() || {};
    if (
      existingLock.lockId !== 'active_operation' ||
      existingLock.operationId !== operationId ||
      existingLock.projectId !== STAGING_PROJECT_ID ||
      existingLock.databaseId !== STAGING_DATABASE_ID
    ) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Lock ownership mismatch (held by "${existingLock.operationId || 'unknown'}", expected "${operationId}"). Refusing to release foreign lock.`
      );
    }

    await tx.update(opRef, {
      ...updateData,
      status: nextStatus,
      updatedAt: new Date().toISOString()
    });
    await tx.delete(lockRef);

    return {
      operationId,
      status: nextStatus,
      lockReleased: true
    };
  });
}

async function safeReadDoc(db, path) {
  try {
    const snap = await db.doc(path).get();
    return { ok: true, snap };
  } catch (err) {
    return { ok: false, error: err?.message || 'Firestore read error' };
  }
}

async function safeReadAuthByUid(auth, uid) {
  try {
    const user = await auth.getUser(uid);
    return { ok: true, user };
  } catch (err) {
    if (err?.code === 'auth/user-not-found' || String(err?.message || '').includes('user-not-found')) {
      return { ok: true, user: null };
    }
    return { ok: false, error: err?.message || 'Auth getUser read error' };
  }
}

/**
 * Validates that a referenced staging_bootstrap_operations/{operationId} read exists
 * and matches exact staging projectId (flms-staging-2026), databaseId ((default)), and operationId.
 */
export function validateOperationRecordRead(opRead, expectedOperationId) {
  if (!expectedOperationId || typeof expectedOperationId !== 'string' || expectedOperationId.trim() === '') {
    return { status: 'MISSING_ID', data: null, reason: 'Empty or missing operationId' };
  }
  if (!opRead) {
    return { status: 'UNVERIFIED', data: null, reason: 'Operation record was not read for verification' };
  }
  if (!opRead.ok) {
    return { status: 'UNKNOWN', data: null, error: opRead.error || 'Operation read failed' };
  }
  if (!opRead.snap || !opRead.snap.exists) {
    return { status: 'MISSING', data: null, reason: `Referenced operation "${expectedOperationId}" does not exist` };
  }

  const data = opRead.snap.data() || {};
  const docId = opRead.snap.id || expectedOperationId;
  if (
    docId !== expectedOperationId ||
    data.operationId !== expectedOperationId ||
    data.projectId !== STAGING_PROJECT_ID ||
    data.databaseId !== STAGING_DATABASE_ID
  ) {
    return {
      status: 'INVALID',
      data,
      reason: `Referenced operation "${expectedOperationId}" failed provenance check (docId="${docId}", operationId="${data.operationId}", projectId="${data.projectId}", databaseId="${data.databaseId}")`
    };
  }

  return { status: 'VALID', data };
}

/**
 * Classifies login_ids/{loginId} ownership strictly into MISSING, UNKNOWN, OWNED_INCOMPLETE, or FOREIGN_CONFLICT.
 * Never treats a non-empty operationId string alone as proof of ownership; validates the referenced operation record.
 */
export function classifyLoginReservationOwnership(
  loginRead,
  expectedUid,
  expectedLoginId,
  expectedOperationId = null,
  operationRead = null
) {
  if (!loginRead || !loginRead.ok) {
    return { status: 'UNKNOWN', data: null, error: loginRead?.error || 'Read failed' };
  }
  if (!loginRead.snap || !loginRead.snap.exists) {
    return { status: 'MISSING', data: null };
  }
  const data = loginRead.snap.data() || {};
  const docOpId = typeof data.operationId === 'string' ? data.operationId.trim() : '';
  const fieldsMatch =
    Boolean(expectedUid) &&
    data.stagingBootstrap === true &&
    data.loginId === expectedLoginId &&
    data.uid === expectedUid &&
    docOpId !== '' &&
    (!expectedOperationId || docOpId === expectedOperationId);

  if (!fieldsMatch) {
    return { status: 'FOREIGN_CONFLICT', data, reason: 'Login reservation fields or operationId do not match' };
  }

  const opValidation = validateOperationRecordRead(operationRead, docOpId);
  if (opValidation.status === 'UNVERIFIED' || opValidation.status === 'UNKNOWN') {
    return {
      status: 'UNKNOWN',
      data,
      error: opValidation.error || opValidation.reason
    };
  }
  if (opValidation.status !== 'VALID') {
    return {
      status: 'FOREIGN_CONFLICT',
      data,
      reason: opValidation.reason
    };
  }

  return {
    status: 'OWNED_INCOMPLETE',
    data,
    operationData: opValidation.data
  };
}

/**
 * Classifies staging_bootstrap_records/{uid} ownership strictly into MISSING, UNKNOWN, OWNED_INCOMPLETE, or FOREIGN_CONFLICT.
 * Never treats a non-empty operationId string alone as proof of ownership; validates the referenced operation record.
 */
export function classifyBootstrapRecordOwnership(
  recRead,
  expectedUid,
  expectedLoginId,
  expectedRole,
  expectedBranchId,
  expectedOperationId = null,
  operationRead = null
) {
  if (!recRead || !recRead.ok) {
    return { status: 'UNKNOWN', data: null, error: recRead?.error || 'Read failed' };
  }
  if (!recRead.snap || !recRead.snap.exists) {
    return { status: 'MISSING', data: null };
  }
  const rec = recRead.snap.data() || {};
  const docOpId = typeof rec.operationId === 'string' ? rec.operationId.trim() : '';
  const fieldsMatch =
    Boolean(expectedUid) &&
    rec.trustedBootstrap === true &&
    rec.projectId === STAGING_PROJECT_ID &&
    rec.uid === expectedUid &&
    rec.loginId === expectedLoginId &&
    rec.role === expectedRole &&
    (!expectedBranchId || rec.branchId === expectedBranchId) &&
    docOpId !== '' &&
    (!expectedOperationId || docOpId === expectedOperationId);

  if (!fieldsMatch) {
    return { status: 'FOREIGN_CONFLICT', data: rec, reason: 'Bootstrap record fields or operationId do not match' };
  }

  const opValidation = validateOperationRecordRead(operationRead, docOpId);
  if (opValidation.status === 'UNVERIFIED' || opValidation.status === 'UNKNOWN') {
    return {
      status: 'UNKNOWN',
      data: rec,
      error: opValidation.error || opValidation.reason
    };
  }
  if (opValidation.status !== 'VALID') {
    return {
      status: 'FOREIGN_CONFLICT',
      data: rec,
      reason: opValidation.reason
    };
  }

  return {
    status: 'OWNED_INCOMPLETE',
    data: rec,
    operationData: opValidation.data
  };
}

/**
 * Inspects Auth and all required Firestore documents (including referenced staging_bootstrap_operations)
 * for an account. Returns status LINKED, INCOMPLETE, or UNKNOWN (never INCOMPLETE on read failure),
 * plus strict ownership classifications for login_ids and staging_bootstrap_records.
 */
export async function inspectAccountLinkage(
  uid,
  auth,
  db,
  intendedRole,
  intendedLoginId,
  intendedBranchId,
  expectedOperationId = null
) {
  const missingComponents = [];
  const mismatchedFields = [];

  if (!uid || !intendedRole || !intendedLoginId) {
    return {
      status: 'INCOMPLETE',
      authUserExists: false,
      authValid: false,
      authDisabled: null,
      loginReservationStatus: 'MISSING',
      bootstrapRecordStatus: 'MISSING',
      hasOrphanedLoginReservation: false,
      hasIncompleteBootstrapRecord: false,
      hasIncompleteUserProfile: false,
      hasIncompleteAdminProfile: false,
      foreignConflicts: [],
      missingComponents: ['invalid_arguments'],
      mismatchedFields
    };
  }

  if (!auth || typeof auth.getUser !== 'function' || !db || typeof db.doc !== 'function') {
    console.error(
      `[FLMS RECOVERY] Verification client unavailable for UID ${uid} (${intendedLoginId}).`
    );
    return {
      status: 'UNKNOWN',
      authUserExists: null,
      authValid: null,
      authDisabled: null,
      loginReservationStatus: 'UNKNOWN',
      bootstrapRecordStatus: 'UNKNOWN',
      hasOrphanedLoginReservation: false,
      hasIncompleteBootstrapRecord: false,
      hasIncompleteUserProfile: false,
      hasIncompleteAdminProfile: false,
      foreignConflicts: [],
      missingComponents,
      mismatchedFields,
      reason: 'Auth getUser or Firestore doc client unavailable'
    };
  }

  const expectedSyntheticEmail = syntheticEmailForLoginId(intendedLoginId);

  const [authRead, recRead, userRead, loginRead, adminRead] = await Promise.all([
    safeReadAuthByUid(auth, uid),
    safeReadDoc(db, `staging_bootstrap_records/${uid}`),
    safeReadDoc(db, `users/${uid}`),
    safeReadDoc(db, `login_ids/${intendedLoginId}`),
    intendedRole === 'OWNER' ? safeReadDoc(db, `admins/${uid}`) : Promise.resolve({ ok: true, snap: null })
  ]);

  // Read referenced staging_bootstrap_operations/{operationId} documents for provenance verification
  const recOpIdRaw = recRead.ok && recRead.snap?.exists ? recRead.snap.data()?.operationId : null;
  const loginOpIdRaw = loginRead.ok && loginRead.snap?.exists ? loginRead.snap.data()?.operationId : null;
  const opIdsToFetch = Array.from(
    new Set(
      [expectedOperationId, recOpIdRaw, loginOpIdRaw].filter(
        (id) => typeof id === 'string' && id.trim() !== ''
      )
    )
  );
  const opReadsById = new Map();
  if (opIdsToFetch.length > 0) {
    const opResults = await Promise.all(
      opIdsToFetch.map(async (opId) => [opId, await safeReadDoc(db, `staging_bootstrap_operations/${opId}`)])
    );
    for (const [opId, res] of opResults) {
      opReadsById.set(opId, res);
    }
  }

  const loginOpRead =
    typeof loginOpIdRaw === 'string' && loginOpIdRaw.trim() !== ''
      ? opReadsById.get(loginOpIdRaw) || null
      : null;
  const recOpRead =
    typeof recOpIdRaw === 'string' && recOpIdRaw.trim() !== ''
      ? opReadsById.get(recOpIdRaw) || null
      : null;

  const loginOwnership = classifyLoginReservationOwnership(
    loginRead,
    uid,
    intendedLoginId,
    expectedOperationId,
    loginOpRead
  );
  const bootstrapOwnership = classifyBootstrapRecordOwnership(
    recRead,
    uid,
    intendedLoginId,
    intendedRole,
    intendedBranchId,
    expectedOperationId,
    recOpRead
  );

  const foreignConflicts = [];
  if (loginOwnership.status === 'FOREIGN_CONFLICT') {
    foreignConflicts.push({
      type: 'login_ids',
      path: `login_ids/${intendedLoginId}`,
      uid: loginOwnership.data?.uid || null,
      operationId: loginOwnership.data?.operationId || null,
      reason: loginOwnership.reason || null
    });
  }
  if (bootstrapOwnership.status === 'FOREIGN_CONFLICT') {
    foreignConflicts.push({
      type: 'staging_bootstrap_records',
      path: `staging_bootstrap_records/${uid}`,
      uid: bootstrapOwnership.data?.uid || null,
      loginId: bootstrapOwnership.data?.loginId || null,
      operationId: bootstrapOwnership.data?.operationId || null,
      reason: bootstrapOwnership.reason || null
    });
  }

  const readErrors = [];
  if (!authRead.ok) readErrors.push(`Auth read error: ${authRead.error}`);
  if (!recRead.ok) readErrors.push(`staging_bootstrap_records read error: ${recRead.error}`);
  if (!userRead.ok) readErrors.push(`users read error: ${userRead.error}`);
  if (!loginRead.ok) readErrors.push(`login_ids read error: ${loginRead.error}`);
  if (intendedRole === 'OWNER' && !adminRead.ok) readErrors.push(`admins read error: ${adminRead.error}`);
  for (const [opId, opRes] of opReadsById.entries()) {
    if (!opRes.ok) {
      readErrors.push(`staging_bootstrap_operations/${opId} read error: ${opRes.error}`);
    }
  }

  if (readErrors.length > 0) {
    const reason = readErrors.join('; ');
    console.error(`[FLMS RECOVERY] Verification read error for UID ${uid}: ${reason}`);
    return {
      status: 'UNKNOWN',
      authUserExists: authRead.ok ? Boolean(authRead.user) : null,
      authValid: null,
      authDisabled: authRead.ok && authRead.user ? authRead.user.disabled === true : null,
      loginReservationStatus: loginOwnership.status,
      bootstrapRecordStatus: bootstrapOwnership.status,
      hasOrphanedLoginReservation: false,
      hasIncompleteBootstrapRecord: false,
      hasIncompleteUserProfile: false,
      hasIncompleteAdminProfile: false,
      foreignConflicts,
      missingComponents,
      mismatchedFields,
      reason
    };
  }

  const authUser = authRead.user;
  const recSnap = recRead.snap;
  const userSnap = userRead.snap;
  const loginSnap = loginRead.snap;
  const adminSnap = adminRead.snap;

  let authValid = true;
  if (!authUser) {
    authValid = false;
    missingComponents.push('auth_user');
  } else {
    if (authUser.uid !== uid) {
      authValid = false;
      mismatchedFields.push('auth.uid');
    }
    if (authUser.email !== expectedSyntheticEmail) {
      authValid = false;
      mismatchedFields.push('auth.email');
    }
    if (authUser.disabled === true) {
      authValid = false;
      mismatchedFields.push('auth.disabled');
    }
  }

  if (!recSnap.exists) missingComponents.push('staging_bootstrap_records');
  if (!userSnap.exists) missingComponents.push('users');
  if (!loginSnap.exists) missingComponents.push('login_ids');
  if (intendedRole === 'OWNER' && (!adminSnap || !adminSnap.exists)) {
    missingComponents.push('admins');
  }

  let recValid = Boolean(recSnap.exists);
  let recOpId = null;
  if (recSnap.exists) {
    const rec = recSnap.data() || {};
    recOpId = typeof rec.operationId === 'string' && rec.operationId.trim() !== '' ? rec.operationId.trim() : null;
    const recOpCheck = validateOperationRecordRead(recOpRead, recOpId);
    if (
      rec.trustedBootstrap !== true ||
      rec.projectId !== STAGING_PROJECT_ID ||
      rec.uid !== uid ||
      rec.loginId !== intendedLoginId ||
      rec.role !== intendedRole ||
      (intendedBranchId && rec.branchId !== intendedBranchId) ||
      !recOpId ||
      (expectedOperationId && recOpId !== expectedOperationId) ||
      recOpCheck.status !== 'VALID'
    ) {
      recValid = false;
      mismatchedFields.push('staging_bootstrap_records');
    }
  }

  let userValid = Boolean(userSnap.exists);
  if (userSnap.exists) {
    const user = userSnap.data() || {};
    if (
      user.userId !== uid ||
      user.loginId !== intendedLoginId ||
      user.role !== intendedRole ||
      user.email !== expectedSyntheticEmail ||
      user.status !== 'ACTIVE' ||
      user.archived === true ||
      user.stagingBootstrap !== true ||
      (intendedBranchId && user.branchId !== intendedBranchId)
    ) {
      userValid = false;
      mismatchedFields.push('users');
    }
  }

  let loginValid = Boolean(loginSnap.exists);
  let loginOpId = null;
  if (loginSnap.exists) {
    const login = loginSnap.data() || {};
    loginOpId = typeof login.operationId === 'string' && login.operationId.trim() !== '' ? login.operationId.trim() : null;
    const loginOpCheck = validateOperationRecordRead(loginOpRead, loginOpId);
    if (
      login.loginId !== intendedLoginId ||
      login.uid !== uid ||
      login.state !== 'ACTIVE' ||
      login.stagingBootstrap !== true ||
      !loginOpId ||
      (expectedOperationId && loginOpId !== expectedOperationId) ||
      loginOpCheck.status !== 'VALID'
    ) {
      loginValid = false;
      mismatchedFields.push('login_ids');
    }
  }

  if (!recOpId || !loginOpId || recOpId !== loginOpId) {
    if (recSnap.exists) recValid = false;
    if (loginSnap.exists) loginValid = false;
    mismatchedFields.push('operationId');
  }

  let adminValid = intendedRole !== 'OWNER';
  if (intendedRole === 'OWNER' && adminSnap && adminSnap.exists) {
    const admin = adminSnap.data() || {};
    adminValid =
      admin.uid === uid &&
      admin.isOwner === true &&
      admin.role === 'OWNER' &&
      admin.loginId === intendedLoginId &&
      admin.email === expectedSyntheticEmail &&
      admin.status === 'active' &&
      admin.archived !== true &&
      admin.stagingBootstrap === true;
    if (!adminValid) {
      mismatchedFields.push('admins');
    }
  }

  const isLinked =
    authValid &&
    missingComponents.length === 0 &&
    recValid &&
    userValid &&
    loginValid &&
    adminValid;

  let isOwnedUserProfile = false;
  if (userSnap.exists) {
    const user = userSnap.data() || {};
    isOwnedUserProfile =
      user.stagingBootstrap === true &&
      user.userId === uid &&
      user.loginId === intendedLoginId &&
      user.role === intendedRole &&
      (!intendedBranchId || user.branchId === intendedBranchId);
  }

  let isOwnedAdminProfile = false;
  if (intendedRole === 'OWNER' && adminSnap && adminSnap.exists) {
    const admin = adminSnap.data() || {};
    isOwnedAdminProfile =
      admin.stagingBootstrap === true &&
      admin.uid === uid &&
      admin.loginId === intendedLoginId &&
      admin.role === 'OWNER';
  }

  return {
    status: isLinked ? 'LINKED' : 'INCOMPLETE',
    authUserExists: Boolean(authUser),
    authValid,
    authDisabled: authUser ? authUser.disabled === true : null,
    loginReservationStatus: isLinked ? 'LINKED' : loginOwnership.status,
    bootstrapRecordStatus: isLinked ? 'LINKED' : bootstrapOwnership.status,
    hasOrphanedLoginReservation: Boolean(!isLinked && loginOwnership.status === 'OWNED_INCOMPLETE'),
    hasIncompleteBootstrapRecord: Boolean(!isLinked && bootstrapOwnership.status === 'OWNED_INCOMPLETE'),
    hasIncompleteUserProfile: Boolean(!isLinked && isOwnedUserProfile),
    hasIncompleteAdminProfile: Boolean(!isLinked && isOwnedAdminProfile),
    foreignConflicts,
    operationId: recOpId || loginOpId || null,
    missingComponents,
    mismatchedFields
  };
}

export async function isAccountFullyLinked(
  uid,
  auth,
  db,
  intendedRole,
  intendedLoginId,
  intendedBranchId,
  expectedOperationId = null
) {
  const inspection = await inspectAccountLinkage(
    uid,
    auth,
    db,
    intendedRole,
    intendedLoginId,
    intendedBranchId,
    expectedOperationId
  );
  return inspection.status;
}

/**
 * Queries unresolved staging bootstrap operations fail-closed.
 * Throws if the Firestore client or collection query is unavailable or fails.
 */
export async function findUnresolvedOperations(db) {
  if (!db || typeof db.collection !== 'function') {
    throw new Error(
      'CRITICAL SECURITY ABORT: Firestore client does not support collection() queries for unresolved bootstrap operation inspection.'
    );
  }

  const colRef = db.collection('staging_bootstrap_operations');
  if (!colRef || (typeof colRef.where !== 'function' && typeof colRef.get !== 'function')) {
    throw new Error(
      'CRITICAL SECURITY ABORT: staging_bootstrap_operations collection reference does not support querying.'
    );
  }

  let docs = [];
  if (typeof colRef.where === 'function') {
    const snap = await colRef
      .where('status', 'in', ['IN_PROGRESS', 'RECOVERY_REQUIRED', 'FAILED'])
      .get();
    docs = snap?.docs || [];
  } else {
    const snap = await colRef.get();
    docs = snap?.docs || [];
  }

  const unresolved = [];
  for (const d of docs) {
    const data = typeof d.data === 'function' ? d.data() : d;
    if (!data) continue;

    if (data.status === 'IN_PROGRESS' || data.status === 'RECOVERY_REQUIRED') {
      unresolved.push(data);
    } else if (data.status === 'FAILED' && data.resolved !== true) {
      const hasUnresolvedAmbiguousAuth =
        Array.isArray(data.ambiguousAuthCreations) &&
        data.ambiguousAuthCreations.some(
          (entry) =>
            entry?.outcome === 'EXISTS_AFTER_CREATE_FAILURE' || entry?.outcome === 'UNKNOWN_AMBIGUOUS'
        );
      const hasIncompleteIntent =
        Array.isArray(data.accountIntents) &&
        data.accountIntents.some(
          (intent) =>
            intent?.stage !== 'USER_PROFILE_CREATED' &&
            intent?.stage !== 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT'
        );
      const hasIncompleteStage =
        Array.isArray(data.accountStages) &&
        data.accountStages.some((stage) => stage?.verificationStatus && stage.verificationStatus !== 'LINKED');
      const completedCount = Array.isArray(data.completedUids) ? data.completedUids.length : 0;
      const affectedCount = Array.isArray(data.affectedUids) ? data.affectedUids.length : 0;
      const hasUnlinkedAffected = affectedCount > completedCount;
      const hasPartialArtifacts =
        hasUnresolvedAmbiguousAuth ||
        hasIncompleteIntent ||
        hasIncompleteStage ||
        hasUnlinkedAffected ||
        (Array.isArray(data.disabledUids) && data.disabledUids.length > 0) ||
        (Array.isArray(data.disableFailedUids) && data.disableFailedUids.length > 0) ||
        (Array.isArray(data.verificationFailedUids) && data.verificationFailedUids.length > 0) ||
        (Array.isArray(data.orphanedLoginReservations) && data.orphanedLoginReservations.length > 0) ||
        (Array.isArray(data.incompleteBootstrapRecords) && data.incompleteBootstrapRecords.length > 0);
      if (hasPartialArtifacts) {
        unresolved.push(data);
      }
    }
  }

  return unresolved;
}

function printManualRecoveryGuidance({
  operationId,
  failedStage,
  failedStep,
  disabledUids = [],
  disableFailedUids = [],
  verificationFailedUids = [],
  orphanedLoginReservations = [],
  incompleteBootstrapRecords = [],
  ambiguousAuthCreations = [],
  foreignConflictArtifacts = []
}) {
  console.error('\n======================================================================');
  console.error(' [FLMS STAGING RECOVERY PROCEDURE]');
  console.error('======================================================================');
  if (operationId) console.error(`Operation ID:   ${operationId}`);
  if (failedStage) console.error(`Failed Stage:   ${failedStage}`);
  if (failedStep) console.error(`Failed Step:    ${failedStep}`);
  if (disabledUids.length > 0) {
    console.error(`Disabled Incomplete Auth UIDs (preserved, not deleted): ${disabledUids.join(', ')}`);
  }
  if (disableFailedUids.length > 0) {
    console.error(`ACTION NEEDED - Failed to disable Auth UIDs: ${disableFailedUids.join(', ')}`);
  }
  if (verificationFailedUids.length > 0) {
    console.error(`ACTION NEEDED - Verification UNKNOWN UIDs: ${verificationFailedUids.join(', ')}`);
  }
  if (ambiguousAuthCreations.length > 0) {
    console.error(
      `Ambiguous Auth Creation Attempts: ${ambiguousAuthCreations
        .map((a) => `${a.loginId} (${a.outcome}${a.uid ? `, uid=${a.uid}` : ''})`)
        .join(', ')}`
    );
  }
  if (orphanedLoginReservations.length > 0) {
    console.error(
      `Owned Orphaned login_ids Reservations: ${orphanedLoginReservations.map((r) => `${r.path} (uid=${r.uid})`).join(', ')}`
    );
  }
  if (incompleteBootstrapRecords.length > 0) {
    console.error(
      `Owned Incomplete Bootstrap Records: ${incompleteBootstrapRecords.map((r) => `${r.path} (loginId=${r.loginId})`).join(', ')}`
    );
  }
  if (foreignConflictArtifacts.length > 0) {
    console.error(
      `Preserved Foreign Conflicts (DO NOT auto-clean as orphans): ${foreignConflictArtifacts
        .map((f) => `${f.path} (uid=${f.uid || 'unknown'}, op=${f.operationId || 'unknown'})`)
        .join(', ')}`
    );
  }
  console.error('Next Steps:');
  console.error('  1. Inspect state (read-only):');
  console.error(
    `     npm run bootstrap:staging -- --inspect-recovery${operationId ? ` --operation-id ${operationId}` : ''}`
  );
  console.error('  2. Verify/clean up ONLY owned incomplete Firestore docs manually in staging.');
  console.error('  3. Mark the operation manually resolved once verified:');
  console.error(
    `     npm run bootstrap:staging -- --resolve-operation --operation-id ${operationId || '<operationId>'} --execute --confirm-project ${STAGING_PROJECT_ID}`
  );
  console.error('======================================================================\n');
}

function readFlagValue(argv, flagName) {
  const eqPrefix = `${flagName}=`;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith(eqPrefix)) {
      return argv[i].slice(eqPrefix.length).trim();
    }
    if (argv[i] === flagName && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      return argv[i + 1].trim();
    }
  }
  return '';
}

function validateStagingTargetConfiguration(isExecute, confirmedProject) {
  const currentProj = getProjectId();
  const currentDb = getDatabaseId();

  if (currentProj === PRODUCTION_PROJECT_ID) {
    throw new Error('CRITICAL SAFETY BREACH: Attempted staging bootstrap against production project ID!');
  }

  if (currentProj !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL: Project ID must be exactly "${STAGING_PROJECT_ID}". Got "${currentProj}". Staging bootstrap aborted.`
    );
  }

  if (currentDb !== STAGING_DATABASE_ID) {
    throw new Error(
      `CRITICAL: Database ID must be "${STAGING_DATABASE_ID}". Got "${currentDb}". Staging bootstrap aborted.`
    );
  }

  const gcloudProject = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  if (gcloudProject && gcloudProject !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: GOOGLE_CLOUD_PROJECT/GCLOUD_PROJECT is "${gcloudProject}", expected "${STAGING_PROJECT_ID}".`
    );
  }

  if (isExecute && confirmedProject !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL: --execute requires mandatory exact project confirmation flag: --confirm-project ${STAGING_PROJECT_ID}. Got "${confirmedProject}".`
    );
  }

  return { currentProj, currentDb };
}

function resolveValidatedClients(deps, currentProj, currentDb) {
  let auth = deps.auth;
  let db = deps.db;
  let expectedApp = null;

  if (!auth || !db) {
    const clients = getStagingFirebaseClients({
      projectId: currentProj,
      databaseId: currentDb
    });
    if (!auth) {
      auth = clients.auth;
      expectedApp = clients.app;
    }
    if (!db) {
      db = clients.db;
      expectedApp = expectedApp || clients.app;
    }
  }

  if (auth?.app && db?.app && auth.app !== db.app) {
    throw new Error(
      'CRITICAL SAFETY ABORT: Firebase Admin Auth and Firestore clients must belong to the same staging Firebase Admin App.'
    );
  }

  assertStagingClientBindings(auth, db, expectedApp);
  return { auth, db };
}

/**
 * Wraps auth.createUser with immediate exact-email disambiguation on error.
 * Never attaches or deletes an existing account on ambiguous failures.
 */
async function createAuthUserSafely({
  auth,
  db,
  email,
  password,
  displayName,
  role,
  loginId,
  branchId,
  operationId,
  generatedTempPasswords,
  ambiguousAuthCreations
}) {
  try {
    const created = await auth.createUser({
      email,
      password,
      emailVerified: false,
      displayName
    });
    return { ok: true, user: created };
  } catch (createErr) {
    const safeCreateErr = buildSanitizedErrorMessage(createErr, generatedTempPasswords);
    let followUpUser = null;
    try {
      followUpUser = await auth.getUserByEmail(email);
    } catch (lookupErr) {
      const isNotFound =
        lookupErr?.code === 'auth/user-not-found' ||
        String(lookupErr?.message || '').includes('user-not-found');

      if (isNotFound) {
        ambiguousAuthCreations.push({
          loginId,
          email,
          role,
          branchId,
          uid: null,
          outcome: 'CONFIRMED_ABSENT',
          createError: safeCreateErr,
          resolved: true
        });
        throw new Error(
          `CRITICAL SECURITY ABORT: Auth creation failed for "${loginId}" (${safeCreateErr}); follow-up lookup confirmed no Auth account was left behind (CONFIRMED_ABSENT).`
        );
      }

      const safeLookupErr = buildSanitizedErrorMessage(lookupErr, generatedTempPasswords);
      ambiguousAuthCreations.push({
        loginId,
        email,
        role,
        branchId,
        uid: null,
        outcome: 'UNKNOWN_AMBIGUOUS',
        createError: safeCreateErr,
        lookupError: safeLookupErr,
        resolved: false
      });
      throw new Error(
        `CRITICAL SECURITY ABORT: Auth creation failed for "${loginId}" (${safeCreateErr}) and follow-up lookup also failed (${safeLookupErr}). Account creation outcome is UNKNOWN_AMBIGUOUS; manual recovery inspection is required before retry.`
      );
    }

    if (followUpUser) {
      let linkageInspection = null;
      try {
        linkageInspection = await inspectAccountLinkage(
          followUpUser.uid,
          auth,
          db,
          role,
          loginId,
          branchId,
          operationId
        );
      } catch (inspErr) {
        linkageInspection = {
          status: 'UNKNOWN',
          reason: buildSanitizedErrorMessage(inspErr, generatedTempPasswords)
        };
      }

      ambiguousAuthCreations.push({
        loginId,
        email,
        role,
        branchId,
        uid: followUpUser.uid,
        outcome: 'EXISTS_AFTER_CREATE_FAILURE',
        linkageStatus: linkageInspection.status,
        createError: safeCreateErr,
        resolved: false
      });

      throw new Error(
        `CRITICAL SECURITY ABORT: Auth creation threw (${safeCreateErr}) for "${loginId}", yet exact-email lookup found existing Auth account (${followUpUser.uid}). Refusing to auto-attach or delete ambiguous account (EXISTS_AFTER_CREATE_FAILURE). Manual verification and resolution required.`
      );
    }

    // Fallback if getUserByEmail resolved nullish without throwing
    ambiguousAuthCreations.push({
      loginId,
      email,
      role,
      branchId,
      uid: null,
      outcome: 'CONFIRMED_ABSENT',
      createError: safeCreateErr,
      resolved: true
    });
    throw new Error(
      `CRITICAL SECURITY ABORT: Auth creation failed for "${loginId}" (${safeCreateErr}); follow-up lookup returned no user (CONFIRMED_ABSENT).`
    );
  }
}

/**
 * Reconciles every incomplete account intent in an operation against exact-email Auth lookup
 * without attaching, overwriting, or deleting any unrelated account.
 */
async function reconcileOperationIntents(opData, auth, db) {
  const intents = Array.isArray(opData?.accountIntents) ? opData.accountIntents : [];
  const results = [];

  for (const intent of intents) {
    if (
      !intent ||
      intent.stage === 'USER_PROFILE_CREATED' ||
      intent.stage === 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT'
    ) {
      continue;
    }

    const email = intent.email || syntheticEmailForLoginId(normalizeLoginId(intent.loginId));
    let foundUser = null;
    let lookupError = null;
    try {
      foundUser = await auth.getUserByEmail(email);
    } catch (err) {
      const isNotFound =
        err?.code === 'auth/user-not-found' || String(err?.message || '').includes('user-not-found');
      if (!isNotFound) {
        lookupError = err?.message || 'Auth getUserByEmail failed';
      }
    }

    if (lookupError) {
      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        detectedAuthUid: null,
        authDisabled: null,
        classification: 'UNKNOWN',
        linkageStatus: 'UNKNOWN',
        foreignConflicts: [],
        reason: lookupError
      });
      continue;
    }

    if (!foundUser) {
      // Check login_ids and any UID-keyed owned artifacts; fail closed to UNKNOWN on ANY read error
      const loginRead = await safeReadDoc(db, `login_ids/${intent.loginId}`);
      if (!loginRead.ok) {
        results.push({
          operationId: opData.operationId,
          loginId: intent.loginId,
          email,
          role: intent.role,
          branchId: intent.branchId,
          recordedStage: intent.stage,
          recordedUid: intent.uid || null,
          detectedAuthUid: null,
          authDisabled: null,
          classification: 'UNKNOWN',
          linkageStatus: 'UNKNOWN',
          hasOrphanedLoginReservation: false,
          hasIncompleteBootstrapRecord: false,
          hasIncompleteUserProfile: false,
          hasIncompleteAdminProfile: false,
          foreignConflicts: [],
          reason: loginRead.error || `login_ids/${intent.loginId} read failed`
        });
        continue;
      }

      const loginData = loginRead.snap?.exists ? loginRead.snap.data() || {} : null;
      const loginOpId =
        typeof loginData?.operationId === 'string' && loginData.operationId.trim() !== ''
          ? loginData.operationId.trim()
          : null;
      const candidateUid = intent.uid || loginData?.uid || null;

      const [recRead, userRead, adminRead] = candidateUid
        ? await Promise.all([
            safeReadDoc(db, `staging_bootstrap_records/${candidateUid}`),
            safeReadDoc(db, `users/${candidateUid}`),
            intent.role === 'OWNER'
              ? safeReadDoc(db, `admins/${candidateUid}`)
              : Promise.resolve({ ok: true, snap: null })
          ])
        : [
            { ok: true, snap: null },
            { ok: true, snap: null },
            { ok: true, snap: null }
          ];

      if (!recRead.ok || !userRead.ok || !adminRead.ok) {
        const errReasons = [
          !recRead.ok ? `staging_bootstrap_records/${candidateUid}: ${recRead.error}` : null,
          !userRead.ok ? `users/${candidateUid}: ${userRead.error}` : null,
          !adminRead.ok ? `admins/${candidateUid}: ${adminRead.error}` : null
        ].filter(Boolean);
        results.push({
          operationId: opData.operationId,
          loginId: intent.loginId,
          email,
          role: intent.role,
          branchId: intent.branchId,
          recordedStage: intent.stage,
          recordedUid: intent.uid || null,
          artifactUid: candidateUid,
          detectedAuthUid: null,
          authDisabled: null,
          classification: 'UNKNOWN',
          linkageStatus: 'UNKNOWN',
          hasOrphanedLoginReservation: false,
          hasIncompleteBootstrapRecord: false,
          hasIncompleteUserProfile: false,
          hasIncompleteAdminProfile: false,
          foreignConflicts: [],
          reason: errReasons.join('; ')
        });
        continue;
      }

      const recData = recRead.snap?.exists ? recRead.snap.data() || {} : null;
      const recOpId =
        typeof recData?.operationId === 'string' && recData.operationId.trim() !== ''
          ? recData.operationId.trim()
          : null;

      const opIds = Array.from(new Set([loginOpId, recOpId].filter(Boolean)));
      const opReads = new Map();
      for (const id of opIds) {
        opReads.set(
          id,
          id === opData.operationId
            ? { ok: true, snap: { id: opData.operationId, exists: true, data: () => ({ ...opData }) } }
            : await safeReadDoc(db, `staging_bootstrap_operations/${id}`)
        );
      }

      const loginOpRead = loginOpId ? opReads.get(loginOpId) || null : null;
      const recOpRead = recOpId ? opReads.get(recOpId) || null : null;

      if ((loginOpRead && !loginOpRead.ok) || (recOpRead && !recOpRead.ok)) {
        const opErrReasons = [
          loginOpRead && !loginOpRead.ok ? `staging_bootstrap_operations/${loginOpId}: ${loginOpRead.error}` : null,
          recOpRead && !recOpRead.ok ? `staging_bootstrap_operations/${recOpId}: ${recOpRead.error}` : null
        ].filter(Boolean);
        results.push({
          operationId: opData.operationId,
          loginId: intent.loginId,
          email,
          role: intent.role,
          branchId: intent.branchId,
          recordedStage: intent.stage,
          recordedUid: intent.uid || null,
          artifactUid: candidateUid,
          detectedAuthUid: null,
          authDisabled: null,
          classification: 'UNKNOWN',
          linkageStatus: 'UNKNOWN',
          hasOrphanedLoginReservation: false,
          hasIncompleteBootstrapRecord: false,
          hasIncompleteUserProfile: false,
          hasIncompleteAdminProfile: false,
          foreignConflicts: [],
          reason: opErrReasons.join('; ')
        });
        continue;
      }

      const loginOwnership = classifyLoginReservationOwnership(
        loginRead,
        candidateUid,
        intent.loginId,
        opData.operationId,
        loginOpRead
      );
      const bootstrapOwnership = classifyBootstrapRecordOwnership(
        recRead,
        candidateUid,
        intent.loginId,
        intent.role,
        intent.branchId,
        opData.operationId,
        recOpRead
      );

      if (loginOwnership.status === 'UNKNOWN' || bootstrapOwnership.status === 'UNKNOWN') {
        results.push({
          operationId: opData.operationId,
          loginId: intent.loginId,
          email,
          role: intent.role,
          branchId: intent.branchId,
          recordedStage: intent.stage,
          recordedUid: intent.uid || null,
          artifactUid: candidateUid,
          detectedAuthUid: null,
          authDisabled: null,
          classification: 'UNKNOWN',
          linkageStatus: 'UNKNOWN',
          hasOrphanedLoginReservation: false,
          hasIncompleteBootstrapRecord: false,
          hasIncompleteUserProfile: false,
          hasIncompleteAdminProfile: false,
          foreignConflicts: [],
          reason:
            loginOwnership.error ||
            bootstrapOwnership.error ||
            'Referenced operation or ownership read returned UNKNOWN'
        });
        continue;
      }

      const foreignConflicts = [];
      if (loginOwnership.status === 'FOREIGN_CONFLICT') {
        foreignConflicts.push({
          type: 'login_ids',
          path: `login_ids/${intent.loginId}`,
          uid: loginOwnership.data?.uid || null,
          operationId: loginOwnership.data?.operationId || null
        });
      }
      if (bootstrapOwnership.status === 'FOREIGN_CONFLICT') {
        foreignConflicts.push({
          type: 'staging_bootstrap_records',
          path: `staging_bootstrap_records/${candidateUid}`,
          uid: bootstrapOwnership.data?.uid || null,
          loginId: bootstrapOwnership.data?.loginId || null,
          operationId: bootstrapOwnership.data?.operationId || null
        });
      }

      let hasIncompleteUserProfile = false;
      if (userRead.snap?.exists) {
        const userDoc = userRead.snap.data() || {};
        const isOwnedUser =
          userDoc.stagingBootstrap === true &&
          userDoc.userId === candidateUid &&
          userDoc.loginId === intent.loginId &&
          userDoc.role === intent.role &&
          (!intent.branchId || userDoc.branchId === intent.branchId);
        if (isOwnedUser) {
          hasIncompleteUserProfile = true;
        } else {
          foreignConflicts.push({
            type: 'users',
            path: `users/${candidateUid}`,
            uid: candidateUid,
            loginId: userDoc.loginId || null,
            role: userDoc.role || null
          });
        }
      }

      let hasIncompleteAdminProfile = false;
      if (intent.role === 'OWNER' && adminRead.snap?.exists) {
        const adminDoc = adminRead.snap.data() || {};
        const isOwnedAdmin =
          adminDoc.stagingBootstrap === true &&
          adminDoc.uid === candidateUid &&
          adminDoc.loginId === intent.loginId &&
          adminDoc.role === 'OWNER';
        if (isOwnedAdmin) {
          hasIncompleteAdminProfile = true;
        } else {
          foreignConflicts.push({
            type: 'admins',
            path: `admins/${candidateUid}`,
            uid: candidateUid,
            loginId: adminDoc.loginId || null
          });
        }
      }

      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        artifactUid: candidateUid,
        detectedAuthUid: null,
        authDisabled: null,
        classification: intent.uid ? 'MISSING_RECORDED_AUTH' : 'AUTH_ABSENT',
        linkageStatus: 'INCOMPLETE',
        hasOrphanedLoginReservation: loginOwnership.status === 'OWNED_INCOMPLETE',
        hasIncompleteBootstrapRecord: bootstrapOwnership.status === 'OWNED_INCOMPLETE',
        hasIncompleteUserProfile,
        hasIncompleteAdminProfile,
        foreignConflicts
      });
      continue;
    }

    // Found Auth user by exact-email lookup. Inspect without attaching/overwriting/deleting.
    const generalLinkage = await inspectAccountLinkage(
      foundUser.uid,
      auth,
      db,
      intent.role,
      intent.loginId,
      intent.branchId,
      null
    );

    if (generalLinkage.status === 'UNKNOWN') {
      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        detectedAuthUid: foundUser.uid,
        authDisabled: foundUser.disabled === true,
        classification: 'UNKNOWN',
        linkageStatus: 'UNKNOWN',
        foreignConflicts: generalLinkage.foreignConflicts || [],
        reason: generalLinkage.reason || 'Verification read error'
      });
      continue;
    }

    // Check if foundUser belongs to a DIFFERENT operation or non-bootstrap profile
    const [userDocRead, adminDocRead, recDocRead] = await Promise.all([
      safeReadDoc(db, `users/${foundUser.uid}`),
      intent.role === 'OWNER' ? safeReadDoc(db, `admins/${foundUser.uid}`) : Promise.resolve({ ok: true, snap: null }),
      safeReadDoc(db, `staging_bootstrap_records/${foundUser.uid}`)
    ]);

    if (!userDocRead.ok || !adminDocRead.ok || !recDocRead.ok) {
      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        detectedAuthUid: foundUser.uid,
        authDisabled: foundUser.disabled === true,
        classification: 'UNKNOWN',
        linkageStatus: 'UNKNOWN',
        foreignConflicts: [],
        reason: 'Read error while verifying intent Auth account provenance'
      });
      continue;
    }

    const userDoc = userDocRead.snap?.exists ? userDocRead.snap.data() || {} : null;
    const adminDoc = adminDocRead.snap?.exists ? adminDocRead.snap.data() || {} : null;
    const recDoc = recDocRead.snap?.exists ? recDocRead.snap.data() || {} : null;

    const recOpIdForCheck =
      recDoc && typeof recDoc.operationId === 'string' && recDoc.operationId.trim() !== ''
        ? recDoc.operationId.trim()
        : null;
    const isThisOpsAuthUid = Boolean(intent.uid && intent.uid === foundUser.uid);

    const belongsToOtherOp =
      (recOpIdForCheck && recOpIdForCheck !== opData.operationId) ||
      (!isThisOpsAuthUid && generalLinkage.operationId && generalLinkage.operationId !== opData.operationId) ||
      (intent.uid && intent.uid !== foundUser.uid);

    const hasUnrelatedFirestoreDocs =
      (userDoc && (userDoc.stagingBootstrap !== true || userDoc.loginId !== intent.loginId || userDoc.role !== intent.role)) ||
      (adminDoc && (adminDoc.stagingBootstrap !== true || adminDoc.loginId !== intent.loginId)) ||
      (recDoc && (recDoc.trustedBootstrap !== true || recDoc.projectId !== STAGING_PROJECT_ID || recDoc.loginId !== intent.loginId));

    const isUnrelated =
      belongsToOtherOp ||
      hasUnrelatedFirestoreDocs ||
      generalLinkage.bootstrapRecordStatus === 'FOREIGN_CONFLICT' ||
      (!isThisOpsAuthUid && generalLinkage.foreignConflicts && generalLinkage.foreignConflicts.length > 0);

    if (isUnrelated) {
      const conflicts = [...(generalLinkage.foreignConflicts || [])];
      if (userDoc && !conflicts.some((c) => c.path === `users/${foundUser.uid}`)) {
        conflicts.push({ type: 'users', path: `users/${foundUser.uid}`, uid: foundUser.uid });
      }
      if (!conflicts.some((c) => c.type === 'auth_user' && c.uid === foundUser.uid)) {
        conflicts.push({
          type: 'auth_user',
          path: `auth/${foundUser.uid}`,
          uid: foundUser.uid,
          email,
          operationId: generalLinkage.operationId || recDoc?.operationId || null
        });
      }

      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        detectedAuthUid: foundUser.uid,
        authDisabled: foundUser.disabled === true,
        classification: 'UNRELATED_ACCOUNT_DETECTED',
        linkageStatus: generalLinkage.status,
        hasOrphanedLoginReservation: false,
        hasIncompleteBootstrapRecord: false,
        hasIncompleteUserProfile: false,
        hasIncompleteAdminProfile: false,
        foreignConflicts: conflicts
      });
      continue;
    }

    // Reconcile against THIS exact operationId
    const opLinkage = await inspectAccountLinkage(
      foundUser.uid,
      auth,
      db,
      intent.role,
      intent.loginId,
      intent.branchId,
      opData.operationId
    );

    if (opLinkage.status === 'UNKNOWN') {
      results.push({
        operationId: opData.operationId,
        loginId: intent.loginId,
        email,
        role: intent.role,
        branchId: intent.branchId,
        recordedStage: intent.stage,
        recordedUid: intent.uid || null,
        detectedAuthUid: foundUser.uid,
        authDisabled: foundUser.disabled === true,
        classification: 'UNKNOWN',
        linkageStatus: 'UNKNOWN',
        hasOrphanedLoginReservation: false,
        hasIncompleteBootstrapRecord: false,
        hasIncompleteUserProfile: false,
        hasIncompleteAdminProfile: false,
        foreignConflicts: opLinkage.foreignConflicts || [],
        reason: opLinkage.reason || 'Operation linkage read error'
      });
      continue;
    }

    const classification =
      opLinkage.status === 'LINKED'
        ? 'LINKED'
        : !intent.uid
          ? 'AUTH_CREATED_BEFORE_UID_CHECKPOINT'
          : 'INCOMPLETE_AUTH_MATCH';

    results.push({
      operationId: opData.operationId,
      loginId: intent.loginId,
      email,
      role: intent.role,
      branchId: intent.branchId,
      recordedStage: intent.stage,
      recordedUid: intent.uid || null,
      detectedAuthUid: foundUser.uid,
      authDisabled: foundUser.disabled === true,
      classification,
      linkageStatus: opLinkage.status,
      hasOrphanedLoginReservation: opLinkage.hasOrphanedLoginReservation,
      hasIncompleteBootstrapRecord: opLinkage.hasIncompleteBootstrapRecord,
      hasIncompleteUserProfile: opLinkage.hasIncompleteUserProfile,
      hasIncompleteAdminProfile: opLinkage.hasIncompleteAdminProfile,
      foreignConflicts: opLinkage.foreignConflicts || []
    });
  }

  return results;
}

/**
 * Inspects canonical staging accounts and artifacts in read-only mode.
 */
async function inspectCanonicalAccountsReadOnly(auth, db, filteredOps = [], targetOperationId = null) {
  const accountSpecs = [STAGING_OWNER_SPEC, ...STAGING_EMPLOYEES];
  const accountInspections = [];

  for (const spec of accountSpecs) {
    const normId = normalizeLoginId(spec.loginId);
    const email = syntheticEmailForLoginId(normId);

    let authUser = null;
    let authLookupError = null;
    try {
      authUser = await auth.getUserByEmail(email);
    } catch (err) {
      if (err?.code !== 'auth/user-not-found' && !String(err?.message || '').includes('user-not-found')) {
        authLookupError = err?.message || 'Auth getUserByEmail error';
      }
    }

    if (authLookupError) {
      const loginRead = await safeReadDoc(db, `login_ids/${normId}`);
      const loginOpId = loginRead.ok && loginRead.snap?.exists ? loginRead.snap.data()?.operationId : null;
      const opRead =
        targetOperationId || loginOpId
          ? await safeReadDoc(db, `staging_bootstrap_operations/${targetOperationId || loginOpId}`)
          : null;
      const loginOwnership = classifyLoginReservationOwnership(
        loginRead,
        loginRead.snap?.data()?.uid || null,
        normId,
        targetOperationId || null,
        opRead
      );
      accountInspections.push({
        loginId: normId,
        role: spec.role,
        uid: null,
        status: 'UNKNOWN',
        authUserExists: null,
        loginReservationStatus: loginOwnership.status,
        hasOrphanedLoginReservation: false,
        foreignConflicts:
          loginOwnership.status === 'FOREIGN_CONFLICT'
            ? [
                {
                  type: 'login_ids',
                  path: `login_ids/${normId}`,
                  uid: loginOwnership.data?.uid || null,
                  operationId: loginOwnership.data?.operationId || null
                }
              ]
            : [],
        reason: authLookupError
      });
      continue;
    }

    if (authUser) {
      const matchingOp =
        filteredOps.find(
          (op) =>
            (Array.isArray(op.affectedUids) && op.affectedUids.includes(authUser.uid)) ||
            (Array.isArray(op.accountIntents) &&
              op.accountIntents.some((i) => i.loginId === normId || i.email === email))
        ) || null;
      const expectedOpId = targetOperationId || matchingOp?.operationId || null;

      const linkage = await inspectAccountLinkage(
        authUser.uid,
        auth,
        db,
        spec.role,
        normId,
        spec.branchId,
        expectedOpId
      );
      accountInspections.push({
        loginId: normId,
        role: spec.role,
        uid: authUser.uid,
        ...linkage
      });
    } else {
      const loginRead = await safeReadDoc(db, `login_ids/${normId}`);
      if (!loginRead.ok) {
        accountInspections.push({
          loginId: normId,
          role: spec.role,
          uid: null,
          status: 'UNKNOWN',
          authUserExists: false,
          loginReservationStatus: 'UNKNOWN',
          hasOrphanedLoginReservation: false,
          foreignConflicts: [],
          reason: loginRead.error
        });
        continue;
      }

      if (!loginRead.snap?.exists) {
        accountInspections.push({
          loginId: normId,
          role: spec.role,
          uid: null,
          status: 'NOT_PROVISIONED',
          authUserExists: false,
          loginReservationStatus: 'MISSING',
          hasOrphanedLoginReservation: false,
          foreignConflicts: []
        });
        continue;
      }

      const loginData = loginRead.snap.data() || {};
      const loginUid = loginData.uid || null;
      const matchingOp =
        filteredOps.find(
          (op) =>
            (Array.isArray(op.orphanedLoginReservations) &&
              op.orphanedLoginReservations.some((r) => r.loginId === normId)) ||
            (loginUid && Array.isArray(op.affectedUids) && op.affectedUids.includes(loginUid)) ||
            (Array.isArray(op.accountIntents) &&
              op.accountIntents.some((i) => i.loginId === normId))
        ) || null;
      const expectedOpId = targetOperationId || matchingOp?.operationId || loginData.operationId || null;
      const opRead = expectedOpId
        ? await safeReadDoc(db, `staging_bootstrap_operations/${expectedOpId}`)
        : null;
      const loginOwnership = classifyLoginReservationOwnership(
        loginRead,
        loginUid,
        normId,
        targetOperationId || matchingOp?.operationId || null,
        opRead
      );

      accountInspections.push({
        loginId: normId,
        role: spec.role,
        uid: loginUid,
        status:
          loginOwnership.status === 'OWNED_INCOMPLETE'
            ? 'INCOMPLETE'
            : loginOwnership.status === 'UNKNOWN'
              ? 'UNKNOWN'
              : 'FOREIGN_CONFLICT',
        authUserExists: false,
        loginReservationStatus: loginOwnership.status,
        hasOrphanedLoginReservation: loginOwnership.status === 'OWNED_INCOMPLETE',
        foreignConflicts:
          loginOwnership.status === 'FOREIGN_CONFLICT'
            ? [
                {
                  type: 'login_ids',
                  path: `login_ids/${normId}`,
                  uid: loginUid,
                  operationId: loginData.operationId || null
                }
              ]
            : []
      });
    }
  }

  return accountInspections;
}

/**
 * Performs strictly read-only inspection of unresolved staging operations, lock state,
 * exact-email intent reconciliations, and canonical account linkage.
 */
export async function inspectStagingRecovery(argv = [], deps = {}) {
  const { currentProj, currentDb } = validateStagingTargetConfiguration(false, null);
  const targetOperationId = readFlagValue(argv, '--operation-id');

  await (deps.operatorEmail ? Promise.resolve(deps.operatorEmail) : resolveHumanOperatorEmail());
  const { auth, db } = resolveValidatedClients(deps, currentProj, currentDb);

  const lockRead = await safeReadDoc(db, STAGING_LOCK_PATH);
  const lockState = !lockRead.ok
    ? { status: 'UNKNOWN', lock: null, error: lockRead.error }
    : lockRead.snap?.exists
      ? { status: 'LOCKED', lock: lockRead.snap.data() || null }
      : { status: 'UNLOCKED', lock: null };

  const unresolvedOps = await findUnresolvedOperations(db);
  const filteredOps = targetOperationId
    ? unresolvedOps.filter((op) => op.operationId === targetOperationId)
    : unresolvedOps;

  const accountInspections = await inspectCanonicalAccountsReadOnly(auth, db, filteredOps, targetOperationId);

  const intentReconciliations = [];
  for (const op of filteredOps) {
    const reconciled = await reconcileOperationIntents(op, auth, db);
    intentReconciliations.push(...reconciled);
  }

  console.log('\n[FLMS STAGING RECOVERY INSPECTION (READ-ONLY)]');
  console.log(`Lock status: ${lockState.status}`);
  console.log(`Unresolved operations: ${filteredOps.length}`);
  console.log(`Intent reconciliations: ${intentReconciliations.length}`);
  for (const op of filteredOps) {
    printManualRecoveryGuidance(op);
  }

  return {
    readOnly: true,
    projectId: currentProj,
    databaseId: currentDb,
    lockState,
    unresolvedOperations: filteredOps,
    accountInspections,
    intentReconciliations
  };
}

/**
 * Validates all accounts, intents, owned artifacts, ambiguous Auth records, IN_PROGRESS safety preconditions,
 * and lock ownership before atomically marking an operation MANUALLY_RESOLVED and releasing the owned lock.
 */
export async function resolveStagingOperation(argv = [], deps = {}) {
  const isExecute = argv.includes('--execute');
  const confirmedProject = readFlagValue(argv, '--confirm-project');
  const operationId = readFlagValue(argv, '--operation-id');
  const confirmProcessStopped =
    argv.includes('--confirm-process-stopped') || deps.confirmProcessStopped === true;

  if (!operationId) {
    throw new Error('CRITICAL: --resolve-operation requires --operation-id <operationId>.');
  }

  const { currentProj, currentDb } = validateStagingTargetConfiguration(isExecute, confirmedProject);
  if (!isExecute) {
    throw new Error(
      `CRITICAL: --resolve-operation requires --execute --confirm-project ${STAGING_PROJECT_ID}.`
    );
  }

  const operatorEmail = deps.operatorEmail || (await resolveHumanOperatorEmail());
  const { auth, db } = resolveValidatedClients(deps, currentProj, currentDb);

  const expectedOpPath = `staging_bootstrap_operations/${operationId}`;
  const opRef = db.doc(expectedOpPath);
  const opSnap = await opRef.get();
  if (!opSnap || !opSnap.exists) {
    throw new Error(
      `CRITICAL: Operation "${operationId}" does not exist in staging_bootstrap_operations.`
    );
  }

  const docId = opSnap.id || expectedOpPath.split('/').pop();
  const opData = opSnap.data() || {};
  if (opRef.path !== expectedOpPath || docId !== operationId || opData.operationId !== operationId) {
    throw new Error(
      `CRITICAL SECURITY ABORT: Operation document identity mismatch (path="${opRef.path}", id="${docId}", operationId="${opData.operationId}").`
    );
  }
  if (opData.projectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SECURITY ABORT: Operation "${operationId}" projectId "${opData.projectId}" does not match "${STAGING_PROJECT_ID}".`
    );
  }
  if (opData.databaseId !== STAGING_DATABASE_ID) {
    throw new Error(
      `CRITICAL SECURITY ABORT: Operation "${operationId}" databaseId "${opData.databaseId}" does not match "${STAGING_DATABASE_ID}".`
    );
  }

  if (opData.status === 'COMPLETED' || opData.status === 'MANUALLY_RESOLVED') {
    return {
      operationId,
      status: opData.status,
      alreadyResolved: true
    };
  }

  if (opData.status === 'IN_PROGRESS') {
    if (!confirmProcessStopped) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" is still in IN_PROGRESS state. Verify that the original bootstrap process has terminated and pass --confirm-process-stopped before resolving.`
      );
    }

    const hasValidProgressMetadata =
      typeof opData.stage === 'string' &&
      opData.stage.trim() !== '' &&
      typeof opData.step === 'string' &&
      opData.step.trim() !== '' &&
      typeof opData.provisioningStarted === 'boolean' &&
      Array.isArray(opData.accountIntents) &&
      Array.isArray(opData.affectedUids) &&
      Array.isArray(opData.accountStages);

    if (!hasValidProgressMetadata) {
      throw new Error(
        `CRITICAL SECURITY ABORT: IN_PROGRESS operation "${operationId}" has missing or insufficient progress metadata (requires stage, step, boolean provisioningStarted, accountIntents, affectedUids, and accountStages). Cannot infer a clean state from empty arrays.`
      );
    }

    if (opData.accountIntents.length === 0) {
      const isCleanInitialPhase =
        opData.stage === 'INITIALIZATION' && opData.step === 'LOCK_AND_OPERATION_CREATION';
      const isCleanBranchPhase =
        opData.stage === 'BRANCH_PROVISIONING' &&
        (opData.step === 'BRANCH_VERIFICATION' || opData.step.startsWith('BRANCH_CREATION:'));

      if (opData.provisioningStarted !== false || (!isCleanInitialPhase && !isCleanBranchPhase)) {
        throw new Error(
          `CRITICAL SECURITY ABORT: IN_PROGRESS operation "${operationId}" cannot be resolved with empty accountIntents because durable record does not prove provisioning never started (provisioningStarted=${opData.provisioningStarted}, stage="${opData.stage}", step="${opData.step}").`
        );
      }
      if (opData.affectedUids.length > 0 || opData.accountStages.length > 0) {
        throw new Error(
          `CRITICAL SECURITY ABORT: IN_PROGRESS operation "${operationId}" has inconsistent metadata (provisioningStarted=false yet affectedUids/accountStages are non-empty).`
        );
      }

      // Verify staging branch docs are either absent or have exact verified staging provenance
      for (const b of STAGING_BRANCHES) {
        const branchRead = await safeReadDoc(db, `branches/${b.branchId}`);
        if (!branchRead.ok) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Cannot resolve IN_PROGRESS operation "${operationId}" because reading branch "${b.branchId}" failed (${branchRead.error}).`
          );
        }
        if (branchRead.snap?.exists) {
          const branchData = branchRead.snap.data() || {};
          const isVerifiedBranch =
            branchData.stagingBootstrap === true &&
            branchData.projectId === STAGING_PROJECT_ID &&
            branchData.branchId === b.branchId &&
            branchData.name === b.name &&
            branchData.region === b.region;
          if (!isVerifiedBranch) {
            throw new Error(
              `CRITICAL SECURITY ABORT: Cannot resolve IN_PROGRESS operation "${operationId}" because branch "${b.branchId}" has missing or foreign provenance.`
            );
          }
        }
      }

      // Even when provisioningStarted === false, inspect canonical accounts & artifacts before permitting resolution
      const canonicalCheck = await inspectCanonicalAccountsReadOnly(auth, db, [opData], operationId);
      for (const acc of canonicalCheck) {
        if (acc.status === 'UNKNOWN') {
          throw new Error(
            `CRITICAL SECURITY ABORT: Cannot resolve IN_PROGRESS operation "${operationId}" because inspection of "${acc.loginId}" returned UNKNOWN (${acc.reason || 'read error'}).`
          );
        }
        if (acc.status === 'INCOMPLETE') {
          throw new Error(
            `CRITICAL SECURITY ABORT: Cannot resolve IN_PROGRESS operation "${operationId}" because unresolved account or artifact exists for "${acc.loginId}" (authUserExists=${acc.authUserExists}, hasOrphanedLoginReservation=${acc.hasOrphanedLoginReservation}).`
          );
        }
      }
    }
  }

  // Verify exact 1-to-1 integrity of affectedUids <-> accountStages (never skip missing entries)
  const affectedUids = opData.affectedUids;
  const accountStages = opData.accountStages;

  if (!Array.isArray(affectedUids) || !Array.isArray(accountStages)) {
    throw new Error(
      `CRITICAL SECURITY ABORT: Operation "${operationId}" is missing valid affectedUids or accountStages arrays.`
    );
  }

  const seenAffected = new Set();
  for (const uid of affectedUids) {
    if (!uid || typeof uid !== 'string') {
      throw new Error(`CRITICAL SECURITY ABORT: Operation "${operationId}" contains invalid affectedUid.`);
    }
    if (seenAffected.has(uid)) {
      throw new Error(`CRITICAL SECURITY ABORT: Operation "${operationId}" contains duplicate affectedUid "${uid}".`);
    }
    seenAffected.add(uid);
  }

  const accountSpecsByUid = new Map();
  for (const entry of accountStages) {
    if (!entry || !entry.uid || typeof entry.uid !== 'string' || !entry.loginId || !entry.role || !entry.branchId) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" contains incomplete accountStages metadata.`
      );
    }
    if (accountSpecsByUid.has(entry.uid)) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" contains duplicate accountStages entry for UID "${entry.uid}".`
      );
    }
    if (!seenAffected.has(entry.uid)) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" accountStages contains unexpected UID "${entry.uid}" absent from affectedUids.`
      );
    }
    const canonical = getCanonicalSpecByLoginId(entry.loginId);
    if (!canonical || canonical.role !== entry.role || canonical.branchId !== entry.branchId) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" accountStages entry for UID "${entry.uid}" has invalid loginId/role/branchId (${entry.loginId}/${entry.role}/${entry.branchId}).`
      );
    }
    accountSpecsByUid.set(entry.uid, entry);
  }

  for (const uid of affectedUids) {
    if (!accountSpecsByUid.has(uid)) {
      throw new Error(
        `CRITICAL SECURITY ABORT: Operation "${operationId}" affectedUid "${uid}" has no corresponding accountStages entry.`
      );
    }
  }

  const unresolvedReasons = [];
  const preservedForeignConflicts = [];

  for (const uid of affectedUids) {
    const spec = accountSpecsByUid.get(uid);
    const linkage = await inspectAccountLinkage(
      uid,
      auth,
      db,
      spec.role,
      spec.loginId,
      spec.branchId,
      operationId
    );
    if (Array.isArray(linkage.foreignConflicts) && linkage.foreignConflicts.length > 0) {
      preservedForeignConflicts.push(...linkage.foreignConflicts);
    }

    if (linkage.status === 'UNKNOWN') {
      unresolvedReasons.push(`UID ${uid} (${spec.loginId}) verification is still UNKNOWN`);
    } else if (linkage.status === 'INCOMPLETE') {
      if (linkage.authUserExists && linkage.authDisabled !== true) {
        unresolvedReasons.push(
          `UID ${uid} (${spec.loginId}) is INCOMPLETE and Auth account is still ENABLED`
        );
      }
      if (linkage.hasOrphanedLoginReservation) {
        unresolvedReasons.push(`Owned orphaned login_ids/${spec.loginId} still exists`);
      }
      if (linkage.hasIncompleteBootstrapRecord) {
        unresolvedReasons.push(`Owned incomplete staging_bootstrap_records/${uid} still exists`);
      }
      if (linkage.hasIncompleteUserProfile) {
        unresolvedReasons.push(`Owned incomplete users/${uid} still exists`);
      }
      if (linkage.hasIncompleteAdminProfile) {
        unresolvedReasons.push(`Owned incomplete admins/${uid} still exists`);
      }
    }
  }

  // Reconcile any incomplete accountIntents (handles abrupt interruption before UID checkpoint)
  const intentReconciliations = await reconcileOperationIntents(opData, auth, db);
  for (const recIntent of intentReconciliations) {
    if (Array.isArray(recIntent.foreignConflicts) && recIntent.foreignConflicts.length > 0) {
      for (const fc of recIntent.foreignConflicts) {
        if (!preservedForeignConflicts.some((existing) => existing.path === fc.path)) {
          preservedForeignConflicts.push(fc);
        }
      }
    }

    if (recIntent.classification === 'UNKNOWN') {
      unresolvedReasons.push(`Intent lookup for "${recIntent.loginId}" is still UNKNOWN`);
    } else if (recIntent.classification === 'UNRELATED_ACCOUNT_DETECTED') {
      unresolvedReasons.push(
        `Intent for "${recIntent.loginId}" collided with unrelated Auth account ${recIntent.detectedAuthUid || 'unknown'}`
      );
    } else if (
      recIntent.classification === 'AUTH_CREATED_BEFORE_UID_CHECKPOINT' ||
      recIntent.classification === 'INCOMPLETE_AUTH_MATCH'
    ) {
      if (recIntent.authDisabled !== true) {
        unresolvedReasons.push(
          `Intent-reconciled Auth account ${recIntent.detectedAuthUid} (${recIntent.loginId}) is INCOMPLETE and still ENABLED`
        );
      }
      if (recIntent.hasOrphanedLoginReservation) {
        unresolvedReasons.push(`Owned orphaned login_ids/${recIntent.loginId} still exists`);
      }
      if (recIntent.hasIncompleteBootstrapRecord) {
        unresolvedReasons.push(
          `Owned incomplete staging_bootstrap_records/${recIntent.detectedAuthUid} still exists`
        );
      }
      if (recIntent.hasIncompleteUserProfile) {
        unresolvedReasons.push(
          `Owned incomplete users/${recIntent.detectedAuthUid} still exists`
        );
      }
      if (recIntent.hasIncompleteAdminProfile) {
        unresolvedReasons.push(
          `Owned incomplete admins/${recIntent.detectedAuthUid} still exists`
        );
      }
    } else {
      const artifactUid = recIntent.artifactUid || recIntent.recordedUid || recIntent.detectedAuthUid || 'unknown';
      if (recIntent.hasOrphanedLoginReservation) {
        unresolvedReasons.push(`Owned orphaned login_ids/${recIntent.loginId} still exists`);
      }
      if (recIntent.hasIncompleteBootstrapRecord) {
        unresolvedReasons.push(
          `Owned incomplete staging_bootstrap_records/${artifactUid} still exists`
        );
      }
      if (recIntent.hasIncompleteUserProfile) {
        unresolvedReasons.push(`Owned incomplete users/${artifactUid} still exists`);
      }
      if (recIntent.hasIncompleteAdminProfile) {
        unresolvedReasons.push(`Owned incomplete admins/${artifactUid} still exists`);
      }
    }
  }

  // Re-verify any recorded orphaned login reservations and incomplete bootstrap records directly
  const verifiedOpRead = { ok: true, snap: opSnap };
  for (const r of opData.orphanedLoginReservations || []) {
    if (!r?.path) {
      unresolvedReasons.push('Invalid recorded orphanedLoginReservations entry');
      continue;
    }
    const readRes = await safeReadDoc(db, r.path);
    const ownership = classifyLoginReservationOwnership(
      readRes,
      r.uid,
      r.loginId,
      operationId,
      verifiedOpRead
    );
    if (ownership.status === 'UNKNOWN') {
      unresolvedReasons.push(`Unable to verify recorded reservation ${r.path}: ${ownership.error}`);
    } else if (ownership.status === 'OWNED_INCOMPLETE') {
      unresolvedReasons.push(`Owned orphaned reservation ${r.path} still exists`);
    }
  }

  for (const rec of opData.incompleteBootstrapRecords || []) {
    if (!rec?.path) {
      unresolvedReasons.push('Invalid recorded incompleteBootstrapRecords entry');
      continue;
    }
    const readRes = await safeReadDoc(db, rec.path);
    const spec = getCanonicalSpecByLoginId(rec.loginId);
    const ownership = classifyBootstrapRecordOwnership(
      readRes,
      rec.uid,
      rec.loginId,
      spec?.role || null,
      spec?.branchId || null,
      operationId,
      verifiedOpRead
    );
    if (ownership.status === 'UNKNOWN') {
      unresolvedReasons.push(`Unable to verify recorded bootstrap doc ${rec.path}: ${ownership.error}`);
    } else if (ownership.status === 'OWNED_INCOMPLETE') {
      unresolvedReasons.push(`Owned incomplete bootstrap record ${rec.path} still exists`);
    }
  }

  // Re-verify any unresolved ambiguous Auth creation entries
  for (const amb of opData.ambiguousAuthCreations || []) {
    if (amb?.outcome === 'CONFIRMED_ABSENT' || amb?.resolved === true) {
      continue;
    }
    let foundUser = null;
    try {
      foundUser = await auth.getUserByEmail(amb.email);
    } catch (err) {
      const isNotFound =
        err?.code === 'auth/user-not-found' || String(err?.message || '').includes('user-not-found');
      if (!isNotFound) {
        unresolvedReasons.push(`Ambiguous Auth lookup for "${amb.loginId}" is still UNKNOWN`);
        continue;
      }
    }
    if (foundUser) {
      const linkage = await inspectAccountLinkage(
        foundUser.uid,
        auth,
        db,
        amb.role,
        amb.loginId,
        amb.branchId,
        operationId
      );
      if (linkage.status === 'UNKNOWN') {
        unresolvedReasons.push(`Ambiguous Auth account ${foundUser.uid} (${amb.loginId}) is still UNKNOWN`);
      } else if (linkage.status === 'INCOMPLETE') {
        if (linkage.authUserExists && linkage.authDisabled !== true) {
          unresolvedReasons.push(
            `Ambiguous Auth account ${foundUser.uid} (${amb.loginId}) still exists and is ENABLED`
          );
        }
        if (linkage.hasOrphanedLoginReservation) {
          unresolvedReasons.push(`Owned orphaned login_ids/${amb.loginId} still exists`);
        }
        if (linkage.hasIncompleteBootstrapRecord) {
          unresolvedReasons.push(`Owned incomplete staging_bootstrap_records/${foundUser.uid} still exists`);
        }
      }
    }
  }

  if (unresolvedReasons.length > 0) {
    throw new Error(
      `CRITICAL SECURITY ABORT: Cannot mark operation "${operationId}" resolved because unresolved state remains: ${unresolvedReasons.join('; ')}.`
    );
  }

  // Atomically mark operation MANUALLY_RESOLVED and release the owned lock in the same transaction
  await finalizeOperationAndReleaseOwnedLock(db, {
    operationId,
    nextStatus: 'MANUALLY_RESOLVED',
    updateData: {
      resolved: true,
      resolvedBy: operatorEmail,
      resolvedAt: new Date().toISOString(),
      preservedForeignConflicts
    }
  });

  console.log(`[FLMS RECOVERY] Operation "${operationId}" marked as MANUALLY_RESOLVED by ${operatorEmail}.`);
  return {
    operationId,
    status: 'MANUALLY_RESOLVED',
    resolvedBy: operatorEmail,
    preservedForeignConflicts
  };
}

/**
 * Main Staging Bootstrap entrypoint.
 * Defaults to DRY-RUN (read-only). Actual writes require --execute and --confirm-project flms-staging-2026.
 */
export async function bootstrapStaging(argv = process.argv.slice(2), deps = {}) {
  if (argv.includes('--inspect-recovery')) {
    return inspectStagingRecovery(argv, deps);
  }
  if (argv.includes('--resolve-operation')) {
    return resolveStagingOperation(argv, deps);
  }

  const isExecute = argv.includes('--execute');
  const confirmProjectIdx = argv.indexOf('--confirm-project');
  const confirmedProject = confirmProjectIdx !== -1 ? argv[confirmProjectIdx + 1] : null;
  const dryRun = !isExecute || argv.includes('--dry-run');

  console.log(`[FLMS Staging Bootstrap] Mode: ${dryRun ? 'DRY-RUN (Read-only preview)' : 'EXECUTE'}`);

  const { currentProj, currentDb } = validateStagingTargetConfiguration(isExecute, confirmedProject);

  console.log(`[FLMS Staging Bootstrap] Target Project: ${currentProj}, Database: ${currentDb}`);

  // Enforce safe interactive credential presentation BEFORE any writes or account creation in EXECUTE mode
  assertSafeCredentialPresentation({
    dryRun,
    isCi: deps.isCi,
    isInteractiveTty: deps.isInteractiveTty
  });

  // Verify human operator authorization
  console.log('[FLMS Staging Bootstrap] Verifying human operator authorization...');
  const operatorEmail = deps.operatorEmail || (await resolveHumanOperatorEmail());
  console.log(`[FLMS Staging Bootstrap] Verified Operator: ${operatorEmail}`);

  const { auth, db } = resolveValidatedClients(deps, currentProj, currentDb);

  // Abort safely if any previous operation is still IN_PROGRESS or RECOVERY_REQUIRED
  const unresolvedOps = await findUnresolvedOperations(db);
  if (unresolvedOps.length > 0) {
    const first = unresolvedOps[0];
    printManualRecoveryGuidance(first);
    throw new Error(
      `CRITICAL SECURITY ABORT: Unresolved partial staging bootstrap operation(s) detected (${unresolvedOps
        .map((o) => o.operationId)
        .join(', ')}). Normal bootstrap retry cannot proceed until inspected and resolved.`
    );
  }

  // Read-only lock check before proceeding (in both dry-run and execute mode)
  const existingLockSnap = await db.doc(STAGING_LOCK_PATH).get();
  if (existingLockSnap && existingLockSnap.exists) {
    const existingLock = existingLockSnap.data() || {};
    throw new Error(
      `CRITICAL SECURITY ABORT: Staging bootstrap lock "${STAGING_LOCK_PATH}" is currently held by operation "${existingLock.operationId || 'unknown'}" (status="${existingLock.status || 'unknown'}", acquiredAt="${existingLock.acquiredAt || 'unknown'}"). Concurrent execution and automatic stale lock takeover are strictly forbidden.`
    );
  }

  const operationId = `bootstrap_op_${crypto.randomUUID()}`;
  const opRef = db.doc(`staging_bootstrap_operations/${operationId}`);
  const accountIntents = [];
  const newlyCreatedAccounts = [];
  const credentialSummary = [];
  const generatedTempPasswords = [];
  const ambiguousAuthCreations = [];
  let lockAcquired = false;
  let currentStage = 'INITIALIZATION';
  let currentStep = 'LOCK_AND_OPERATION_CREATION';

  async function persistCheckpoint(stage, step) {
    if (dryRun || !lockAcquired) return;
    await updateVerifiedOperationRecord(opRef, operationId, {
      provisioningStarted: stage !== 'INITIALIZATION' && stage !== 'BRANCH_PROVISIONING',
      stage,
      step,
      accountIntents: accountIntents.map((i) => ({ ...i })),
      affectedUids: newlyCreatedAccounts.map((a) => a.uid),
      accountStages: newlyCreatedAccounts.map((a) => ({
        uid: a.uid,
        loginId: a.loginId,
        role: a.role,
        branchId: a.branchId,
        reachedStage: a.reachedStage
      })),
      updatedAt: new Date().toISOString()
    });
  }

  try {
    // Atomically acquire single-operation lock and create operation record (never in dry-run)
    if (!dryRun) {
      await acquireBootstrapLockAndCreateOperation(db, {
        operationId,
        operatorEmail,
        stage: currentStage,
        step: currentStep
      });
      lockAcquired = true;
    }

    // -------------------------------------------------------------------------
    // 1. Branch Protection & Provisioning
    // -------------------------------------------------------------------------
    currentStage = 'BRANCH_PROVISIONING';
    currentStep = 'BRANCH_VERIFICATION';
    await persistCheckpoint(currentStage, currentStep);

    for (const b of STAGING_BRANCHES) {
      console.log(`[FLMS Staging Bootstrap] Checking branch: ${b.branchId}...`);
      const branchRef = db.doc(`branches/${b.branchId}`);
      const branchSnap = await branchRef.get();

      if (branchSnap.exists) {
        const branchData = branchSnap.data() || {};
        const isVerifiedBranch =
          branchData.stagingBootstrap === true &&
          branchData.projectId === STAGING_PROJECT_ID &&
          branchData.branchId === b.branchId &&
          branchData.name === b.name &&
          branchData.region === b.region;

        if (!isVerifiedBranch) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Branch "${b.branchId}" already exists and does not match staging bootstrap provenance or expected attributes (requires stagingBootstrap: true, projectId: "${STAGING_PROJECT_ID}", branchId: "${b.branchId}", name: "${b.name}", region: "${b.region}"). Legacy branches with missing projectId or mismatched attributes require manual resolution. Refusing to overwrite or modify branch records.`
          );
        }
        console.log(`[FLMS] Verified existing staging bootstrap branch: ${b.branchId}`);
      } else {
        console.log(`[FLMS] ${dryRun ? '[DRY-RUN] Would create branch:' : 'Creating branch:'} ${b.branchId}`);
        if (!dryRun) {
          currentStep = `BRANCH_CREATION:${b.branchId}`;
          await persistCheckpoint(currentStage, currentStep);
          try {
            await atomicCreateDoc(branchRef, {
              branchId: b.branchId,
              name: b.name,
              region: b.region,
              status: 'ACTIVE',
              stagingBootstrap: true,
              projectId: STAGING_PROJECT_ID,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });
          } catch (branchCreateErr) {
            throw new Error(
              `CRITICAL SECURITY ABORT: Atomic creation of branch "${b.branchId}" failed: ${branchCreateErr.message}`
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 2. Owner Account Verification & Provisioning
    // -------------------------------------------------------------------------
    currentStage = 'OWNER_PROVISIONING';
    currentStep = 'OWNER_AUTH_LOOKUP';
    const ownerLoginId = normalizeLoginId(STAGING_OWNER_SPEC.loginId);
    const ownerEmail = syntheticEmailForLoginId(ownerLoginId);
    const ownerName = STAGING_OWNER_SPEC.name;
    let ownerUid;

    console.log(`[FLMS Staging Bootstrap] Inspecting Owner account (${ownerEmail})...`);
    const existingOwner = await auth.getUserByEmail(ownerEmail).catch((err) => {
      if (err.code === 'auth/user-not-found' || String(err.message).includes('user-not-found')) {
        return null;
      }
      throw err;
    });

    if (existingOwner) {
      currentStep = 'OWNER_PROVENANCE_VERIFICATION';
      ownerUid = existingOwner.uid;
      console.log(
        `[FLMS Staging Bootstrap] Existing Owner Auth user found (${ownerUid}). Verifying bootstrap provenance...`
      );

      if (existingOwner.email !== ownerEmail) {
        throw new Error(
          `CRITICAL SECURITY ABORT: Existing Owner Auth email "${existingOwner.email}" does not match expected synthetic email "${ownerEmail}". Manual resolution required.`
        );
      }

      const ownerLinkage = await inspectAccountLinkage(
        ownerUid,
        auth,
        db,
        'OWNER',
        ownerLoginId,
        'br_mumbai'
      );

      if (ownerLinkage.status === 'UNKNOWN') {
        throw new Error(
          `CRITICAL SECURITY ABORT: Unable to verify existing Owner Auth account (${ownerUid}) due to verification read error (${ownerLinkage.reason || 'unknown'}). Manual resolution required.`
        );
      }

      if (ownerLinkage.status !== 'LINKED') {
        const opHint = ownerLinkage.operationId
          ? ` (previous operationId: ${ownerLinkage.operationId})`
          : '';
        throw new Error(
          `CRITICAL SECURITY ABORT: Existing Owner Auth account (${ownerUid}) cannot be verified as a trusted staging bootstrap account${opHint}. Missing or mismatched bootstrap provenance, admin document, user profile, or login_ids mapping. Manual resolution required.`
        );
      }
      console.log(`[FLMS] Provenance verified for existing Owner (${ownerUid}). Preserving credentials.`);
    } else {
      // Auth account does not exist. Check login_ids reservation in Firestore before creating Auth user!
      currentStep = 'OWNER_LOGIN_ID_CHECK';
      console.log(`[FLMS Staging Bootstrap] Checking login ID reservation for "${ownerLoginId}"...`);
      const existingLoginSnap = await db.doc(`login_ids/${ownerLoginId}`).get();
      if (existingLoginSnap.exists) {
        const existingData = existingLoginSnap.data() || {};
        throw new Error(
          `CRITICAL SECURITY ABORT: Login ID "${ownerLoginId}" already exists in Firestore (assigned to UID "${existingData.uid || 'unknown'}", state: "${existingData.state || 'unknown'}"), but Auth account does not exist. Refusing to create new Auth account or overwrite existing login-ID mapping. Manual resolution required.`
        );
      }

      if (dryRun) {
        ownerUid = 'dry_run_owner_uid';
        console.log(
          `[FLMS] [DRY-RUN] Would create Owner Auth user: ${ownerEmail} and reserve login ID: ${ownerLoginId}`
        );
      } else {
        // Persist durable account intent BEFORE Auth creation (zero passwords stored)
        currentStep = 'OWNER_AUTH_CREATION_INTENT';
        const ownerIntent = {
          operationId,
          loginId: ownerLoginId,
          role: 'OWNER',
          branchId: 'br_mumbai',
          email: ownerEmail,
          stage: 'AUTH_CREATION_INTENT',
          uid: null,
          recordedAt: new Date().toISOString()
        };
        accountIntents.push(ownerIntent);
        await persistCheckpoint(currentStage, currentStep);

        currentStep = 'OWNER_AUTH_CREATION';
        const tempPassword = generateSecureTempPassword(16);
        generatedTempPasswords.push(tempPassword);

        let createRes;
        try {
          createRes = await createAuthUserSafely({
            auth,
            db,
            email: ownerEmail,
            password: tempPassword,
            displayName: ownerName,
            role: 'OWNER',
            loginId: ownerLoginId,
            branchId: 'br_mumbai',
            operationId,
            generatedTempPasswords,
            ambiguousAuthCreations
          });
        } catch (createErr) {
          const lastAmb = ambiguousAuthCreations[ambiguousAuthCreations.length - 1];
          if (lastAmb?.outcome === 'CONFIRMED_ABSENT') {
            ownerIntent.stage = 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT';
          }
          throw createErr;
        }
        ownerUid = createRes.user.uid;

        // Persist UID checkpoint immediately after Auth creation
        ownerIntent.uid = ownerUid;
        ownerIntent.stage = 'AUTH_ACCOUNT_CREATED';
        ownerIntent.updatedAt = new Date().toISOString();

        const ownerAccountEntry = {
          uid: ownerUid,
          role: 'OWNER',
          loginId: ownerLoginId,
          branchId: 'br_mumbai',
          reachedStage: 'AUTH_ACCOUNT_CREATED'
        };
        newlyCreatedAccounts.push(ownerAccountEntry);
        credentialSummary.push({
          uid: ownerUid,
          role: 'OWNER',
          loginId: ownerLoginId,
          branchId: 'br_mumbai',
          email: ownerEmail,
          tempPassword
        });
        currentStep = 'OWNER_AUTH_CREATED';
        await persistCheckpoint(currentStage, currentStep);

        const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);

        currentStep = 'OWNER_LOGIN_ID_RESERVATION';
        try {
          await atomicCreateDoc(db.doc(`login_ids/${ownerLoginId}`), {
            loginId: ownerLoginId,
            uid: ownerUid,
            operationId,
            state: 'ACTIVE',
            stagingBootstrap: true,
            updatedAt: new Date().toISOString()
          });
          ownerAccountEntry.reachedStage = 'LOGIN_ID_RESERVED';
          ownerIntent.stage = 'LOGIN_ID_RESERVED';
          ownerIntent.updatedAt = new Date().toISOString();
          await persistCheckpoint(currentStage, 'OWNER_LOGIN_ID_RESERVED');
        } catch (resErr) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Atomic creation of login ID reservation "${ownerLoginId}" failed: ${resErr.message}`
          );
        }

        currentStep = 'OWNER_BOOTSTRAP_RECORD';
        try {
          await atomicCreateDoc(db.doc(`staging_bootstrap_records/${ownerUid}`), {
            uid: ownerUid,
            loginId: ownerLoginId,
            role: 'OWNER',
            branchId: 'br_mumbai',
            projectId: STAGING_PROJECT_ID,
            operationId,
            trustedBootstrap: true,
            bootstrappedAt: new Date().toISOString()
          });
          ownerAccountEntry.reachedStage = 'BOOTSTRAP_RECORD_CREATED';
          ownerIntent.stage = 'BOOTSTRAP_RECORD_CREATED';
          ownerIntent.updatedAt = new Date().toISOString();
          await persistCheckpoint(currentStage, 'OWNER_BOOTSTRAP_RECORD_CREATED');
        } catch (recErr) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Atomic creation of staging bootstrap record "${ownerUid}" failed: ${recErr.message}`
          );
        }

        currentStep = 'OWNER_ADMIN_PROFILE';
        try {
          await atomicCreateDoc(db.doc(`admins/${ownerUid}`), {
            uid: ownerUid,
            email: ownerEmail,
            loginId: ownerLoginId,
            role: 'OWNER',
            isOwner: true,
            status: 'active',
            archived: false,
            stagingBootstrap: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
          ownerAccountEntry.reachedStage = 'ADMIN_PROFILE_CREATED';
          ownerIntent.stage = 'ADMIN_PROFILE_CREATED';
          ownerIntent.updatedAt = new Date().toISOString();
          await persistCheckpoint(currentStage, 'OWNER_ADMIN_PROFILE_CREATED');
        } catch (adminErr) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Atomic creation of admin document "${ownerUid}" failed: ${adminErr.message}`
          );
        }

        currentStep = 'OWNER_USER_PROFILE';
        try {
          await atomicCreateDoc(db.doc(`users/${ownerUid}`), {
            userId: ownerUid,
            employeeId: 'FLMS-STG-OWNER',
            loginId: ownerLoginId,
            name: ownerName,
            email: ownerEmail,
            role: 'OWNER',
            branchId: 'br_mumbai',
            branchName: 'Mumbai Staging Branch',
            status: 'ACTIVE',
            archived: false,
            mustChangePassword: true,
            tempPasswordExpiresAt: expiresAt,
            stagingBootstrap: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
          ownerAccountEntry.reachedStage = 'USER_PROFILE_CREATED';
          ownerIntent.stage = 'USER_PROFILE_CREATED';
          ownerIntent.updatedAt = new Date().toISOString();
          await persistCheckpoint(currentStage, 'OWNER_USER_PROFILE_CREATED');
        } catch (userErr) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Atomic creation of user profile "${ownerUid}" failed: ${userErr.message}`
          );
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3. Employee Account Verification & Provisioning
    // -------------------------------------------------------------------------
    currentStage = 'EMPLOYEE_PROVISIONING';

    for (const emp of STAGING_EMPLOYEES) {
      const normEmpId = normalizeLoginId(emp.loginId);
      const empEmail = syntheticEmailForLoginId(normEmpId);
      let empUid;

      currentStep = `EMPLOYEE_AUTH_LOOKUP:${normEmpId}`;
      console.log(`[FLMS Staging Bootstrap] Inspecting employee account (${empEmail})...`);
      const existingEmp = await auth.getUserByEmail(empEmail).catch((err) => {
        if (err.code === 'auth/user-not-found' || String(err.message).includes('user-not-found')) {
          return null;
        }
        throw err;
      });

      if (existingEmp) {
        currentStep = `EMPLOYEE_PROVENANCE_VERIFICATION:${normEmpId}`;
        empUid = existingEmp.uid;
        console.log(
          `[FLMS Staging Bootstrap] Existing employee Auth user found (${empUid}). Verifying bootstrap provenance...`
        );

        if (existingEmp.email !== empEmail) {
          throw new Error(
            `CRITICAL SECURITY ABORT: Existing employee Auth email "${existingEmp.email}" does not match expected synthetic email "${empEmail}". Manual resolution required.`
          );
        }

        const empLinkage = await inspectAccountLinkage(
          empUid,
          auth,
          db,
          emp.role,
          normEmpId,
          emp.branchId
        );

        if (empLinkage.status === 'UNKNOWN') {
          throw new Error(
            `CRITICAL SECURITY ABORT: Unable to verify existing employee Auth account for "${normEmpId}" (${empUid}) due to verification read error (${empLinkage.reason || 'unknown'}). Manual resolution required.`
          );
        }

        if (empLinkage.status !== 'LINKED') {
          const opHint = empLinkage.operationId
            ? ` (previous operationId: ${empLinkage.operationId})`
            : '';
          throw new Error(
            `CRITICAL SECURITY ABORT: Existing employee Auth account for "${normEmpId}" (${empUid}) cannot be verified as a trusted staging bootstrap account${opHint}. Role, branch, profile, or login_ids provenance mismatch. Manual resolution required.`
          );
        }
        console.log(
          `[FLMS] Provenance verified for existing employee ${normEmpId} (${empUid}). Preserving credentials.`
        );
      } else {
        // Auth user does NOT exist. Check login_ids reservation in Firestore first!
        currentStep = `EMPLOYEE_LOGIN_ID_CHECK:${normEmpId}`;
        console.log(`[FLMS Staging Bootstrap] Checking login ID reservation for "${normEmpId}"...`);
        const existingLoginSnap = await db.doc(`login_ids/${normEmpId}`).get();
        if (existingLoginSnap.exists) {
          const existingData = existingLoginSnap.data() || {};
          throw new Error(
            `CRITICAL SECURITY ABORT: Login ID "${normEmpId}" already exists in Firestore (assigned to UID "${existingData.uid || 'unknown'}", state: "${existingData.state || 'unknown'}"), but Auth account does not exist. Refusing to create new Auth account or overwrite existing login-ID mapping. Manual resolution required.`
          );
        }

        if (dryRun) {
          empUid = `dry_run_${normEmpId}_uid`;
          console.log(
            `[FLMS] [DRY-RUN] Would create Employee Auth user: ${empEmail} and reserve login ID: ${normEmpId}`
          );
        } else {
          // Persist durable account intent BEFORE Auth creation (zero passwords stored)
          currentStep = `EMPLOYEE_AUTH_CREATION_INTENT:${normEmpId}`;
          const empIntent = {
            operationId,
            loginId: normEmpId,
            role: emp.role,
            branchId: emp.branchId,
            email: empEmail,
            stage: 'AUTH_CREATION_INTENT',
            uid: null,
            recordedAt: new Date().toISOString()
          };
          accountIntents.push(empIntent);
          await persistCheckpoint(currentStage, currentStep);

          currentStep = `EMPLOYEE_AUTH_CREATION:${normEmpId}`;
          const tempPassword = generateSecureTempPassword(14);
          generatedTempPasswords.push(tempPassword);

          let createRes;
          try {
            createRes = await createAuthUserSafely({
              auth,
              db,
              email: empEmail,
              password: tempPassword,
              displayName: emp.name,
              role: emp.role,
              loginId: normEmpId,
              branchId: emp.branchId,
              operationId,
              generatedTempPasswords,
              ambiguousAuthCreations
            });
          } catch (createErr) {
            const lastAmb = ambiguousAuthCreations[ambiguousAuthCreations.length - 1];
            if (lastAmb?.outcome === 'CONFIRMED_ABSENT') {
              empIntent.stage = 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT';
            }
            throw createErr;
          }
          empUid = createRes.user.uid;

          // Persist UID checkpoint immediately after Auth creation
          empIntent.uid = empUid;
          empIntent.stage = 'AUTH_ACCOUNT_CREATED';
          empIntent.updatedAt = new Date().toISOString();

          const empAccountEntry = {
            uid: empUid,
            role: emp.role,
            loginId: normEmpId,
            branchId: emp.branchId,
            reachedStage: 'AUTH_ACCOUNT_CREATED'
          };
          newlyCreatedAccounts.push(empAccountEntry);
          credentialSummary.push({
            uid: empUid,
            role: emp.role,
            loginId: normEmpId,
            branchId: emp.branchId,
            email: empEmail,
            tempPassword
          });
          currentStep = `EMPLOYEE_AUTH_CREATED:${normEmpId}`;
          await persistCheckpoint(currentStage, currentStep);

          const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);

          currentStep = `EMPLOYEE_LOGIN_ID_RESERVATION:${normEmpId}`;
          try {
            await atomicCreateDoc(db.doc(`login_ids/${normEmpId}`), {
              loginId: normEmpId,
              uid: empUid,
              operationId,
              state: 'ACTIVE',
              stagingBootstrap: true,
              updatedAt: new Date().toISOString()
            });
            empAccountEntry.reachedStage = 'LOGIN_ID_RESERVED';
            empIntent.stage = 'LOGIN_ID_RESERVED';
            empIntent.updatedAt = new Date().toISOString();
            await persistCheckpoint(currentStage, `EMPLOYEE_LOGIN_ID_RESERVED:${normEmpId}`);
          } catch (resErr) {
            throw new Error(
              `CRITICAL SECURITY ABORT: Atomic creation of login ID reservation "${normEmpId}" failed: ${resErr.message}`
            );
          }

          currentStep = `EMPLOYEE_BOOTSTRAP_RECORD:${normEmpId}`;
          try {
            await atomicCreateDoc(db.doc(`staging_bootstrap_records/${empUid}`), {
              uid: empUid,
              loginId: normEmpId,
              role: emp.role,
              branchId: emp.branchId,
              projectId: STAGING_PROJECT_ID,
              operationId,
              trustedBootstrap: true,
              bootstrappedAt: new Date().toISOString()
            });
            empAccountEntry.reachedStage = 'BOOTSTRAP_RECORD_CREATED';
            empIntent.stage = 'BOOTSTRAP_RECORD_CREATED';
            empIntent.updatedAt = new Date().toISOString();
            await persistCheckpoint(currentStage, `EMPLOYEE_BOOTSTRAP_RECORD_CREATED:${normEmpId}`);
          } catch (recErr) {
            throw new Error(
              `CRITICAL SECURITY ABORT: Atomic creation of staging bootstrap record "${empUid}" failed: ${recErr.message}`
            );
          }

          currentStep = `EMPLOYEE_USER_PROFILE:${normEmpId}`;
          try {
            await atomicCreateDoc(db.doc(`users/${empUid}`), {
              userId: empUid,
              employeeId: `FLMS-STG-${normEmpId.toUpperCase()}`,
              loginId: normEmpId,
              name: emp.name,
              email: empEmail,
              role: emp.role,
              branchId: emp.branchId,
              branchName: emp.branchName,
              status: 'ACTIVE',
              archived: false,
              mustChangePassword: true,
              tempPasswordExpiresAt: expiresAt,
              stagingBootstrap: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });
            empAccountEntry.reachedStage = 'USER_PROFILE_CREATED';
            empIntent.stage = 'USER_PROFILE_CREATED';
            empIntent.updatedAt = new Date().toISOString();
            await persistCheckpoint(currentStage, `EMPLOYEE_USER_PROFILE_CREATED:${normEmpId}`);
          } catch (userErr) {
            throw new Error(
              `CRITICAL SECURITY ABORT: Atomic creation of user profile "${empUid}" failed: ${userErr.message}`
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. Final Verification Gate & Atomic Completion + Lock Release
    // -------------------------------------------------------------------------
    const verifiedCredentials = [];
    if (!dryRun) {
      currentStage = 'FINAL_VERIFICATION';
      currentStep = 'VERIFY_LINKED_ACCOUNTS';

      for (const acc of newlyCreatedAccounts) {
        const linkStatus = await isAccountFullyLinked(
          acc.uid,
          auth,
          db,
          acc.role,
          acc.loginId,
          acc.branchId,
          operationId
        );
        if (linkStatus !== 'LINKED') {
          throw new Error(
            `CRITICAL SECURITY ABORT: Newly provisioned account "${acc.loginId}" (${acc.uid}) failed final linkage verification (status=${linkStatus}).`
          );
        }
      }

      for (const cred of credentialSummary) {
        verifiedCredentials.push(cred);
      }

      await finalizeOperationAndReleaseOwnedLock(db, {
        operationId,
        nextStatus: 'COMPLETED',
        updateData: {
          stage: 'COMPLETED',
          step: 'COMPLETED',
          completedAt: new Date().toISOString(),
          createdUids: newlyCreatedAccounts.map((a) => a.uid),
          affectedUids: newlyCreatedAccounts.map((a) => a.uid),
          accountIntents: accountIntents.map((i) => ({ ...i })),
          accountStages: newlyCreatedAccounts.map((acc) => ({
            uid: acc.uid,
            loginId: acc.loginId,
            role: acc.role,
            branchId: acc.branchId,
            reachedStage: acc.reachedStage,
            verificationStatus: 'LINKED'
          }))
        }
      });
      lockAcquired = false;
    }

    console.log(`[FLMS Staging Bootstrap] Completed successfully in ${dryRun ? 'DRY-RUN' : 'EXECUTE'} mode.`);

    // Display temporary credentials only once after complete successful provisioning and LINKED verification
    if (!dryRun && verifiedCredentials.length > 0) {
      console.log('\n======================================================================');
      console.log('       STAGING TEMPORARY CREDENTIALS (DISPLAYED ONLY ONCE)');
      console.log('======================================================================');
      for (const cred of verifiedCredentials) {
        console.log(`Role:       ${cred.role}`);
        console.log(`Login ID:   ${cred.loginId}`);
        console.log(`Email:      ${cred.email}`);
        console.log(`Temp Pass:  ${cred.tempPassword}`);
        console.log('----------------------------------------------------------------------');
      }
      console.log('IMPORTANT: Store these credentials securely. They will not be shown again.');
      console.log('======================================================================\n');
    }

    return {
      dryRun,
      operationId,
      ownerUid,
      newlyCreatedCount: newlyCreatedAccounts.length,
      credentialCount: verifiedCredentials.length
    };
  } catch (err) {
    const safeErrorMsg = buildSanitizedErrorMessage(err, generatedTempPasswords);

    if (!dryRun && lockAcquired) {
      console.error(
        `[FLMS RECOVERY] Partial provisioning failure in stage "${currentStage}" (step "${currentStep}"): ${safeErrorMsg}`
      );

      const completedUids = [];
      const disabledUids = [];
      const disableFailedUids = [];
      const verificationFailedUids = [];
      const orphanedLoginReservations = [];
      const incompleteBootstrapRecords = [];
      const foreignConflictArtifacts = [];
      const accountStages = [];

      for (const acc of newlyCreatedAccounts) {
        const linkage = await inspectAccountLinkage(
          acc.uid,
          auth,
          db,
          acc.role,
          acc.loginId,
          acc.branchId,
          operationId
        );
        const linkStatus = linkage.status;

        if (Array.isArray(linkage.foreignConflicts) && linkage.foreignConflicts.length > 0) {
          foreignConflictArtifacts.push(...linkage.foreignConflicts);
        }

        accountStages.push({
          uid: acc.uid,
          loginId: acc.loginId,
          role: acc.role,
          branchId: acc.branchId,
          reachedStage: acc.reachedStage,
          verificationStatus: linkStatus
        });

        if (linkStatus === 'LINKED') {
          console.log(`[FLMS RECOVERY] Account ${acc.uid} (${acc.loginId}) is confirmed LINKED. Keeping ENABLED.`);
          completedUids.push(acc.uid);
        } else if (linkStatus === 'UNKNOWN') {
          console.warn(
            `[FLMS RECOVERY WARNING] Verification returned UNKNOWN for account ${acc.uid} (${acc.loginId}). Refusing to disable unverified account.`
          );
          verificationFailedUids.push(acc.uid);
        } else if (linkStatus === 'INCOMPLETE') {
          if (linkage.hasOrphanedLoginReservation) {
            orphanedLoginReservations.push({
              loginId: acc.loginId,
              uid: acc.uid,
              operationId,
              path: `login_ids/${acc.loginId}`
            });
          }
          if (linkage.hasIncompleteBootstrapRecord) {
            incompleteBootstrapRecords.push({
              uid: acc.uid,
              loginId: acc.loginId,
              operationId,
              path: `staging_bootstrap_records/${acc.uid}`
            });
          }

          console.log(
            `[FLMS RECOVERY] Account ${acc.uid} (${acc.loginId}) is conclusively INCOMPLETE. Disabling unlinked test account (never deleting)...`
          );
          let disabledSuccessfully = false;
          try {
            if (auth && typeof auth.updateUser === 'function') {
              await auth.updateUser(acc.uid, { disabled: true });
              disabledSuccessfully = true;
            } else {
              console.error(
                `[FLMS RECOVERY ERROR] auth.updateUser is unavailable to disable incomplete account ${acc.uid}`
              );
            }
          } catch (disableErr) {
            console.error(
              `[FLMS RECOVERY ERROR] Failed to disable unlinked account ${acc.uid}:`,
              buildSanitizedErrorMessage(disableErr, generatedTempPasswords)
            );
          }

          if (disabledSuccessfully) {
            disabledUids.push(acc.uid);
          } else {
            disableFailedUids.push(acc.uid);
          }
        }
      }

      // Display credentials ONLY for accounts conclusively verified as LINKED
      const recoveryCredentials = credentialSummary.filter((cred) =>
        completedUids.includes(cred.uid)
      );

      if (recoveryCredentials.length > 0) {
        console.log('\n======================================================================');
        console.log(' [RECOVERY] SENSITIVE TEMPORARY CREDENTIALS FOR COMPLETED ACCOUNTS');
        console.log(' (DISPLAYED ONLY ONCE - THESE ACCOUNTS ARE FULLY LINKED AND ACTIVE)');
        console.log('======================================================================');
        for (const cred of recoveryCredentials) {
          console.log(`Role:       ${cred.role}`);
          console.log(`Login ID:   ${cred.loginId}`);
          console.log(`Email:      ${cred.email}`);
          console.log(`Temp Pass:  ${cred.tempPassword}`);
          console.log('----------------------------------------------------------------------');
        }
        console.log('IMPORTANT: Store these credentials securely. They will not be shown again.');
        console.log('======================================================================\n');
      }

      // Reconcile any uncompleted intents so remaining owned artifacts or incomplete intents never silently become FAILED
      const hasIncompleteIntent = accountIntents.some(
        (i) => i.stage !== 'USER_PROFILE_CREATED' && i.stage !== 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT'
      );

      for (const intent of accountIntents) {
        if (intent.stage === 'USER_PROFILE_CREATED' || intent.uid) continue;
        const loginRead = db && typeof db.doc === 'function' ? await safeReadDoc(db, `login_ids/${intent.loginId}`) : null;
        if (loginRead && !loginRead.ok) {
          if (!verificationFailedUids.includes(`intent:${intent.loginId}`)) {
            verificationFailedUids.push(`intent:${intent.loginId}`);
          }
        } else if (loginRead?.ok && loginRead.snap?.exists) {
          const loginData = loginRead.snap.data() || {};
          if (loginData.operationId === operationId && loginData.stagingBootstrap === true) {
            orphanedLoginReservations.push({
              loginId: intent.loginId,
              uid: loginData.uid || null,
              operationId,
              path: `login_ids/${intent.loginId}`
            });
          } else {
            foreignConflictArtifacts.push({
              type: 'login_ids',
              path: `login_ids/${intent.loginId}`,
              uid: loginData.uid || null,
              operationId: loginData.operationId || null
            });
          }
        }
      }

      const hasUnresolvedAmbiguousAuth = ambiguousAuthCreations.some(
        (a) => a.outcome === 'EXISTS_AFTER_CREATE_FAILURE' || a.outcome === 'UNKNOWN_AMBIGUOUS'
      );

      const requiresRecovery =
        disabledUids.length > 0 ||
        disableFailedUids.length > 0 ||
        verificationFailedUids.length > 0 ||
        orphanedLoginReservations.length > 0 ||
        incompleteBootstrapRecords.length > 0 ||
        hasUnresolvedAmbiguousAuth ||
        hasIncompleteIntent;

      const finalStatus = requiresRecovery ? 'RECOVERY_REQUIRED' : 'FAILED';

      const actions = [];
      if (disabledUids.length > 0) actions.push('DISABLED_INCOMPLETE_ACCOUNTS');
      if (disableFailedUids.length > 0) actions.push('FAILED_TO_DISABLE_INCOMPLETE');
      if (verificationFailedUids.length > 0) actions.push('VERIFICATION_UNKNOWN_UNRESOLVED');
      if (orphanedLoginReservations.length > 0) actions.push('ORPHANED_LOGIN_RESERVATIONS_IDENTIFIED');
      if (incompleteBootstrapRecords.length > 0) actions.push('INCOMPLETE_BOOTSTRAP_RECORDS_IDENTIFIED');
      if (ambiguousAuthCreations.length > 0) actions.push('AMBIGUOUS_AUTH_CREATIONS_RECORDED');
      if (foreignConflictArtifacts.length > 0) actions.push('FOREIGN_CONFLICTS_PRESERVED');
      if (completedUids.length > 0) actions.push('COMPLETED_ACCOUNTS_PRESERVED');
      const recoveryAction = actions.length > 0 ? actions.join('; ') : 'NONE';

      const failureUpdatePayload = {
        status: finalStatus,
        failedStage: currentStage,
        failedStep: currentStep,
        failedAt: new Date().toISOString(),
        error: safeErrorMsg,
        accountIntents: accountIntents.map((i) => ({ ...i })),
        affectedUids: newlyCreatedAccounts.map((a) => a.uid),
        completedUids,
        disabledUids,
        disableFailedUids,
        verificationFailedUids,
        orphanedLoginReservations,
        incompleteBootstrapRecords,
        ambiguousAuthCreations,
        foreignConflictArtifacts,
        accountStages,
        recoveryAction,
        requiresManualRecovery: requiresRecovery
      };

      // Lock ALWAYS remains held if recovery persistence fails or if requiresRecovery is true
      if (requiresRecovery) {
        try {
          await updateOwnedBootstrapLockStatus(db, operationId, 'RECOVERY_REQUIRED');
        } catch (lockUpdateErr) {
          console.error(
            '[FLMS RECOVERY WARNING] Failed to update lock status to RECOVERY_REQUIRED (lock remains held):',
            buildSanitizedErrorMessage(lockUpdateErr, generatedTempPasswords)
          );
        }

        if (db && typeof db.doc === 'function') {
          try {
            await updateVerifiedOperationRecord(opRef, operationId, failureUpdatePayload);
          } catch (opErr) {
            console.error(
              '[FLMS RECOVERY CRITICAL] Failed to persist recovery operation status (lock remains held):',
              buildSanitizedErrorMessage(opErr, generatedTempPasswords)
            );
            console.error('[FLMS ORIGINAL PROVISIONING ERROR]:', safeErrorMsg);
          }
        }
      } else {
        // Atomically persist clean FAILED status AND release owned lock in the same transaction;
        // if persistence fails, the transaction rolls back and the lock remains held.
        try {
          await finalizeOperationAndReleaseOwnedLock(db, {
            operationId,
            nextStatus: 'FAILED',
            updateData: failureUpdatePayload
          });
          lockAcquired = false;
        } catch (opErr) {
          console.error(
            '[FLMS RECOVERY CRITICAL] Failed to atomically persist FAILED status and release lock (lock remains held):',
            buildSanitizedErrorMessage(opErr, generatedTempPasswords)
          );
          console.error('[FLMS ORIGINAL PROVISIONING ERROR]:', safeErrorMsg);
        }
      }

      if (requiresRecovery) {
        printManualRecoveryGuidance({
          operationId,
          failedStage: currentStage,
          failedStep: currentStep,
          disabledUids,
          disableFailedUids,
          verificationFailedUids,
          orphanedLoginReservations,
          incompleteBootstrapRecords,
          ambiguousAuthCreations,
          foreignConflictArtifacts
        });
      }
    }

    console.error(`[FLMS FATAL] Staging bootstrap aborted: ${safeErrorMsg}`);
    throwSanitizedError(err, generatedTempPasswords);
  }
}

// Execute if run directly
if (process.argv[1] && process.argv[1].endsWith('bootstrap-staging.js')) {
  bootstrapStaging(process.argv.slice(2)).catch((err) => {
    console.error('[FLMS FATAL] Staging bootstrap process failed:', sanitizeSecretOutput(err?.message));
    process.exit(1);
  });
}
