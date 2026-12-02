import test, { after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import {
  DEFAULT_DATABASE_ID,
  getFirebaseAdminAuth,
  getFirestoreClient,
  resetClientsForTesting
} from '../src/firebase.js';
import { executeProvisioning } from '../src/provision.js';
import { getProvisioningStatus, recoverProvisioningOperation } from '../src/recovery.js';
import { reserveLoginId } from '../src/login-id-reservation.js';
import { runReadOnlyDoctor } from '../src/doctor.js';

// Strict Emulator Isolation: NEVER point tests at production project ID or service account credentials.
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
process.env.FLMS_PROJECT_ID = 'demo-flms-local-test';
process.env.FLMS_DATABASE_ID = DEFAULT_DATABASE_ID;

assert.ok(
  process.env.FIRESTORE_EMULATOR_HOST,
  'FIRESTORE_EMULATOR_HOST must be set (run via firebase emulators:exec)'
);
assert.ok(
  process.env.FIREBASE_AUTH_EMULATOR_HOST,
  'FIREBASE_AUTH_EMULATOR_HOST must be set (run via firebase emulators:exec)'
);

const TEMP_AUDIT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'flms-cli-audit-test-'));
process.env.FLMS_AUDIT_DIR = TEMP_AUDIT_DIR;

const SUPER_ADMIN_EMAIL = 'admin_super@flms.internal';
const REGULAR_ADMIN_EMAIL = 'admin_regular@flms.internal';
const INACTIVE_ADMIN_EMAIL = 'admin_inactive@flms.internal';
const ARCHIVED_ADMIN_EMAIL = 'admin_archived@flms.internal';
const UNAUTHORIZED_EMAIL = 'intruder@flms.internal';
const SERVICE_ACCOUNT_EMAIL = 'fake-runner@gen-lang-client-0724026716.iam.gserviceaccount.com';
const ACTIVE_BRANCH_ID = 'br_mumbai_test';
const INACTIVE_BRANCH_ID = 'br_closed_test';

async function setupMasterData() {
  const db = getFirestoreClient();

  await db.collection('admins').doc('admin_super_uid').set({
    email: SUPER_ADMIN_EMAIL,
    role: 'SUPER_ADMIN',
    status: 'active',
    archived: false
  });
  await db.collection('admins').doc('admin_regular_uid').set({
    contactEmail: REGULAR_ADMIN_EMAIL,
    role: 'ADMIN',
    status: 'active',
    archived: false
  });
  await db.collection('admins').doc('admin_inactive_uid').set({
    email: INACTIVE_ADMIN_EMAIL,
    role: 'ADMIN',
    status: 'inactive'
  });
  await db.collection('admins').doc('admin_archived_uid').set({
    provisioningOperatorEmail: ARCHIVED_ADMIN_EMAIL,
    role: 'ADMIN',
    status: 'active',
    archived: true
  });

  await db.collection('branches').doc(ACTIVE_BRANCH_ID).set({
    name: 'Mumbai Central Branch',
    code: 'MUM01',
    city: 'Mumbai',
    state: 'Maharashtra',
    active: true,
    archived: false
  });
  await db.collection('branches').doc(INACTIVE_BRANCH_ID).set({
    name: 'Closed Down Branch',
    code: 'CLD01',
    city: 'Pune',
    state: 'Maharashtra',
    active: false,
    archived: false
  });
}

after(async () => {
  await resetClientsForTesting();
  fs.rmSync(TEMP_AUDIT_DIR, { recursive: true, force: true });
});

test('Setup emulator master data', async () => {
  await setupMasterData();
  const db = getFirestoreClient();
  const branchDoc = await db.collection('branches').doc(ACTIVE_BRANCH_ID).get();
  assert.strictEqual(branchDoc.exists, true);
});

