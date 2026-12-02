import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'os';
import path from 'path';

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
process.env.FLMS_PROJECT_ID = 'demo-flms-local-test';
process.env.FLMS_DATABASE_ID = 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';

import {
  getFirestoreClient,
  resetClientsForTesting
} from '../src/firebase.js';
import { executeMediaCleanup } from '../src/cleanup.js';
import { createInMemoryStorageClient } from '../src/storage-s3.js';
import { DAY_MS } from '../src/retention-policy.js';
import { computeLeadMediaTransitionUpdates } from '../../../shared/flms-media-retention.js';

const PROJECT_ID = process.env.FLMS_PROJECT_ID;
const DATABASE_ID = process.env.FLMS_DATABASE_ID;
const [emuHost, emuPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const ADMIN_UID = 'owner_cleanup_1';
const ADMIN_EMAIL = 'owner@flms.test';

let tempAuditDir;

async function clearNamedDb() {
  const url = `http://${emuHost}:${emuPort}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;
  const res = await fetch(url, { method: 'DELETE' });
  assert.equal(res.ok, true, `Failed clearing emulator named database: ${res.status}`);
}

async function seedAuthorizedOwner(db) {
  await db.collection('admins').doc(ADMIN_UID).set({
    uid: ADMIN_UID,
    email: ADMIN_EMAIL,
    role: 'OWNER',
    isOwner: true,
    status: 'active',
    archived: false,
    createdAt: new Date()
  });
  await db.collection('users').doc(ADMIN_UID).set({
    userId: ADMIN_UID,
    name: 'Priya Nair',
    email: ADMIN_EMAIL,
    role: 'ADMIN',
    status: 'ACTIVE',
    archived: false
  });
}

async function seedRetentionPolicy(db, overrides = {}) {
  await db.collection('system_settings').doc('media_retention').set({
    enabled: true,
    retentionDays: 30,
    eligibleCategories: ['LIVE_PROFILE_PHOTO', 'LIVE_BUSINESS_PHOTO'],
    excludeKyc: true,
    kycRetentionApproved: false,
    legalHoldOverrideAllowed: false,
    ...overrides
  });
}

async function seedLeadWithDocs(db, {
  leadId,
  status = 'REJECTED',
  mediaRetentionStatus = 'PENDING_DELETION',
  rejectedDaysAgo = 35,
  operationId = `RET-TEST-${leadId}`,
  legalHold = false,
  appealActive = false,
  docs = []
}) {
  const now = Date.now();
  const rejectedAt = new Date(now - rejectedDaysAgo * DAY_MS);
  const mediaDeleteAfter = new Date(rejectedAt.getTime() + 30 * DAY_MS);
  const payload = {
    leadNumber: `FLMS-${leadId.toUpperCase()}`,
    ownerId: 'rm_user_1',
    ownerName: 'Aarav Sharma',
    branchId: 'br_mumbai_west',
    branchName: 'Mumbai West',
    customerName: `Customer ${leadId}`,
    mobile: '9876543210',
    status,
    legalHold,
    appealActive,
    createdAt: new Date(now - 60 * DAY_MS),
    updatedAt: rejectedAt
  };
  if (status === 'REJECTED' || mediaRetentionStatus) {
    payload.rejectedAt = rejectedAt;
    payload.mediaRetentionStatus = mediaRetentionStatus;
    payload.mediaDeleteAfter = mediaDeleteAfter;
    payload.rejectedBy = ADMIN_UID;
    payload.rejectionReason = 'Automated test rejection';
    payload.operationId = operationId;
  }
  await db.collection('leads').doc(leadId).set(payload);

  for (const d of docs) {
    await db.collection('leads').doc(leadId).collection('documents').doc(d.docId).set({
      ownerId: 'rm_user_1',
      docType: d.docType,
      fileName: `${d.docType}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 2048,
      localPath: `/tmp/${d.docType}.jpg`,
      storagePath: d.storagePath || `leads/${leadId}/documents/${d.docType}.jpg`,
      checksumSha256: '1234567890abcdef',
      consentVerified: true,
      captureSource: d.docType.startsWith('LIVE_') ? 'CAMERA_ONLY' : 'DOCUMENT_PICKER',
      mediaStatus: d.mediaStatus || 'ACTIVE',
      legalHold: Boolean(d.legalHold),
      createdAt: rejectedAt
    });
  }
}

