import { initializeApp, applicationDefault, getApps, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

export const DEFAULT_PROJECT_ID = 'gen-lang-client-0724026716';
export const DEFAULT_DATABASE_ID = 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';
export const STAGING_PROJECT_ID = 'flms-staging-2026';
export const STAGING_DATABASE_ID = '(default)';
export const STAGING_APP_NAME = 'flms-staging-2026';

let firebaseApp = null;
let firebaseAuthInstance = null;
let firestoreClient = null;
let initializedProjectId = null;
let initializedDatabaseId = null;

export function getProjectId() {
  return process.env.FLMS_PROJECT_ID || DEFAULT_PROJECT_ID;
}

export function getDatabaseId() {
  return process.env.FLMS_DATABASE_ID || DEFAULT_DATABASE_ID;
}

export function isEmulatorEnvironment() {
  const fsHost = process.env.FIRESTORE_EMULATOR_HOST;
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (Boolean(fsHost) !== Boolean(authHost)) {
    throw new Error(
      'CRITICAL: Partial emulator configuration detected. Both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST must be set together.'
    );
  }
  return Boolean(fsHost && authHost);
}

function assertSafeTargetEnvironment() {
  const projectId = getProjectId();
  const emuActive = isEmulatorEnvironment();
  if (projectId.startsWith('demo-') && !emuActive) {
    throw new Error(
      `CRITICAL: Disposable project ID "${projectId}" requires FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST to be set.`
    );
  }
  if (emuActive && projectId === DEFAULT_PROJECT_ID) {
    throw new Error(
      `CRITICAL: Refusing to run emulator tests or emulator mode against production project ID "${DEFAULT_PROJECT_ID}". Use disposable project ID "demo-flms-local-test".`
    );
  }
}

function assertNonEmptyUniqueMetadata(values, label) {
  const present = [];
  for (const val of values) {
    if (val === undefined || val === null) continue;
    if (typeof val !== 'string' || val.trim() === '') {
      throw new Error(`CRITICAL SAFETY ABORT: Invalid or empty ${label} metadata detected.`);
    }
    present.push(val.trim());
  }
  if (present.length === 0) {
    return null;
  }
  const unique = new Set(present);
  if (unique.size > 1) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Ambiguous ${label} metadata detected (${Array.from(unique).join(' vs ')}).`
    );
  }
  return present[0];
}

export function assertStagingClientBindings(auth, db, expectedApp = null) {
  if (!auth || typeof auth !== 'object') {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firebase Admin Auth client is missing or invalid (expected project "${STAGING_PROJECT_ID}").`
    );
  }

  if (expectedApp) {
    if (auth.app !== expectedApp) {
      throw new Error(
        `CRITICAL SAFETY ABORT: Firebase Admin Auth client does not reference the initialized staging app "${expectedApp.name}".`
      );
    }
  }

  if (auth.app && typeof auth.app.autoInit === 'function' && auth.app.autoInit()) {
    throw new Error(
      'CRITICAL SAFETY ABORT: Refusing to use an auto-initialized/default-inferred Firebase Admin App for staging.'
    );
  }

  const authProjectId = assertNonEmptyUniqueMetadata(
    [auth?.app?.options?.projectId, auth?.projectId],
    'Firebase Admin Auth projectId'
  );
  if (!authProjectId) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firebase Admin Auth client is missing bound project ID metadata (expected "${STAGING_PROJECT_ID}").`
    );
  }
  if (authProjectId === DEFAULT_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firebase Admin Auth client is bound to project "${DEFAULT_PROJECT_ID}", but staging requires "${STAGING_PROJECT_ID}". Production projects are strictly blocked.`
    );
  }
  if (authProjectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firebase Admin Auth client is bound to project "${authProjectId}", but staging requires "${STAGING_PROJECT_ID}". Mismatched client binding detected.`
    );
  }

  if (!db || typeof db !== 'object') {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is missing or invalid (expected project "${STAGING_PROJECT_ID}", database "${STAGING_DATABASE_ID}").`
    );
  }

  if (expectedApp && db.app && db.app !== expectedApp) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client app does not match the initialized staging app "${expectedApp.name}".`
    );
  }

  const firestoreProjectId = assertNonEmptyUniqueMetadata(
    [db?.projectId, db?._settings?.projectId, db?.app?.options?.projectId],
    'Firestore projectId'
  );
  if (!firestoreProjectId) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is missing bound project ID metadata (expected "${STAGING_PROJECT_ID}").`
    );
  }
  if (firestoreProjectId === DEFAULT_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is bound to project "${DEFAULT_PROJECT_ID}", but staging requires "${STAGING_PROJECT_ID}". Production projects are strictly blocked.`
    );
  }
  if (firestoreProjectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is bound to project "${firestoreProjectId}", but staging requires "${STAGING_PROJECT_ID}". Mismatched client binding detected.`
    );
  }

  const firestoreDbId = assertNonEmptyUniqueMetadata(
    [db?.databaseId, db?._settings?.databaseId],
    'Firestore databaseId'
  );
  if (!firestoreDbId) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is missing bound database ID metadata (expected "${STAGING_DATABASE_ID}").`
    );
  }
  if (firestoreDbId === DEFAULT_DATABASE_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is bound to production database "${DEFAULT_DATABASE_ID}", but staging requires "${STAGING_DATABASE_ID}".`
    );
  }
  if (firestoreDbId !== STAGING_DATABASE_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Firestore client is bound to database "${firestoreDbId}", but staging requires "${STAGING_DATABASE_ID}". Mismatched database binding detected.`
    );
  }

  return {
    authProjectId,
    firestoreProjectId,
    firestoreDbId
  };
}

export function getStagingFirebaseClients(options = {}) {
  const targetProjectId = options.projectId ?? process.env.FLMS_PROJECT_ID;
  const targetDatabaseId = options.databaseId ?? process.env.FLMS_DATABASE_ID;

  if (targetProjectId === DEFAULT_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY BREACH: Production project ID "${DEFAULT_PROJECT_ID}" is strictly blocked for staging operations.`
    );
  }
  if (targetProjectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL: Staging target project ID must be explicitly "${STAGING_PROJECT_ID}". Got "${targetProjectId || ''}".`
    );
  }
  if (targetDatabaseId !== STAGING_DATABASE_ID) {
    throw new Error(
      `CRITICAL: Staging target database ID must be explicitly "${STAGING_DATABASE_ID}". Got "${targetDatabaseId || ''}".`
    );
  }

  const gcloudProject = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  if (gcloudProject && gcloudProject !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Environment variable GOOGLE_CLOUD_PROJECT/GCLOUD_PROJECT is "${gcloudProject}", which conflicts with staging target "${STAGING_PROJECT_ID}".`
    );
  }

  const emuActive = isEmulatorEnvironment();

  let stagingApp = getApps().find((app) => app.name === STAGING_APP_NAME) || null;
  if (stagingApp) {
    if (typeof stagingApp.autoInit === 'function' && stagingApp.autoInit()) {
      throw new Error(
        `CRITICAL SAFETY ABORT: Existing Firebase app "${STAGING_APP_NAME}" was auto-initialized without explicit project binding.`
      );
    }
    if (stagingApp.options?.projectId !== STAGING_PROJECT_ID) {
      throw new Error(
        `CRITICAL SAFETY ABORT: Existing staging Firebase app "${STAGING_APP_NAME}" is bound to "${stagingApp.options?.projectId}", expected "${STAGING_PROJECT_ID}".`
      );
    }
  } else {
    const appConfig = emuActive
      ? { projectId: STAGING_PROJECT_ID }
      : {
          credential: applicationDefault(),
          projectId: STAGING_PROJECT_ID
        };
    stagingApp = initializeApp(appConfig, STAGING_APP_NAME);
  }

  if (!stagingApp || stagingApp.name !== STAGING_APP_NAME || stagingApp.options?.projectId !== STAGING_PROJECT_ID) {
    throw new Error(
      `CRITICAL SAFETY ABORT: Staging Firebase Admin App failed explicit project binding verification for "${STAGING_PROJECT_ID}".`
    );
  }

  const auth = getAuth(stagingApp);
  // Use the documented single-argument GA getFirestore(app) API for the (default) database.
  const db = getFirestore(stagingApp);

  assertStagingClientBindings(auth, db, stagingApp);

  return { app: stagingApp, auth, db };
}