test('1. Successful employee provisioning creates Auth user, full Firestore profile, and ACTIVE reservation', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.emp01';

  const res = await executeProvisioning({
    loginId,
    name: 'Aarav Sharma',
    mobile: '9876543210',
    role: 'RM',
    designation: 'Relationship Manager',
    branchId: ACTIVE_BRANCH_ID,
    branchName: 'Mumbai Central Branch'
  });

  assert.strictEqual(res.success, true);
  assert.strictEqual(res.loginId, loginId);
  assert.ok(res.uid);
  assert.ok(res.tempPassword);
  assert.strictEqual(res.auditRecorded, true);

  const auth = getFirebaseAdminAuth();
  const authUser = await auth.getUser(res.uid);
  assert.strictEqual(authUser.email, `${loginId}@auth.flms.internal`);
  assert.strictEqual(authUser.disabled, false);

  const db = getFirestoreClient();
  const userDoc = await db.collection('users').doc(res.uid).get();
  assert.strictEqual(userDoc.exists, true);
  const userData = userDoc.data();
  assert.strictEqual(userData.userId, res.uid);
  assert.strictEqual(userData.loginId, loginId);
  assert.strictEqual(userData.role, 'RM');
  assert.strictEqual(userData.branchId, ACTIVE_BRANCH_ID);
  assert.strictEqual(userData.status, 'ACTIVE');
  assert.strictEqual(userData.archived, false);
  assert.strictEqual(userData.authLinkedPassword, true);
  assert.strictEqual(userData.mustChangePassword, true);
  assert.strictEqual(userData.tempPasswordUsed, false);
  assert.strictEqual(userData.darkThemeEnabled, false);
  assert.ok(userData.tempPasswordExpiresAt);

  const loginDoc = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(loginDoc.exists, true);
  assert.strictEqual(loginDoc.data().state, 'ACTIVE');
  assert.strictEqual(loginDoc.data().uid, res.uid);
});

test('2. Duplicate Login ID rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.emp01';

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId,
        name: 'Another User',
        mobile: '9876543211',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /already ACTIVE and assigned/
  );
});

test('3. Legacy /login_ids document without state field is rejected', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.legacy01';
  const db = getFirestoreClient();

  await db.collection('login_ids').doc(loginId).set({
    loginId,
    uid: 'legacy_uid_123',
    updatedAt: new Date()
  });

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId,
        name: 'Legacy Conflict',
        mobile: '9876543299',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /already assigned to existing employee UID/
  );
});

test('4. Existing Auth email rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.squatter';
  const syntheticEmail = `${loginId}@auth.flms.internal`;

  const auth = getFirebaseAdminAuth();
  await auth.createUser({
    email: syntheticEmail,
    password: 'TempPassword123!'
  });

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId,
        name: 'Legitimate Employee',
        mobile: '9876543212',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /already exists/
  );
});

test('5. Unauthorized operator rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = UNAUTHORIZED_EMAIL;

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp02',
        name: 'Vikram Mehta',
        mobile: '9876543213',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /not an active authorized Admin/
  );
});

test('6. Inactive and archived Admin rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = INACTIVE_ADMIN_EMAIL;
  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp03',
        name: 'Suresh Raina',
        mobile: '9876543214',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /inactive or suspended/
  );

  process.env.FLMS_OPERATOR_EMAIL = ARCHIVED_ADMIN_EMAIL;
  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp03b',
        name: 'Archived Operator Target',
        mobile: '9876543214',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /inactive or suspended/
  );
});

test('7. Service account operator impersonation is rejected', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SERVICE_ACCOUNT_EMAIL;

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.svcacct',
        name: 'Service Blocked',
        mobile: '9876543214',
        role: 'RM',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /Service account.*prohibited/
  );
});

test('8. Invalid role and non-OWNER Admin creation rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp04',
        name: 'Karan Johar',
        mobile: '9876543215',
        role: 'INVALID_ROLE',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /Invalid role "INVALID_ROLE"/
  );

  process.env.FLMS_OPERATOR_EMAIL = REGULAR_ADMIN_EMAIL;
  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.escalate',
        name: 'Escalation Attempt',
        mobile: '9876543215',
        role: 'ADMIN',
        branchId: ACTIVE_BRANCH_ID
      });
    },
    /Only SUPER_ADMIN or OWNER can provision administrative accounts/
  );
});

test('9. Invalid or inactive branch rejection', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp05',
        name: 'Neha Dhupia',
        mobile: '9876543216',
        role: 'RM',
        branchId: 'br_non_existent'
      });
    },
    /does not exist in master data/
  );

  await assert.rejects(
    async () => {
      await executeProvisioning({
        loginId: 'test.emp06',
        name: 'Rohit Roy',
        mobile: '9876543217',
        role: 'RM',
        branchId: INACTIVE_BRANCH_ID
      });
    },
    /disabled or archived/
  );
});

