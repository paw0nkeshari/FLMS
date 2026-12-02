import test from 'node:test';
import assert from 'node:assert';
import { generateSecureTempPassword } from '../src/password-generator.js';
import {
  normalizeLoginId,
  syntheticEmailForLoginId,
  assertLoginReservationAvailable
} from '../src/login-id-reservation.js';
import { execFileSync } from 'node:child_process';
import { initializeApp } from 'firebase-admin/app';
import {
  getFirestoreClient,
  getFirebaseAdminAuth,
  getStagingFirebaseClients,
  assertStagingClientBindings,
  resetClientsForTesting
} from '../src/firebase.js';

test('Password generator creates strong temporary passwords', () => {
  const pwd = generateSecureTempPassword(14);
  assert.strictEqual(typeof pwd, 'string');
  assert.ok(pwd.length >= 14);
  assert.match(pwd, /[A-Z]/);
  assert.match(pwd, /[a-z]/);
  assert.match(pwd, /[0-9]/);
  assert.match(pwd, /[!@#$%^&*]/);
});

test('Login ID normalization sanitizes input correctly', () => {
  assert.strictEqual(normalizeLoginId('  Rajesh.Kumar_123! '), 'rajesh.kumar_123');
  assert.strictEqual(normalizeLoginId('ADMIN.TEST'), 'admin.test');
});

test('Synthetic email generation matches FLMS specification', () => {
  const email = syntheticEmailForLoginId('rahul.sharma');
  assert.strictEqual(email, 'rahul.sharma@auth.flms.internal');
});

test('Reservation guard rejects ACTIVE, legacy uid-only, RECOVERY_REQUIRED, and foreign PROVISIONING locks', () => {
  assert.throws(
    () => assertLoginReservationAvailable({ state: 'ACTIVE', uid: 'u1' }, 'emp1', 'OP_1'),
    /already ACTIVE/
  );
  assert.throws(
    () => assertLoginReservationAvailable({ uid: 'u_legacy' }, 'emp1', 'OP_1'),
    /already assigned to existing employee UID/
  );
  assert.throws(
    () => assertLoginReservationAvailable({ state: 'RECOVERY_REQUIRED', operationId: 'OP_OLD' }, 'emp1', 'OP_NEW'),
    /RECOVERY_REQUIRED/
  );
  assert.throws(
    () => assertLoginReservationAvailable({ state: 'PROVISIONING', operationId: 'OP_OTHER' }, 'emp1', 'OP_NEW'),
    /locked by another active provisioning operation/
  );
  assert.doesNotThrow(() =>
    assertLoginReservationAvailable({ state: 'PROVISIONING', operationId: 'OP_SAME' }, 'emp1', 'OP_SAME')
  );
  assert.doesNotThrow(() =>
    assertLoginReservationAvailable({ state: 'FAILED', operationId: 'OP_PREV' }, 'emp1', 'OP_NEW')
  );
});

test('Firebase environment safety guards block mismatched project and emulator settings', async () => {
  const prevProj = process.env.FLMS_PROJECT_ID;
  const prevFs = process.env.FIRESTORE_EMULATOR_HOST;
  const prevAuth = process.env.FIREBASE_AUTH_EMULATOR_HOST;

  try {
    await resetClientsForTesting();
    process.env.FLMS_PROJECT_ID = 'demo-flms-local-test';
    delete process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;

    assert.throws(() => getFirestoreClient(), /requires FIRESTORE_EMULATOR_HOST/);
    assert.throws(() => getFirebaseAdminAuth(), /requires FIRESTORE_EMULATOR_HOST/);

    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    process.env.FLMS_PROJECT_ID = 'gen-lang-client-0724026716';

    assert.throws(() => getFirestoreClient(), /Refusing to run emulator tests or emulator mode against production project ID/);
  } finally {
    await resetClientsForTesting();
    if (prevProj === undefined) delete process.env.FLMS_PROJECT_ID;
    else process.env.FLMS_PROJECT_ID = prevProj;
    if (prevFs === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
    else process.env.FIRESTORE_EMULATOR_HOST = prevFs;
    if (prevAuth === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    else process.env.FIREBASE_AUTH_EMULATOR_HOST = prevAuth;
  }
});

test('CLI doctor command rejects --execute, requires --read-only, and blocks mismatched/implicit project, database, or emulator fallback', () => {
  const cliCwd = new URL('..', import.meta.url);
  const cleanEnv = { ...process.env };
  delete cleanEnv.FIRESTORE_EMULATOR_HOST;
  delete cleanEnv.FIREBASE_AUTH_EMULATOR_HOST;
  delete cleanEnv.FLMS_PROJECT_ID;
  delete cleanEnv.FLMS_DATABASE_ID;
  delete cleanEnv.GOOGLE_CLOUD_PROJECT;
  delete cleanEnv.GCLOUD_PROJECT;
  delete cleanEnv.GOOGLE_APPLICATION_CREDENTIALS;

  const helpOut = execFileSync(process.execPath, ['src/index.js', 'help'], {
    cwd: cliCwd,
    env: cleanEnv,
    encoding: 'utf8'
  });
  assert.match(helpOut, /doctor --read-only/);

  // 1. Reject --execute
  assert.throws(
    () =>
      execFileSync(process.execPath, ['src/index.js', 'doctor', '--read-only', '--execute'], {
        cwd: cliCwd,
        env: cleanEnv,
        encoding: 'utf8',
        stdio: 'pipe'
      }),
    (err) => err.status === 1 && /strictly read-only/.test(String(err.stderr || err.message))
  );

  // 2. Require explicit --read-only
  assert.throws(
    () =>
      execFileSync(process.execPath, ['src/index.js', 'doctor', '--emulator'], {
        cwd: cliCwd,
        env: cleanEnv,
        encoding: 'utf8',
        stdio: 'pipe'
      }),
    (err) => err.status === 1 && /requires explicit "--read-only"/.test(String(err.stderr || err.message))
  );

  // 3. Refuse implicit production fallback when FLMS_PROJECT_ID is unset
  assert.throws(
    () =>
      execFileSync(process.execPath, ['src/index.js', 'doctor', '--read-only'], {
        cwd: cliCwd,
        env: cleanEnv,
        encoding: 'utf8',
        stdio: 'pipe'
      }),
    (err) =>
      err.status === 1 &&
      /requires explicit project configuration/.test(String(err.stderr || err.message))
  );

  // 4. Stop immediately on Project ID mismatch
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          'src/index.js',
          'doctor',
          '--read-only',
          '--project=wrong-project-id',
          '--database=ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270'
        ],
        {
          cwd: cliCwd,
          env: cleanEnv,
          encoding: 'utf8',
          stdio: 'pipe'
        }
      ),
    (err) => err.status === 1 && /Project ID mismatch/.test(String(err.stderr || err.message))
  );

  // 5. Stop immediately on Database ID mismatch
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          'src/index.js',
          'doctor',
          '--read-only',
          '--project=gen-lang-client-0724026716',
          '--database=(default)'
        ],
        {
          cwd: cliCwd,
          env: cleanEnv,
          encoding: 'utf8',
          stdio: 'pipe'
        }
      ),
    (err) => err.status === 1 && /Database ID mismatch/.test(String(err.stderr || err.message))
  );

  // 6. Never silently fall back to emulator when FIRESTORE_EMULATOR_HOST is set without --emulator
  assert.throws(
    () =>
      execFileSync(process.execPath, ['src/index.js', 'doctor', '--read-only'], {
        cwd: cliCwd,
        env: {
          ...cleanEnv,
          FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
          FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
          FLMS_PROJECT_ID: 'demo-flms-local-test',
          FLMS_DATABASE_ID: 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270'
        },
        encoding: 'utf8',
        stdio: 'pipe'
      }),
    (err) =>
      err.status === 1 &&
      /without --emulator/.test(String(err.stderr || err.message))
  );
});

