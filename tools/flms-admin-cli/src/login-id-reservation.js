import { getFirestoreClient, FieldValue } from './firebase.js';

export function normalizeLoginId(input) {
  return String(input || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

export function syntheticEmailForLoginId(loginId) {
  return `${normalizeLoginId(loginId)}@auth.flms.internal`;
}

export function assertLoginReservationAvailable(docData, normId, operationId) {
  if (!docData) return;

  if (docData.state === 'ACTIVE') {
    throw new Error(`Login ID "${normId}" is already ACTIVE and assigned to employee.`);
  }
  if (docData.state === 'RECOVERY_REQUIRED' && docData.operationId !== operationId) {
    throw new Error(
      `Login ID "${normId}" is in RECOVERY_REQUIRED state from operation ${docData.operationId || 'unknown'}. Resolve recovery before provisioning.`
    );
  }
  if (docData.state === 'PROVISIONING' && docData.operationId !== operationId) {
    throw new Error(
      `Login ID "${normId}" is currently locked by another active provisioning operation (${docData.operationId}).`
    );
  }
  // Legacy /login_ids docs created before CLI state tracking have a uid without a state field
  if (!docData.state && docData.uid) {
    throw new Error(
      `Login ID "${normId}" is already assigned to existing employee UID (${docData.uid}).`
    );
  }
}

export async function reserveLoginId({ loginId, operationId, operatorEmail }) {
  const normId = normalizeLoginId(loginId);
  if (normId.length < 3 || normId.length > 48) {
    throw new Error('Login ID must be 3–48 characters (letters, numbers, ., _, -).');
  }

  const db = getFirestoreClient();
  const loginDocRef = db.collection('login_ids').doc(normId);

  try {
    await db.runTransaction(async (transaction) => {
      const docSnap = await transaction.get(loginDocRef);
      if (docSnap.exists) {
        assertLoginReservationAvailable(docSnap.data(), normId, operationId);
      }

      transaction.set(
        loginDocRef,
        {
          loginId: normId,
          operationId,
          state: 'PROVISIONING',
          createdByOperator: operatorEmail,
          createdAt: docSnap.exists && docSnap.data()?.createdAt ? docSnap.data().createdAt : FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    });

    return normId;
  } catch (err) {
    throw new Error(`Login ID reservation failed: ${err.message}`);
  }
}

export async function finalizeLoginReservation({ loginId, uid, operationId }) {
  const normId = normalizeLoginId(loginId);
  const db = getFirestoreClient();
  const loginDocRef = db.collection('login_ids').doc(normId);

  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(loginDocRef);
    const data = snap.exists ? snap.data() : null;
    if (data && data.operationId && data.operationId !== operationId && data.state === 'ACTIVE') {
      throw new Error(
        `Cannot finalize reservation for "${normId}": owned by operation ${data.operationId}.`
      );
    }
    transaction.set(
      loginDocRef,
      {
        loginId: normId,
        uid,
        operationId,
        state: 'ACTIVE',
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  });
}

export async function markReservationFailed({ loginId, operationId, reason }) {
  const normId = normalizeLoginId(loginId);
  const db = getFirestoreClient();
  const loginDocRef = db.collection('login_ids').doc(normId);

  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(loginDocRef);
    if (!snap.exists) {
      return;
    }
    const data = snap.data() || {};
    // Never overwrite another operation's ACTIVE, RECOVERY_REQUIRED, or PROVISIONING lock
    if (data.operationId !== operationId || data.state === 'ACTIVE' || data.state === 'RECOVERY_REQUIRED') {
      return;
    }
    transaction.set(
      loginDocRef,
      {
        loginId: normId,
        operationId,
        state: 'FAILED',
        failureReason: String(reason || 'Provisioning failed'),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  });
}