test('10. Login ID reservation conflict for PROVISIONING and RECOVERY_REQUIRED', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.locked01';

  await reserveLoginId({
    loginId,
    operationId: 'OP_OTHER_CONCURRENT',
    operatorEmail: SUPER_ADMIN_EMAIL
  });

  await assert.rejects(
    async () => {
      await reserveLoginId({
        loginId,
        operationId: 'OP_SECOND_ATTEMPT',
        operatorEmail: SUPER_ADMIN_EMAIL
      });
    },
    /currently locked by another active provisioning operation/
  );
});

test('11. Concurrent provisioning attempts for same Login ID preserve winning ACTIVE lock', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.concurrent';

  const p1 = executeProvisioning({
    loginId,
    name: 'Concurrent User 1',
    mobile: '9876543220',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID
  });

  const p2 = executeProvisioning({
    loginId,
    name: 'Concurrent User 2',
    mobile: '9876543221',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID
  });

  const results = await Promise.allSettled([p1, p2]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1);
  assert.strictEqual(rejected.length, 1);

  // Critical regression check: the losing concurrent attempt must NOT overwrite ACTIVE with FAILED!
  const db = getFirestoreClient();
  const lockSnap = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(lockSnap.data().state, 'ACTIVE');
  assert.strictEqual(lockSnap.data().uid, fulfilled[0].value.uid);
});

test('12. Auth creation followed by Firestore profile failure disables Auth user and marks RECOVERY_REQUIRED', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  process.env.TEST_SIMULATE_PROFILE_FAILURE = 'true';
  const loginId = 'test.profilefail';
  const db = getFirestoreClient();
  const auth = getFirebaseAdminAuth();

  try {
    await assert.rejects(
      async () => {
        await executeProvisioning({
          loginId,
          name: 'Failure Test',
          mobile: '9876543222',
          role: 'RM',
          branchId: ACTIVE_BRANCH_ID
        });
      },
      /SIMULATED_FIRESTORE_WRITE_FAILURE/
    );
  } finally {
    delete process.env.TEST_SIMULATE_PROFILE_FAILURE;
  }

  const loginSnap = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(loginSnap.exists, true);
  assert.strictEqual(loginSnap.data().state, 'RECOVERY_REQUIRED');
  assert.ok(loginSnap.data().uid);

  const disabledAuthUser = await auth.getUser(loginSnap.data().uid);
  assert.strictEqual(disabledAuthUser.disabled, true);
});

test('13. Firestore profile creation followed by reservation finalization failure', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  process.env.TEST_SIMULATE_FINALIZATION_FAILURE = 'true';
  const loginId = 'test.finalfail';
  const db = getFirestoreClient();
  const auth = getFirebaseAdminAuth();

  try {
    await assert.rejects(
      async () => {
        await executeProvisioning({
          loginId,
          name: 'Finalize Failure Test',
          mobile: '9876543223',
          role: 'RM',
          branchId: ACTIVE_BRANCH_ID
        });
      },
      /SIMULATED_FINALIZATION_FAILURE/
    );
  } finally {
    delete process.env.TEST_SIMULATE_FINALIZATION_FAILURE;
  }

  const loginSnap = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(loginSnap.data().state, 'RECOVERY_REQUIRED');
  const authUser = await auth.getUser(loginSnap.data().uid);
  assert.strictEqual(authUser.disabled, true);
});

test('14. Audit write failure does not break successful provisioning', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  process.env.TEST_SIMULATE_AUDIT_FAILURE = 'true';
  const loginId = 'test.auditfail';

  let res;
  try {
    res = await executeProvisioning({
      loginId,
      name: 'Audit Warning User',
      mobile: '9876543224',
      role: 'RM',
      branchId: ACTIVE_BRANCH_ID
    });
  } finally {
    delete process.env.TEST_SIMULATE_AUDIT_FAILURE;
  }

  assert.strictEqual(res.success, true);
  assert.strictEqual(res.auditRecorded, false);
});