test('Staging Firebase client initializer binds Auth and Firestore to explicit flms-staging-2026 app without falling back to [DEFAULT]', async () => {
  const prevProj = process.env.FLMS_PROJECT_ID;
  const prevDb = process.env.FLMS_DATABASE_ID;
  const prevFs = process.env.FIRESTORE_EMULATOR_HOST;
  const prevAuth = process.env.FIREBASE_AUTH_EMULATOR_HOST;

  try {
    await resetClientsForTesting();

    // Even if a [DEFAULT] app is pre-initialized for production, staging MUST ignore it and bind dedicated staging app
    initializeApp({ projectId: 'gen-lang-client-0724026716' });

    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    process.env.FLMS_PROJECT_ID = 'flms-staging-2026';
    process.env.FLMS_DATABASE_ID = '(default)';

    const { app, auth, db } = getStagingFirebaseClients();
    assert.strictEqual(app.name, 'flms-staging-2026');
    assert.strictEqual(app.options.projectId, 'flms-staging-2026');
    assert.strictEqual(auth.app, app);
    assert.strictEqual(auth.app.options.projectId, 'flms-staging-2026');
    assert.strictEqual(db.projectId, 'flms-staging-2026');
    assert.strictEqual(db.databaseId, '(default)');

    // Reject missing/ambiguous metadata on assertStagingClientBindings
    assert.throws(
      () => assertStagingClientBindings({ app: { options: {} } }, db),
      /missing bound project ID metadata/
    );
    assert.throws(
      () => assertStagingClientBindings(auth, { databaseId: '(default)' }),
      /missing bound project ID metadata/
    );
    assert.throws(
      () => assertStagingClientBindings(auth, { projectId: 'flms-staging-2026' }),
      /missing bound database ID metadata/
    );
    assert.throws(
      () => assertStagingClientBindings(auth, { projectId: 'flms-staging-2026', _settings: { projectId: 'other-proj' }, databaseId: '(default)' }),
      /Ambiguous Firestore projectId metadata/
    );
  } finally {
    await resetClientsForTesting();
    if (prevProj === undefined) delete process.env.FLMS_PROJECT_ID;
    else process.env.FLMS_PROJECT_ID = prevProj;
    if (prevDb === undefined) delete process.env.FLMS_DATABASE_ID;
    else process.env.FLMS_DATABASE_ID = prevDb;
    if (prevFs === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
    else process.env.FIRESTORE_EMULATOR_HOST = prevFs;
    if (prevAuth === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    else process.env.FIREBASE_AUTH_EMULATOR_HOST = prevAuth;
  }
});