function getFirebaseAdminApp() {
  const projectId = getProjectId();
  assertSafeTargetEnvironment();

  if (firebaseApp && initializedProjectId !== projectId) {
    firebaseApp = null;
    firebaseAuthInstance = null;
    firestoreClient = null;
  }

  if (!firebaseApp) {
    const existingApp = getApps().find((app) => app.name === '[DEFAULT]');
    if (existingApp) {
      if (typeof existingApp.autoInit === 'function' && existingApp.autoInit()) {
        throw new Error(
          `CRITICAL: Default Firebase app was auto-initialized without explicit project configuration; cannot trust inferred project for "${projectId}".`
        );
      }
      if (existingApp.options?.projectId === projectId) {
        firebaseApp = existingApp;
      } else {
        throw new Error(
          `CRITICAL: Default Firebase app already initialized for project "${existingApp.options?.projectId}", cannot switch to "${projectId}".`
        );
      }
    } else {
      const appConfig = isEmulatorEnvironment()
        ? { projectId }
        : {
            credential: applicationDefault(),
            projectId
          };
      firebaseApp = initializeApp(appConfig);
    }
    if (firebaseApp.options?.projectId !== projectId) {
      throw new Error(
        `CRITICAL: Firebase Admin App projectId "${firebaseApp.options?.projectId}" does not match expected "${projectId}".`
      );
    }
    initializedProjectId = projectId;
  }

  return firebaseApp;
}