test('15. Safe retry using an existing operation ID completes cleanly', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.retryop';
  const sharedOpId = 'OP_PERSISTENT_RETRY_123';

  await reserveLoginId({
    loginId,
    operationId: sharedOpId,
    operatorEmail: SUPER_ADMIN_EMAIL
  });

  const retryResult = await executeProvisioning({
    loginId,
    name: 'Retry User',
    mobile: '9876543228',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID,
    operationId: sharedOpId
  });

  assert.strictEqual(retryResult.success, true);
  assert.strictEqual(retryResult.operationId, sharedOpId);
});

test('16. Orphan Auth account detection and explicit disable workflow', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.orphan';
  const syntheticEmail = `${loginId}@auth.flms.internal`;

  const auth = getFirebaseAdminAuth();
  const orphanUser = await auth.createUser({
    email: syntheticEmail,
    password: 'OrphanPass123!'
  });

  const statusBefore = await getProvisioningStatus({ loginId });
  assert.strictEqual(statusBefore.statusSummary, 'ORPHAN_AUTH_ACCOUNT');
  assert.strictEqual(statusBefore.authUid, orphanUser.uid);
  assert.strictEqual(statusBefore.hasProfile, false);

  // Without confirmDisable: true, must refuse to mutate
  await assert.rejects(
    async () => {
      await recoverProvisioningOperation({
        loginId,
        operationId: 'RECOVER_ORPHAN_UNCONFIRMED',
        disableOrphan: true,
        confirmDisable: false
      });
    },
    /Explicit confirmation/
  );

  // With explicit confirmation, disables Auth user (never deletes) & updates reservation
  const recoveryResult = await recoverProvisioningOperation({
    loginId,
    operationId: 'RECOVER_ORPHAN_DISABLE',
    disableOrphan: true,
    confirmDisable: true
  });

  assert.strictEqual(recoveryResult.disabledOrphanApplied, true);
  assert.strictEqual(recoveryResult.authDisabled, true);
  assert.strictEqual(recoveryResult.reservationState, 'DISABLED_ORPHAN');

  const updatedUser = await auth.getUser(orphanUser.uid);
  assert.strictEqual(updatedUser.disabled, true);
});

test('17. No accidental deletion or disabling of an active profiled account during recovery', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.activeprotect';

  const res = await executeProvisioning({
    loginId,
    name: 'Protected Active User',
    mobile: '9876543225',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID
  });

  const recoveryStatus = await recoverProvisioningOperation({
    loginId,
    operationId: 'CHECK_ACTIVE_USER'
  });

  assert.strictEqual(recoveryStatus.hasProfile, true);
  assert.strictEqual(recoveryStatus.reservationState, 'ACTIVE');
  assert.strictEqual(recoveryStatus.statusSummary, 'HEALTHY_ACTIVE');

  // Even with disableOrphan + confirmDisable, active profiled accounts MUST be protected
  await assert.rejects(
    async () => {
      await recoverProvisioningOperation({
        loginId,
        operationId: 'ATTEMPT_DISABLE_ACTIVE',
        disableOrphan: true,
        confirmDisable: true
      });
    },
    /Refusing to disable Auth account/
  );

  const auth = getFirebaseAdminAuth();
  const user = await auth.getUser(res.uid);
  assert.strictEqual(user.uid, res.uid);
  assert.strictEqual(user.disabled, false);
});

test('18. Temporary password non-persistence and SHA-256 hash-chained local audit journal', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.nopassword';

  const res = await executeProvisioning({
    loginId,
    name: 'Secret Proof User',
    mobile: '9876543226',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID
  });

  const tempPassword = res.tempPassword;
  assert.ok(tempPassword);

  const db = getFirestoreClient();
  const userDoc = await db.collection('users').doc(res.uid).get();
  assert.strictEqual(JSON.stringify(userDoc.data()).includes(tempPassword), false);

  const loginDoc = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(JSON.stringify(loginDoc.data()).includes(tempPassword), false);

  const auditSnap = await db.collection('admin_audit_logs').where('loginId', '==', loginId).get();
  assert.strictEqual(auditSnap.empty, false);
  auditSnap.forEach((doc) => {
    assert.strictEqual(JSON.stringify(doc.data()).includes(tempPassword), false);
  });

  // Verify local JSONL hash chain integrity and zero password leakage
  const journalFile = path.join(TEMP_AUDIT_DIR, 'flms-admin-audit.jsonl');
  const lines = fs.readFileSync(journalFile, 'utf8').trim().split(/\r?\n/);
  assert.ok(lines.length >= 2);
  let expectedPrevHash = 'GENESIS';
  for (const line of lines) {
    assert.strictEqual(line.includes(tempPassword), false);
    const parsed = JSON.parse(line);
    assert.strictEqual(parsed.prevHash, expectedPrevHash);
    const { entryHash, prevHash, ...rest } = parsed;
    const recomputed = crypto
      .createHash('sha256')
      .update(JSON.stringify({ ...rest, prevHash }))
      .digest('hex');
    assert.strictEqual(entryHash, recomputed);
    expectedPrevHash = entryHash;
  }
});