before(async () => {
  tempAuditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flms-media-cleanup-test-'));
  process.env.FLMS_CLEANUP_AUDIT_DIR = tempAuditDir;
});

after(async () => {
  await resetClientsForTesting();
  if (tempAuditDir && fs.existsSync(tempAuditDir)) {
    fs.rmSync(tempAuditDir, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  process.env.FLMS_OPERATOR_EMAIL = ADMIN_EMAIL;
  await clearNamedDb();
  const db = getFirestoreClient();
  await seedAuthorizedOwner(db);
  await seedRetentionPolicy(db);
});

test('1. Rejected lead before 30 days retains photos', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_10d/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_10d',
    rejectedDaysAgo: 10,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(key), true);
  const docSnap = await db.collection('leads').doc('lead_10d').collection('documents').doc('doc_photo').get();
  assert.equal(docSnap.data().mediaStatus, 'ACTIVE');
});

test('2. Rejected lead after 30 days deletes only eligible photos', async () => {
  const db = getFirestoreClient();
  const photoKey = 'leads/lead_35d/documents/LIVE_PROFILE_PHOTO.jpg';
  const bizKey = 'leads/lead_35d/documents/LIVE_BUSINESS_PHOTO.jpg';
  const empKey = 'users/emp_1/avatar.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_35d',
    rejectedDaysAgo: 35,
    docs: [
      { docId: 'doc_p', docType: 'LIVE_PROFILE_PHOTO', storagePath: photoKey },
      { docId: 'doc_b', docType: 'LIVE_BUSINESS_PHOTO', storagePath: bizKey }
    ]
  });
  const storage = createInMemoryStorageClient([photoKey, bizKey, empKey]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 2);
  assert.equal(await storage.objectExists(photoKey), false);
  assert.equal(await storage.objectExists(bizKey), false);
  assert.equal(await storage.objectExists(empKey), true);

  const docSnap = await db.collection('leads').doc('lead_35d').collection('documents').doc('doc_p').get();
  assert.equal(docSnap.data().mediaStatus, 'DELETED');
  assert.equal(docSnap.data().deletionOperationId, 'RET-TEST-lead_35d');
});

test('3. Reopened lead before cleanup cancels deletion and preserves media', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_reopen/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_reopen',
    rejectedDaysAgo: 35,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });

  // Simulate lead reopening via shared transition helper
  const existing = (await db.collection('leads').doc('lead_reopen').get()).data();
  const reopen = computeLeadMediaTransitionUpdates({
    previousLead: existing,
    nextStatus: 'PENDING',
    reason: 'Lead reopened for fresh verification',
    actorUid: ADMIN_UID,
    actorName: 'Priya Nair'
  });
  await db.collection('leads').doc('lead_reopen').update({
    status: 'PENDING',
    ...reopen.fields
  });

  const leadSnap = await db.collection('leads').doc('lead_reopen').get();
  assert.equal(leadSnap.data().mediaRetentionStatus, 'CANCELLED');
  assert.equal(leadSnap.data().operationId, null);

  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(key), true);
});

test('4. Approved lead photos never deleted even if stale retention fields exist', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_app/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_app',
    status: 'APPROVED',
    mediaRetentionStatus: 'PENDING_DELETION',
    rejectedDaysAgo: 45,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(key), true);
});

test('5. Pending lead photos never deleted', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_pend/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_pend',
    status: 'PENDING',
    mediaRetentionStatus: 'PENDING_DELETION',
    rejectedDaysAgo: 45,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(key), true);
});

