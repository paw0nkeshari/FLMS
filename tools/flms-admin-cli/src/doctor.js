import { GoogleAuth } from 'google-auth-library';
import { getApps } from 'firebase-admin/app';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_DATABASE_ID,
  getProjectId,
  getDatabaseId,
  isEmulatorEnvironment,
  getFirebaseAdminAuth,
  getFirestoreClient
} from './firebase.js';
import { resolveHumanOperatorEmail, authenticateOperator } from './operator-auth.js';

const PROJECT_DISCOVERY_AND_USAGE_PERMISSIONS = [
  'resourcemanager.projects.get',
  'firebase.projects.get',
  'serviceusage.services.get',
  'serviceusage.services.use'
];

const AUTH_OPERATOR_PERMISSIONS = [
  'firebaseauth.users.get',
  'firebaseauth.users.create',
  'firebaseauth.users.update'
];

const FIRESTORE_NAMED_DB_PERMISSIONS = [
  'datastore.databases.get',
  'datastore.entities.get',
  'datastore.entities.list',
  'datastore.entities.create',
  'datastore.entities.update'
];

const ALL_PROJECT_LEVEL_PERMISSIONS = [
  ...PROJECT_DISCOVERY_AND_USAGE_PERMISSIONS,
  ...AUTH_OPERATOR_PERMISSIONS
];

function validateDoctorEnvironment(options = {}) {
  const {
    expectedMode = null,
    requireExplicitProductionConfig = false,
    cliProjectId = '',
    cliDatabaseId = ''
  } = options;

  const fsHost = process.env.FIRESTORE_EMULATOR_HOST;
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (Boolean(fsHost) !== Boolean(authHost)) {
    throw new Error(
      'Environment Error: Partial emulator env vars detected. Set both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST or clear both.'
    );
  }

  const emulatorActive = isEmulatorEnvironment();

  if (expectedMode === 'production' && emulatorActive) {
    throw new Error(
      'Environment Error: Emulator environment variables (FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST) are set without --emulator. Clear them or pass --emulator.'
    );
  }

  if (expectedMode === 'emulator' && !emulatorActive) {
    throw new Error(
      'Environment Error: --emulator specified, but FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST are not configured.'
    );
  }

  const projectId = cliProjectId || getProjectId();
  const databaseId = cliDatabaseId || getDatabaseId();

  if (!emulatorActive && requireExplicitProductionConfig) {
    const explicitProject = cliProjectId || process.env.FLMS_PROJECT_ID || '';
    const explicitDatabase = cliDatabaseId || process.env.FLMS_DATABASE_ID || '';

    if (!explicitProject) {
      throw new Error(
        `Production preflight requires explicit project configuration. Set $env:FLMS_PROJECT_ID="${DEFAULT_PROJECT_ID}" (or pass --project ${DEFAULT_PROJECT_ID}).`
      );
    }
    if (!explicitDatabase) {
      throw new Error(
        `Production preflight requires explicit database configuration. Set $env:FLMS_DATABASE_ID="${DEFAULT_DATABASE_ID}" (or pass --database ${DEFAULT_DATABASE_ID}).`
      );
    }

    const gcloudProj = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || '';
    if (gcloudProj && gcloudProj !== DEFAULT_PROJECT_ID) {
      throw new Error(
        `Project ID mismatch: GOOGLE_CLOUD_PROJECT is "${gcloudProj}", expected "${DEFAULT_PROJECT_ID}". Refusing to run against mismatched project.`
      );
    }
  }

  if (!emulatorActive && projectId !== DEFAULT_PROJECT_ID) {
    throw new Error(
      `Project ID mismatch: resolved "${projectId}", expected exact FLMS project "${DEFAULT_PROJECT_ID}". Stopping immediately.`
    );
  }

  if (emulatorActive && (!projectId.startsWith('demo-') || projectId === DEFAULT_PROJECT_ID)) {
    throw new Error(
      `Environment Error: Emulator preflight requires a disposable demo-* project ID (not "${projectId}").`
    );
  }

  if (databaseId !== DEFAULT_DATABASE_ID) {
    throw new Error(
      `Database ID mismatch: resolved "${databaseId}", expected exact FLMS database "${DEFAULT_DATABASE_ID}". Stopping immediately.`
    );
  }

  if (!emulatorActive && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'Security Error: GOOGLE_APPLICATION_CREDENTIALS is set. Remove static key environment variables and authenticate with human Google ADC via "gcloud auth application-default login --client-id-file=...".'
    );
  }

  return {
    emulatorActive,
    projectId,
    databaseId
  };
}