export function getFirebaseAdminAuth() {
  const projectId = getProjectId();
  const app = getFirebaseAdminApp();

  if (firebaseAuthInstance && initializedProjectId === projectId) {
    return firebaseAuthInstance;
  }

  const auth = getAuth(app);
  if (!auth?.app?.options?.projectId || auth.app.options.projectId !== projectId) {
    throw new Error(
      `CRITICAL: Firebase Admin Auth client bound to "${auth?.app?.options?.projectId}", expected "${projectId}".`
    );
  }
  firebaseAuthInstance = auth;
  return firebaseAuthInstance;
}

export function getFirestoreClient() {
  const projectId = getProjectId();
  const databaseId = getDatabaseId();
  const app = getFirebaseAdminApp();

  if (
    firestoreClient &&
    initializedProjectId === projectId &&
    initializedDatabaseId === databaseId
  ) {
    return firestoreClient;
  }

  firestoreClient =
    databaseId === STAGING_DATABASE_ID ? getFirestore(app) : getFirestore(app, databaseId);
  initializedProjectId = projectId;
  initializedDatabaseId = databaseId;

  if (!firestoreClient?.projectId || firestoreClient.projectId !== projectId) {
    throw new Error(
      `CRITICAL: Incorrect FLMS project ID resolved on Firestore client (${firestoreClient?.projectId}). Expected ${projectId}. Provisioning aborted.`
    );
  }

  if (!firestoreClient?.databaseId || firestoreClient.databaseId !== databaseId) {
    throw new Error(
      `CRITICAL: Incorrect FLMS database ID resolved (${firestoreClient?.databaseId}). Expected ${databaseId}. Provisioning aborted.`
    );
  }

  return firestoreClient;
}

export function setClientsForTesting(customAuth, customFirestore) {
  if (customAuth !== undefined) firebaseAuthInstance = customAuth;
  if (customFirestore !== undefined) firestoreClient = customFirestore;
}

export async function resetClientsForTesting() {
  const apps = getApps();
  for (const app of apps) {
    await deleteApp(app).catch(() => {});
  }
  firebaseApp = null;
  firebaseAuthInstance = null;
  firestoreClient = null;
  initializedProjectId = null;
  initializedDatabaseId = null;
}

export { FieldValue };