test('6. KYC documents never deleted under default policy', async () => {
  const db = getFirestoreClient();
  const liveKey = 'leads/lead_kyc/documents/LIVE_PROFILE_PHOTO.jpg';
  const panKey = 'leads/lead_kyc/documents/PAN_CARD.jpg';
  const aadhaarFrontKey = 'leads/lead_kyc/documents/AADHAAR_FRONT.jpg';
  const aadhaarBackKey = 'leads/lead_kyc/documents/AADHAAR_BACK.jpg';
  const addrKey = 'leads/lead_kyc/documents/ADDRESS_PROOF.pdf';

  await seedLeadWithDocs(db, {
    leadId: 'lead_kyc',
    rejectedDaysAgo: 40,
    docs: [
      { docId: 'doc_live', docType: 'LIVE_PROFILE_PHOTO', storagePath: liveKey },
      { docId: 'doc_pan', docType: 'PAN_CARD', storagePath: panKey },
      { docId: 'doc_af', docType: 'AADHAAR_FRONT', storagePath: aadhaarFrontKey },
      { docId: 'doc_ab', docType: 'AADHAAR_BACK', storagePath: aadhaarBackKey },
      { docId: 'doc_addr', docType: 'ADDRESS_PROOF', storagePath: addrKey }
    ]
  });

  const storage = createInMemoryStorageClient([liveKey, panKey, aadhaarFrontKey, aadhaarBackKey, addrKey]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 1);
  assert.equal(await storage.objectExists(liveKey), false);
  assert.equal(await storage.objectExists(panKey), true);
  assert.equal(await storage.objectExists(aadhaarFrontKey), true);
  assert.equal(await storage.objectExists(aadhaarBackKey), true);
  assert.equal(await storage.objectExists(addrKey), true);

  const panSnap = await db.collection('leads').doc('lead_kyc').collection('documents').doc('doc_pan').get();
  assert.equal(panSnap.data().mediaStatus, 'ACTIVE');
});

test('7. Lead under legal hold blocks deletion', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_hold/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_hold',
    rejectedDaysAgo: 60,
    legalHold: true,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(key), true);
  const docSnap = await db.collection('leads').doc('lead_hold').collection('documents').doc('doc_photo').get();
  assert.equal(docSnap.data().mediaStatus, 'ACTIVE');
});

test('8. Object deletion failure does not mark metadata deleted and leaves retryable state', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_fail/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_fail',
    rejectedDaysAgo: 45,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const failingStorage = createInMemoryStorageClient([key], { failDeleteKeys: [key] });
  const res1 = await executeMediaCleanup({ dryRun: false, storageClient: failingStorage });

  assert.equal(res1.deletedObjects, 0);
  assert.equal(res1.failedCount, 1);
  assert.equal(res1.status, 'FAILED');
  assert.equal(await failingStorage.objectExists(key), true);

  const docSnap = await db.collection('leads').doc('lead_fail').collection('documents').doc('doc_photo').get();
  assert.equal(docSnap.data().mediaStatus, 'ACTIVE');
  assert.ok(docSnap.data().deletionError.includes('SIMULATED_STORAGE_DELETE_FAILURE'));

  // Lead still stays PENDING_DELETION so retry works once storage recovers
  const leadSnap = await db.collection('leads').doc('lead_fail').get();
  assert.equal(leadSnap.data().mediaRetentionStatus, 'PENDING_DELETION');

  // Safe retry succeeds
  const recoveredStorage = createInMemoryStorageClient([key]);
  const res2 = await executeMediaCleanup({ dryRun: false, storageClient: recoveredStorage });
  assert.equal(res2.deletedObjects, 1);
  assert.equal(res2.failedCount, 0);
  const docAfterRetry = await db.collection('leads').doc('lead_fail').collection('documents').doc('doc_photo').get();
  assert.equal(docAfterRetry.data().mediaStatus, 'DELETED');
});

test('9. Repeat cleanup does not duplicate destructive operations', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_idem/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_idem',
    rejectedDaysAgo: 40,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const firstRun = await executeMediaCleanup({ dryRun: false, storageClient: storage });
  assert.equal(firstRun.deletedObjects, 1);
  assert.equal(storage.deleteCalls.length, 1);

  const secondRun = await executeMediaCleanup({ dryRun: false, storageClient: storage });
  assert.equal(secondRun.deletedObjects, 0);
  assert.equal(storage.deleteCalls.length, 1);
});

