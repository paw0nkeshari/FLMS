import { initializeApp, applicationDefault, getApps, deleteApp } from 'firebase-admin/app';
import { Firestore, FieldValue, Timestamp } from '@google-cloud/firestore';

export const DEFAULT_PROJECT_ID = 'gen-lang-client-0724026716';
export const DEFAULT_DATABASE_ID = 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';

let firebaseApp = null;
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

export function ensureFirebaseApp() {
  const projectId = getProjectId();
  assertSafeTargetEnvironment();
  if (firebaseApp && initializedProjectId === projectId) {
    return firebaseApp;
  }
  const existingApp = getApps().find((app) => app.name === '[DEFAULT]');
  if (existingApp) {
    if (existingApp.options?.projectId !== projectId) {
      throw new Error(
        `CRITICAL: Default Firebase app already initialized for project "${existingApp.options?.projectId}", cannot switch to "${projectId}".`
      );
    }
    firebaseApp = existingApp;
  } else {
    const appConfig = isEmulatorEnvironment()
      ? { projectId }
      : { credential: applicationDefault(), projectId };
    firebaseApp = initializeApp(appConfig);
  }
  initializedProjectId = projectId;
  return firebaseApp;
}

export function getFirestoreClient() {
  const projectId = getProjectId();
  const databaseId = getDatabaseId();
  assertSafeTargetEnvironment();

  if (
    firestoreClient &&
    initializedProjectId === projectId &&
    initializedDatabaseId === databaseId
  ) {
    return firestoreClient;
  }

  firestoreClient = new Firestore({
    projectId,
    databaseId
  });
  initializedProjectId = projectId;
  initializedDatabaseId = databaseId;

  if (firestoreClient.databaseId !== databaseId) {
    throw new Error(
      `CRITICAL: Incorrect FLMS database ID resolved (${firestoreClient.databaseId}). Expected ${databaseId}. Cleanup aborted.`
    );
  }

  return firestoreClient;
}

export function setFirestoreClientForTesting(customFirestore) {
  firestoreClient = customFirestore;
}

export async function resetClientsForTesting() {
  for (const app of getApps()) {
    await deleteApp(app).catch(() => {});
  }
  firebaseApp = null;
  firestoreClient = null;
  initializedProjectId = null;
  initializedDatabaseId = null;
}

export { FieldValue, Timestamp };
