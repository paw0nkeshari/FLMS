import http from 'node:http';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_DATABASE_ID,
  getProjectId,
  getDatabaseId,
  getFirebaseAdminAuth,
  getFirestoreClient,
  isEmulatorEnvironment
} from './firebase.js';
import { authenticateOperator } from './operator-auth.js';
import { executeProvisioning } from './provision.js';
import { getProvisioningStatus } from './recovery.js';
import { normalizeLoginId } from './login-id-reservation.js';

export const DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const DEFAULT_BRIDGE_PORT = 4179;
const MAX_BODY_BYTES = 64 * 1024;
const OPERATION_ID_REGEX = /^[A-Za-z0-9._:-]{6,80}$/;

/**
 * Checks whether the browser Origin header belongs to the strict FLMS allowlist.
 * Only https://paw0nkeshari.github.io and loopback dev origins are accepted.
 */
export function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:' && parsed.hostname === 'paw0nkeshari.github.io') {
    return parsed.port === '';
  }
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return true;
  }
  return false;
}

function applySecurityAndCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (!origin) {
    return { originAllowed: true };
  }
  if (!isAllowedOrigin(origin)) {
    return { originAllowed: false };
  }

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin, Access-Control-Request-Private-Network');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');

  if (String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  return { originAllowed: true };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8')
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Request payload exceeds maximum 64KB limit.');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Request body must be a JSON object.');
          err.statusCode = 400;
          err.code = 'INVALID_JSON';
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Malformed JSON request body.');
        err.statusCode = 400;
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function extractBearerToken(req) {
  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('Authorization Bearer Firebase ID token is required.');
    err.statusCode = 401;
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    const err = new Error('Authorization Bearer token cannot be empty.');
    err.statusCode = 401;
    err.code = 'UNAUTHENTICATED';
    throw err;
  }
  return token;
}

/**
 * Verifies the Admin Panel Firebase ID token and ensures it belongs to the same active Admin
 * authenticated via workstation Google ADC.
 */