async function checkProjectIamPermissionsReadOnly(projectId, emulatorActive) {
  if (emulatorActive) {
    return {
      checked: false,
      reason: 'Emulator mode active (GCP IAM policy endpoint not applicable in local emulators).',
      grantedProjectPermissions: [],
      missingProjectPermissions: [],
      datastoreConditionallyScopedNote: 'Skipped in emulator mode.'
    };
  }

  try {
    const auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform']
    });
    const client = await auth.getClient();
    const tokenResp = await client.getAccessToken();
    const accessToken = typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;
    if (!accessToken) {
      return {
        checked: false,
        reason: 'No OAuth access token available for read-only IAM check.',
        grantedProjectPermissions: [],
        missingProjectPermissions: [],
        datastoreConditionallyScopedNote: ''
      };
    }

    const res = await fetch(
      `https://cloudresourcemanager.googleapis.com/v1/projects/${encodeURIComponent(projectId)}:testIamPermissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          permissions: [...ALL_PROJECT_LEVEL_PERMISSIONS, ...FIRESTORE_NAMED_DB_PERMISSIONS]
        })
      }
    );

    if (!res.ok) {
      return {
        checked: false,
        reason: `testIamPermissions HTTP ${res.status} (project-level IAM introspection unavailable; live Auth/Firestore read probes used).`,
        grantedProjectPermissions: [],
        missingProjectPermissions: [],
        datastoreConditionallyScopedNote: ''
      };
    }

    const body = await res.json();
    const granted = new Set(Array.isArray(body.permissions) ? body.permissions : []);
    const missingProject = ALL_PROJECT_LEVEL_PERMISSIONS.filter((p) => !granted.has(p));
    const missingFirestoreAtProject = FIRESTORE_NAMED_DB_PERMISSIONS.filter((p) => !granted.has(p));

    return {
      checked: true,
      grantedProjectPermissions: Array.from(granted),
      missingProjectPermissions: missingProject,
      datastoreConditionallyScopedNote:
        missingFirestoreAtProject.length > 0
          ? `Project-level testIamPermissions excludes database-conditioned permissions (${missingFirestoreAtProject.join(', ')}); actual named-DB read check verifies read access, while write permissions (create/update) are not tested in --read-only mode.`
          : 'All Firestore operator permissions granted.'
    };
  } catch (err) {
    const safeErr = String(err.message || 'Unknown error').replace(
      /access_token=[^&\s]+/gi,
      'access_token=[REDACTED]'
    );
    return {
      checked: false,
      reason: `IAM introspection skipped (${safeErr}).`,
      grantedProjectPermissions: [],
      missingProjectPermissions: [],
      datastoreConditionallyScopedNote: ''
    };
  }
}

export async function runReadOnlyDoctor(options = {}) {
  const { emulatorActive, projectId, databaseId } = validateDoctorEnvironment(options);
  const inferredMissing = new Set();

  const checks = {
    environmentAndTarget: {
      ok: true,
      mode: emulatorActive ? 'LOCAL EMULATOR' : 'PRODUCTION READ-ONLY',
      projectId,
      databaseId
    },
    operatorIdentity: { ok: false, email: null, detail: '' },
    adminAuthorization: {
      ok: false,
      adminUid: null,
      role: null,
      canProvisionEmployees: false,
      canProvisionAdmins: false,
      detail: ''
    },
    firestoreNamedDbRead: { ok: false, databaseId, branchMasterReadable: false, detail: '' },
    firebaseAuthRead: { ok: false, detail: '' },
    iamPermissions: {
      checked: false,
      missingPermissions: [],
      datastoreConditionallyScopedNote: ''
    }
  };

  console.log('\n=== FLMS Admin CLI Read-Only Preflight (doctor --read-only) ===');
  console.log(`Mode:                ${checks.environmentAndTarget.mode}`);
  console.log(`Firebase Project ID: ${projectId}`);
  console.log(`Firestore Database:  ${databaseId}`);
  console.log('Write Operations:    0 (strict read-only; no create/update/delete calls)\n');
  console.log(`[PASS] 0. Environment & Target IDs Verified (${checks.environmentAndTarget.mode})`);

  // 1. Resolve Actual Human Operator Identity via Google ADC
  let operatorEmail = '';
  try {
    operatorEmail = await resolveHumanOperatorEmail();
    checks.operatorIdentity = {
      ok: true,
      email: operatorEmail,
      detail: emulatorActive
        ? `Resolved emulator operator ${operatorEmail}`
        : `Verified human Google ADC identity ${operatorEmail}`
    };
    console.log(`[PASS] 1. Human Operator ADC Identity: ${operatorEmail}`);
  } catch (err) {
    checks.operatorIdentity = { ok: false, email: null, detail: err.message };
    console.log(`[FAIL] 1. Human Operator ADC Identity: ${err.message}`);
  }

  // 2. Named Firestore Database Read Access & 3. Active /admins Authorization
  let operator = null;
  try {
    const db = getFirestoreClient();
    if (db.databaseId !== databaseId) {
      throw new Error(`Resolved databaseId "${db.databaseId}" does not match "${databaseId}".`);
    }

    const branchProbe = await db.collection('branches').limit(1).get();
    checks.firestoreNamedDbRead = {
      ok: true,
      databaseId: db.databaseId,
      branchMasterReadable: true,
      detail: `Named database "${db.databaseId}" read succeeded (sample branch docs fetched: ${branchProbe.size}).`
    };
    console.log(
      `[PASS] 2. Named Firestore DB Read (${db.databaseId}): OK (branches queried: ${branchProbe.size})`
    );

    if (operatorEmail) {
      operator = await authenticateOperator();
      const canProvisionAdmins = operator.role === 'OWNER' || operator.role === 'SUPER_ADMIN';
      checks.adminAuthorization = {
        ok: true,
        adminUid: operator.adminUid,
        role: operator.role,
        canProvisionEmployees: true,
        canProvisionAdmins,
        detail: `Active admin verified (UID: ${operator.adminUid}, Role: ${operator.role}, canProvisionEmployees: true, canProvisionAdmins: ${canProvisionAdmins}).`
      };
      console.log(
        `[PASS] 3. FLMS Admin Mapping & Provisioning Permission: Role=${operator.role}, UID=${operator.adminUid}, CanProvisionEmployees=true, CanProvisionAdmins=${canProvisionAdmins}`
      );
    } else {
      checks.adminAuthorization.detail = 'Skipped because human ADC operator identity was not resolved.';
      console.log('[FAIL] 3. FLMS Admin Mapping: Operator email unavailable.');
    }
  } catch (err) {
    const msg = String(err.message || err);
    if (/PERMISSION_DENIED|insufficient|7 PERMISSION_DENIED|403/i.test(msg)) {
      inferredMissing.add('datastore.databases.get');
      inferredMissing.add('datastore.entities.get');
      inferredMissing.add('datastore.entities.list');
    }
    if (/Caller does not have required permission to use project|USER_PROJECT_DENIED|serviceusage/i.test(msg)) {
      inferredMissing.add('serviceusage.services.use');
    }
    if (!checks.firestoreNamedDbRead.ok) {
      checks.firestoreNamedDbRead.detail = msg;
      console.log(`[FAIL] 2. Named Firestore DB Read (${databaseId}): ${msg}`);
    } else {
      checks.adminAuthorization.detail = msg;
      console.log(`[FAIL] 3. FLMS Admin Mapping: ${msg}`);
    }
  }

  // 4. Firebase Auth API Read Access (explicit projectId, strictly read-only)
  try {
    const auth = getFirebaseAdminAuth();
    const boundProjectId = getApps().find((a) => a.name === '[DEFAULT]')?.options?.projectId || '';
    if (boundProjectId !== projectId) {
      throw new Error(
        `Firebase Admin SDK initialized for "${boundProjectId}", expected "${projectId}".`
      );
    }

    const probeEmail = operatorEmail || 'preflight-readonly-probe@auth.flms.internal';
    try {
      const userRecord = await auth.getUserByEmail(probeEmail);
      checks.firebaseAuthRead = {
        ok: true,
        detail: `Auth getUserByEmail("${probeEmail}") succeeded on project "${projectId}" (UID: ${userRecord.uid}).`
      };
    } catch (lookupErr) {
      if (lookupErr?.code === 'auth/user-not-found') {
        checks.firebaseAuthRead = {
          ok: true,
          detail: `Auth getUserByEmail("${probeEmail}") succeeded cleanly on project "${projectId}" (auth/user-not-found; Auth read access verified).`
        };
      } else {
        throw lookupErr;
      }
    }
    console.log(`[PASS] 4. Firebase Auth API Read Access: ${checks.firebaseAuthRead.detail}`);
  } catch (err) {
    const msg = String(err.message || err);
    if (/insufficient-permission|PERMISSION_DENIED|403|forbidden/i.test(msg)) {
      inferredMissing.add('firebaseauth.users.get');
    }
    if (/USER_PROJECT_DENIED|serviceusage/i.test(msg)) {
      inferredMissing.add('serviceusage.services.use');
    }
    checks.firebaseAuthRead = { ok: false, detail: msg };
    console.log(`[FAIL] 4. Firebase Auth API Read Access: ${msg}`);
  }

  // 5. Read-only IAM Permissions Check
  const iamResult = await checkProjectIamPermissionsReadOnly(projectId, emulatorActive);
  const allMissing = Array.from(
    new Set([...(iamResult.missingProjectPermissions || []), ...Array.from(inferredMissing)])
  );
  checks.iamPermissions = {
    ...iamResult,
    missingPermissions: allMissing
  };

  if (allMissing.length > 0) {
    console.log(`[WARN] 5. Missing IAM Permissions detected: ${allMissing.join(', ')}`);
    console.log('       Refer to tools/flms-admin-cli/IAM_SETUP.md to grant least-privilege roles.');
  } else if (iamResult.checked) {
    console.log('[PASS] 5. Project-Level IAM Permissions (Discovery, Usage & Auth): All required permissions present.');
    if (iamResult.datastoreConditionallyScopedNote) {
      console.log(`[INFO]    Named-DB Firestore Scope: ${iamResult.datastoreConditionallyScopedNote}`);
    }
  } else {
    console.log(`[INFO] 5. IAM Introspection: ${iamResult.reason}`);
  }

  const allCriticalPassed =
    checks.environmentAndTarget.ok &&
    checks.operatorIdentity.ok &&
    checks.firestoreNamedDbRead.ok &&
    checks.adminAuthorization.ok &&
    checks.firebaseAuthRead.ok &&
    allMissing.length === 0;

  console.log('\n--- Preflight Confirmation ---');
  console.log('No write, create, update, or delete operations were attempted.');
  console.log(`Overall Status: ${allCriticalPassed ? 'READY' : 'ACTION REQUIRED'}\n`);

  return {
    readOnly: true,
    writesAttempted: 0,
    projectId,
    databaseId,
    emulatorActive,
    ready: allCriticalPassed,
    checks
  };
}