test('19. Correct named Firestore database targeting', () => {
  const db = getFirestoreClient();
  assert.strictEqual(db.databaseId, DEFAULT_DATABASE_ID);

  assert.throws(
    () => {
      const wrongDb = new Firestore({
        projectId: process.env.FLMS_PROJECT_ID,
        databaseId: '(default)'
      });
      if (wrongDb.databaseId !== DEFAULT_DATABASE_ID) {
        throw new Error(`CRITICAL: Incorrect FLMS database ID resolved (${wrongDb.databaseId}).`);
      }
    },
    /Incorrect FLMS database ID resolved/
  );
});

test('20. Dry-run performs no write operations', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const loginId = 'test.dryrunonly';

  const dryRes = await executeProvisioning({
    loginId,
    name: 'Dry Run User',
    mobile: '9876543227',
    role: 'RM',
    branchId: ACTIVE_BRANCH_ID,
    dryRun: true
  });

  assert.strictEqual(dryRes.dryRun, true);

  const db = getFirestoreClient();
  const loginDoc = await db.collection('login_ids').doc(loginId).get();
  assert.strictEqual(loginDoc.exists, false);

  const auth = getFirebaseAdminAuth();
  await assert.rejects(
    async () => {
      await auth.getUserByEmail(`${loginId}@auth.flms.internal`);
    },
    /no user record/i
  );
});

test('21. doctor --read-only passes all preflight checks for active SUPER_ADMIN with zero writes', async () => {
  process.env.FLMS_OPERATOR_EMAIL = SUPER_ADMIN_EMAIL;
  const db = getFirestoreClient();
  const auditBefore = await db.collection('admin_audit_logs').get();

  const report = await runReadOnlyDoctor();
  assert.strictEqual(report.readOnly, true);
  assert.strictEqual(report.writesAttempted, 0);
  assert.strictEqual(report.databaseId, DEFAULT_DATABASE_ID);
  assert.strictEqual(report.ready, true);
  assert.strictEqual(report.checks.operatorIdentity.ok, true);
  assert.strictEqual(report.checks.operatorIdentity.email, SUPER_ADMIN_EMAIL);
  assert.strictEqual(report.checks.firestoreNamedDbRead.ok, true);
  assert.strictEqual(report.checks.firestoreNamedDbRead.databaseId, DEFAULT_DATABASE_ID);
  assert.strictEqual(report.checks.adminAuthorization.ok, true);
  assert.strictEqual(report.checks.adminAuthorization.role, 'SUPER_ADMIN');
  assert.strictEqual(report.checks.adminAuthorization.canProvisionEmployees, true);
  assert.strictEqual(report.checks.adminAuthorization.canProvisionAdmins, true);
  assert.strictEqual(report.checks.firebaseAuthRead.ok, true);

  const auditAfter = await db.collection('admin_audit_logs').get();
  assert.strictEqual(auditAfter.size, auditBefore.size);
});

test('22. doctor --read-only reports unauthorized operator cleanly with zero writes', async () => {
  process.env.FLMS_OPERATOR_EMAIL = UNAUTHORIZED_EMAIL;

  const report = await runReadOnlyDoctor();
  assert.strictEqual(report.readOnly, true);
  assert.strictEqual(report.writesAttempted, 0);
  assert.strictEqual(report.ready, false);
  assert.strictEqual(report.checks.operatorIdentity.ok, true);
  assert.strictEqual(report.checks.firestoreNamedDbRead.ok, true);
  assert.strictEqual(report.checks.adminAuthorization.ok, false);
  assert.match(report.checks.adminAuthorization.detail, /not an active authorized Admin/);
});