test('10. Unauthorized cleanup operator and service accounts are rejected', async () => {
  process.env.FLMS_OPERATOR_EMAIL = 'unauthorized.rm@flms.test';
  await assert.rejects(
    () => executeMediaCleanup({ dryRun: true, storageClient: createInMemoryStorageClient([]) }),
    /Access Denied/
  );

  process.env.FLMS_OPERATOR_EMAIL = 'cleanup-bot@gen-lang-client-0724026716.iam.gserviceaccount.com';
  await assert.rejects(
    () => executeMediaCleanup({ dryRun: true, storageClient: createInMemoryStorageClient([]) }),
    /Service account/
  );
});

test('11. Dry-run performs 0 deletions and leaves metadata untouched', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_dry/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_dry',
    rejectedDaysAgo: 50,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: true, storageClient: storage });

  assert.equal(res.dryRun, true);
  assert.equal(res.plannedDeletions.length, 1);
  assert.equal(res.deletedObjects, 0);
  assert.equal(storage.deleteCalls.length, 0);
  assert.equal(await storage.objectExists(key), true);

  const docSnap = await db.collection('leads').doc('lead_dry').collection('documents').doc('doc_photo').get();
  assert.equal(docSnap.data().mediaStatus, 'ACTIVE');
});

test('12. Lead document and audit history are preserved after media cleanup', async () => {
  const db = getFirestoreClient();
  const key = 'leads/lead_audit/documents/LIVE_PROFILE_PHOTO.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_audit',
    rejectedDaysAgo: 40,
    docs: [{ docId: 'doc_photo', docType: 'LIVE_PROFILE_PHOTO', storagePath: key }]
  });
  await db.collection('leads').doc('lead_audit').collection('history').add({
    ownerId: 'rm_user_1',
    type: 'STATUS_CHANGE',
    status: 'REJECTED',
    remark: 'Rejected for missing income proof',
    actorName: 'Priya Nair',
    createdAt: new Date()
  });

  const storage = createInMemoryStorageClient([key]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });
  assert.equal(res.deletedObjects, 1);

  const leadSnap = await db.collection('leads').doc('lead_audit').get();
  assert.equal(leadSnap.exists, true);
  assert.equal(leadSnap.data().status, 'REJECTED');
  assert.equal(leadSnap.data().mediaRetentionStatus, 'MEDIA_CLEANED');

  const histSnap = await db.collection('leads').doc('lead_audit').collection('history').get();
  assert.ok(histSnap.size >= 2);
  assert.ok(histSnap.docs.some((d) => d.data().type === 'MEDIA_CLEANUP_DELETED'));

  const runSnap = await db.collection('media_cleanup_runs').doc(res.runId).get();
  assert.equal(runSnap.exists, true);
  assert.equal(runSnap.data().deletedObjects, 1);

  const adminAuditSnap = await db.collection('admin_audit_logs').where('runId', '==', res.runId).get();
  assert.ok(adminAuditSnap.size >= 1);
});

test('extra guard: employee avatar path inside document metadata is strictly blocked from deletion', async () => {
  const db = getFirestoreClient();
  const empKey = 'users/rm_user_1/profile.jpg';
  await seedLeadWithDocs(db, {
    leadId: 'lead_emp_guard',
    rejectedDaysAgo: 40,
    docs: [{ docId: 'doc_bad', docType: 'LIVE_PROFILE_PHOTO', storagePath: empKey }]
  });
  const storage = createInMemoryStorageClient([empKey]);
  const res = await executeMediaCleanup({ dryRun: false, storageClient: storage });

  assert.equal(res.deletedObjects, 0);
  assert.equal(await storage.objectExists(empKey), true);
  assert.ok(res.skippedReasons.some((s) => s.reason.startsWith('OBJECT_KEY_OWNERSHIP_REJECTED')));
});