async function authorizeBridgeCaller(req, deps) {
  const token = extractBearerToken(req);
  const auth = deps.getFirebaseAdminAuth();
  const db = deps.getFirestoreClient();

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    const err = new Error('Invalid, expired, or revoked Firebase Admin ID token.');
    err.statusCode = 401;
    err.code = 'UNAUTHENTICATED';
    throw err;
  }

  const callerUid = String(decoded?.uid || '').trim();
  const callerEmail = String(decoded?.email || '').trim().toLowerCase();
  if (!callerUid) {
    const err = new Error('Verified ID token did not include a user UID.');
    err.statusCode = 401;
    err.code = 'UNAUTHENTICATED';
    throw err;
  }

  const [callerAdminSnap, callerUserSnap] = await Promise.all([
    db.collection('admins').doc(callerUid).get(),
    db.collection('users').doc(callerUid).get()
  ]);

  if (!callerAdminSnap.exists) {
    const err = new Error('Signed-in caller is not an active Admin in /admins.');
    err.statusCode = 403;
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  const callerAdminData = callerAdminSnap.data() || {};
  const adminStatus = String(callerAdminData.status || 'active').trim().toLowerCase();
  if (callerAdminData.archived === true || adminStatus !== 'active') {
    const err = new Error('Signed-in Admin account is inactive or archived.');
    err.statusCode = 403;
    err.code = 'PERMISSION_DENIED';
    throw err;
  }
  if (callerAdminData.canProvisionEmployees === false) {
    const err = new Error('Employee provisioning privilege is disabled for your Admin account.');
    err.statusCode = 403;
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  if (callerUserSnap.exists) {
    const uData = callerUserSnap.data() || {};
    const uStatus = String(uData.status || 'ACTIVE').trim().toUpperCase();
    if (uData.archived === true || uStatus === 'INACTIVE' || uStatus === 'ARCHIVED') {
      const err = new Error(`Signed-in Admin profile is ${uStatus}.`);
      err.statusCode = 403;
      err.code = 'PERMISSION_DENIED';
      throw err;
    }
  }

  let operator;
  try {
    operator = await deps.authenticateOperator();
  } catch (adcErr) {
    const msg = String(adcErr?.message || 'Google ADC authentication failed.');
    const err = new Error(msg);
    err.statusCode = msg.startsWith('Access Denied:') ? 403 : 503;
    err.code = msg.includes('ADC') ? 'ADC_REQUIRED' : 'PERMISSION_DENIED';
    throw err;
  }

  // Strictly match caller UID against ADC-resolved Admin document UID so another Admin's ADC cannot elevate or spoof identity
  if (operator.adminUid !== callerUid) {
    const err = new Error(
      `Operator identity mismatch: Workstation Google ADC (${operator.operatorEmail}) does not belong to the signed-in Admin session${callerEmail ? ` (${callerEmail})` : ''}.`
    );
    err.statusCode = 403;
    err.code = 'ADC_MISMATCH';
    throw err;
  }

  return { callerUid, callerEmail, operator };
}

export function validateBridgeProvisionPayload(body, expectedProjectId, expectedDatabaseId) {
  if (!body || typeof body !== 'object') {
    const err = new Error('Provision payload must be a JSON object.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  if (body.projectId && String(body.projectId).trim() !== expectedProjectId) {
    const err = new Error(
      `Target project mismatch: bridge is locked to "${expectedProjectId}" and refuses client override "${body.projectId}".`
    );
    err.statusCode = 400;
    err.code = 'PROJECT_MISMATCH';
    throw err;
  }

  if (body.databaseId && String(body.databaseId).trim() !== expectedDatabaseId) {
    const err = new Error(
      `Target database mismatch: bridge is locked to "${expectedDatabaseId}" and refuses override "${body.databaseId}".`
    );
    err.statusCode = 400;
    err.code = 'DATABASE_MISMATCH';
    throw err;
  }

  if (body.productionConfirmed !== true) {
    const err = new Error('Explicit provisioning confirmation checkbox is required before execution.');
    err.statusCode = 400;
    err.code = 'CONFIRMATION_REQUIRED';
    throw err;
  }

  const operationId = String(body.operationId || '').trim();
  if (!OPERATION_ID_REGEX.test(operationId)) {
    const err = new Error(
      'Valid operationId (6–80 alphanumeric, dot, underscore, colon, or hyphen characters) is required for idempotency.'
    );
    err.statusCode = 400;
    err.code = 'INVALID_OPERATION_ID';
    throw err;
  }

  const normLogin = normalizeLoginId(body.loginId);
  if (normLogin.length < 3 || normLogin.length > 48) {
    const err = new Error('Login ID must be 3–48 characters (letters, numbers, ., _, -).');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const name = String(body.name || '').trim();
  if (name.length < 2 || name.length > 100) {
    const err = new Error('Employee full name must be between 2 and 100 characters.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const mobile = String(body.mobile || '').replace(/\D/g, '');
  if (mobile.length < 10 || mobile.length > 15) {
    const err = new Error('Mobile number must be 10–15 digits.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const branchId = String(body.branchId || '').trim();
  if (!branchId || branchId.length < 2 || branchId.length > 80) {
    const err = new Error('Valid active Branch ID is required.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const contactEmail = String(body.contactEmail || '').trim();
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    const err = new Error('Invalid contact email format.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const role = String(body.role || 'RM').trim().toUpperCase();
  const designation = String(body.designation || role).trim();
  if (designation.length < 2 || designation.length > 100) {
    const err = new Error('Designation must be 2–100 characters.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  return {
    operationId,
    loginId: normLogin,
    name,
    mobile,
    role,
    designation,
    department: String(body.department || 'Field Sales').trim().slice(0, 80),
    branchId,
    branchName: String(body.branchName || '').trim(),
    contactEmail: contactEmail.slice(0, 160),
    reportsTo: String(body.reportsTo || 'Branch Manager').trim().slice(0, 100),
    monthlyTarget: Math.max(0, Math.min(5000, Number(body.monthlyTarget ?? 20) || 20)),
    monthlyVolumeTarget: Math.max(0, Number(body.monthlyVolumeTarget ?? 5000000) || 5000000),
    tempPassword: body.tempPassword ? String(body.tempPassword) : '',
    tempPasswordExpiryHours: Math.max(1, Math.min(168, Number(body.tempPasswordExpiryHours ?? 24) || 24)),
    suppressSecretStdout: true,
    dryRun: false
  };
}

/**
 * Creates the loopback-only HTTP Local Admin Bridge server.
 * Secrets (ID tokens and one-time tempPassword) are never stored in memory beyond the request lifecycle or logged.
 */
export function createBridgeServer(overrides = {}) {
  const deps = {
    getProjectId,
    getDatabaseId,
    getFirebaseAdminAuth,
    getFirestoreClient,
    isEmulatorEnvironment,
    authenticateOperator,
    executeProvisioning,
    getProvisioningStatus,
    ...overrides
  };

  // Tracks non-secret operation states ONLY (never stores tempPassword)
  const operationStateMap = new Map();

  const server = http.createServer(async (req, res) => {
    const { originAllowed } = applySecurityAndCorsHeaders(req, res);

    if (!originAllowed) {
      sendJson(res, 403, {
        ok: false,
        code: 'CORS_ORIGIN_DENIED',
        error: 'Origin is not in the FLMS Local Admin Bridge allowlist.'
      });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, code: 'INVALID_URL', error: 'Invalid request URL.' });
      return;
    }

    const pathname = reqUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/health') {
        const projectId = deps.getProjectId();
        const databaseId = deps.getDatabaseId();
        const emulatorMode = Boolean(deps.isEmulatorEnvironment());

        let adcReady = false;
        let adcError = null;
        let operatorEmail = null;
        try {
          const op = await deps.authenticateOperator();
          adcReady = true;
          operatorEmail = op.operatorEmail;
        } catch (err) {
          adcReady = false;
          adcError = String(err?.message || 'ADC credentials unavailable.');
        }

        sendJson(res, 200, {
          ok: true,
          bridgeRunning: true,
          service: 'flms-local-admin-bridge',
          host: DEFAULT_BRIDGE_HOST,
          projectId,
          databaseId,
          emulatorMode,
          adcReady,
          operatorEmail,
          adcError
        });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/operations/')) {
        await authorizeBridgeCaller(req, deps);
        const operationId = decodeURIComponent(pathname.slice('/operations/'.length)).trim();
        if (!OPERATION_ID_REGEX.test(operationId)) {
          sendJson(res, 400, {
            ok: false,
            code: 'INVALID_OPERATION_ID',
            error: 'Invalid operationId format.'
          });
          return;
        }

        const cached = operationStateMap.get(operationId) || null;
        const requestedLoginId = normalizeLoginId(reqUrl.searchParams.get('loginId') || cached?.loginId || '');

        let firestoreReservation = null;
        const db = deps.getFirestoreClient();
        if (typeof db.collection === 'function') {
          const snap = await db
            .collection('login_ids')
            .where('operationId', '==', operationId)
            .limit(1)
            .get()
            .catch(() => null);
          if (snap && !snap.empty) {
            const docSnap = snap.docs[0];
            firestoreReservation = { id: docSnap.id, ...(docSnap.data() || {}) };
          }
        }

        const effectiveLoginId = requestedLoginId || firestoreReservation?.loginId || '';
        let liveStatus = null;
        if (effectiveLoginId) {
          liveStatus = await deps.getProvisioningStatus({ loginId: effectiveLoginId }).catch(() => null);
        }

        const found = Boolean(cached || firestoreReservation || (liveStatus && liveStatus.statusSummary !== 'CLEAN'));
        sendJson(res, 200, {
          ok: true,
          found,
          operationId,
          loginId: effectiveLoginId || null,
          uid: liveStatus?.authUid || firestoreReservation?.uid || cached?.uid || null,
          state:
            liveStatus?.reservationState ||
            firestoreReservation?.state ||
            cached?.state ||
            (found ? 'UNKNOWN' : 'NOT_FOUND'),
          statusSummary: liveStatus?.statusSummary || null,
          hasProfile: liveStatus?.hasProfile ?? null,
          authDisabled: liveStatus?.authDisabled ?? null,
          error: cached?.error || firestoreReservation?.failureReason || null
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/provision') {
        const expectedProjectId = deps.getProjectId();
        const expectedDatabaseId = deps.getDatabaseId();
        const caller = await authorizeBridgeCaller(req, deps);
        const body = await readJsonBody(req);
        const validated = validateBridgeProvisionPayload(body, expectedProjectId, expectedDatabaseId);

        if (validated.role === 'ADMIN' || validated.role === 'OWNER' || validated.role === 'SUPER_ADMIN') {
          if (!caller.operator.isOwner && caller.operator.role !== 'OWNER' && caller.operator.role !== 'SUPER_ADMIN') {
            sendJson(res, 403, {
              ok: false,
              code: 'OWNER_REQUIRED',
              error: 'Only Owner Admins can provision administrative (ADMIN) accounts.'
            });
            return;
          }
        }

        const existingOp = operationStateMap.get(validated.operationId);
        if (existingOp?.state === 'IN_PROGRESS') {
          sendJson(res, 409, {
            ok: false,
            code: 'OPERATION_IN_PROGRESS',
            error: `Operation ${validated.operationId} is already executing. Wait a moment and check status.`,
            operationId: validated.operationId
          });
          return;
        }
        if (existingOp?.state === 'COMPLETED') {
          // Single-use guarantee: never cache or re-emit temporary password once issued
          sendJson(res, 200, {
            ok: true,
            alreadyCompleted: true,
            operationId: validated.operationId,
            loginId: existingOp.loginId,
            uid: existingOp.uid,
            role: existingOp.role,
            branchId: existingOp.branchId,
            branchName: existingOp.branchName,
            tempPassword: null,
            oneTimePasswordNotice:
              'Account provisioning already succeeded for this Operation ID. For security, one-time temporary passwords are never stored or displayed twice.'
          });
          return;
        }

        // Also check persisted Firestore reservation for completed prior run with same operationId (across bridge restarts)
        const db = deps.getFirestoreClient();
        if (typeof db.collection === 'function') {
          const priorSnap = await db.collection('login_ids').doc(validated.loginId).get().catch(() => null);
          const priorData = priorSnap?.exists ? priorSnap.data() : null;
          if (priorData && priorData.operationId === validated.operationId && priorData.state === 'ACTIVE') {
            sendJson(res, 200, {
              ok: true,
              alreadyCompleted: true,
              operationId: validated.operationId,
              loginId: validated.loginId,
              uid: priorData.uid || null,
              tempPassword: null,
              oneTimePasswordNotice:
                'Account provisioning already succeeded for this Operation ID. For security, one-time temporary passwords are never stored or displayed twice.'
            });
            return;
          }
        }

        operationStateMap.set(validated.operationId, {
          state: 'IN_PROGRESS',
          loginId: validated.loginId,
          startedAt: Date.now()
        });

        try {
          const result = await deps.executeProvisioning(validated);
          operationStateMap.set(validated.operationId, {
            state: 'COMPLETED',
            loginId: result.loginId,
            uid: result.uid,
            role: result.role,
            branchId: result.branchId,
            branchName: result.branchName,
            completedAt: Date.now()
          });

          sendJson(res, 201, {
            ok: true,
            alreadyCompleted: false,
            operationId: result.operationId,
            loginId: result.loginId,
            authEmail: result.authEmail,
            uid: result.uid,
            role: result.role,
            branchId: result.branchId,
            branchName: result.branchName,
            tempPassword: result.tempPassword,
            tempPasswordExpiresAtIso: result.tempPasswordExpiresAtIso,
            oneTimeOnly: true,
            auditRecorded: result.auditRecorded
          });
        } catch (provErr) {
          const msg = String(provErr?.message || 'Provisioning failed.');
          operationStateMap.set(validated.operationId, {
            state: 'FAILED',
            loginId: validated.loginId,
            error: msg,
            failedAt: Date.now()
          });
          const statusCode =
            msg.startsWith('Access Denied:') ? 403 : msg.includes('already') || msg.includes('RECOVERY_REQUIRED') || msg.includes('locked') ? 409 : 400;
          sendJson(res, statusCode, {
            ok: false,
            code: statusCode === 403 ? 'PERMISSION_DENIED' : statusCode === 409 ? 'CONFLICT' : 'PROVISION_FAILED',
            operationId: validated.operationId,
            error: msg
          });
        }
        return;
      }

      sendJson(res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: `Endpoint ${req.method} ${pathname} is not exposed by FLMS Local Admin Bridge.`
      });
    } catch (err) {
      const statusCode = Number(err?.statusCode) || 500;
      const code = err?.code || (statusCode === 401 ? 'UNAUTHENTICATED' : statusCode === 403 ? 'PERMISSION_DENIED' : 'INTERNAL_ERROR');
      sendJson(res, statusCode, {
        ok: false,
        code,
        error: String(err?.message || 'Unexpected bridge error.')
      });
    }
  });

  return server;
}

export async function startBridgeServer(options = {}) {
  const host = options.host || DEFAULT_BRIDGE_HOST;
  if (host !== '127.0.0.1') {
    throw new Error(`Security violation: Local Admin Bridge must bind strictly to 127.0.0.1, got "${host}".`);
  }
  const port = Number(options.port || process.env.FLMS_BRIDGE_PORT || DEFAULT_BRIDGE_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid bridge port "${port}". Must be between 1024 and 65535.`);
  }

  const server = createBridgeServer(options.deps);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const projectId = getProjectId();
  const databaseId = getDatabaseId();

  console.log('\n=================================================');
  console.log('FLMS Local Admin Bridge Ready (Loopback Only)');
  console.log(`Listening: http://127.0.0.1:${actualPort}`);
  console.log(`Project:   ${projectId}`);
  console.log(`Database:  ${databaseId}`);
  console.log(`Emulator:  ${isEmulatorEnvironment() ? 'YES' : 'NO (Production Lock)'}`);
  console.log('Allowed Origins: https://paw0nkeshari.github.io, http://127.0.0.1:*, http://localhost:*');
  console.log('=================================================\n');

  return { server, host: '127.0.0.1', port: actualPort };
}

export { DEFAULT_PROJECT_ID, DEFAULT_DATABASE_ID };
