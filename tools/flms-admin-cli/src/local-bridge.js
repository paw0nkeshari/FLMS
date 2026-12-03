import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getFirebaseAdminAuth,
  getProjectId,
  getDatabaseId
} from './firebase.js';

import { authenticateOperator } from './operator-auth.js';
import { executeProvisioning } from './provision.js';

const HOST = '127.0.0.1';
const PORT = 43123;

const ALLOWED_ORIGIN = 'https://paw0nkeshari.github.io';
const EXPECTED_PROJECT = 'gen-lang-client-0724026716';
const EXPECTED_DATABASE = 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_REQUESTS_PER_MINUTE = 10;
const rateLimits = new Map();

const ALLOWED_ROLES = new Set([
  'RM', 'LO', 'BM', 'CPA', 'COO', 'CEO', 'ADMIN'
]);

class BridgeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private, max-age=0',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-FLMS-Bridge-Request',

    'Vary': 'Origin'
  });

  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;

    if (total > MAX_BODY_BYTES) {
      throw new BridgeError(413, 'Request is too large.');
    }

    chunks.push(chunk);
  }

  if (total === 0) {
    throw new BridgeError(400, 'Request body is empty.');
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BridgeError(400, 'Invalid JSON request.');
  }
}

export function validateProvisioningPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BridgeError(400, 'Invalid employee details.');
  }

  const allowedFields = new Set([
    'loginId',
    'name',
    'mobile',
    'role',
    'designation',
    'branchId',
    'contactEmail',
    'department',
    'reportsTo',
    'monthlyTarget',
    'confirmProduction',
    'confirmProjectId'
  ]);

  for (const key of Object.keys(body)) {
    if (!allowedFields.has(key)) {
      throw new BridgeError(400, `Unsupported request field: ${key}`);
    }
  }

  if (body.confirmProduction !== true) {
    throw new BridgeError(400, 'Explicit Production creation confirmation is required.');
  }

  if (body.confirmProjectId !== EXPECTED_PROJECT) {
    throw new BridgeError(400, 'Production Project ID confirmation did not match.');
  }

  const loginId = String(body.loginId || '').trim();
  const name = String(body.name || '').trim();
  const mobile = String(body.mobile || '').replace(/\D/g, '');
  const role = String(body.role || '').trim().toUpperCase();
  const designation = String(body.designation || '').trim();
  const branchId = String(body.branchId || '').trim();

  if (!/^[a-zA-Z0-9._-]{3,48}$/.test(loginId)) {
    throw new BridgeError(400, 'Login ID must contain 3–48 letters, numbers, dots, underscores or hyphens.');
  }

  if (name.length < 2 || name.length > 120) {
    throw new BridgeError(400, 'Employee name must contain 2–120 characters.');
  }

  if (mobile.length < 10 || mobile.length > 15) {
    throw new BridgeError(400, 'Mobile number must contain 10–15 digits.');
  }

  if (!ALLOWED_ROLES.has(role)) {
    throw new BridgeError(400, 'Invalid employee role.');
  }

  if (!designation || designation.length > 100) {
    throw new BridgeError(400, 'A valid designation is required.');
  }

  if (!branchId || branchId.length > 150) {
    throw new BridgeError(400, 'A valid branch selection is required.');
  }

  const contactEmail = String(body.contactEmail || '').trim();
  if (
    contactEmail &&
    (contactEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
  ) {
    throw new BridgeError(400, 'Contact email is invalid.');
  }

  const monthlyTarget = body.monthlyTarget === undefined || body.monthlyTarget === ''
    ? 20
    : Number(body.monthlyTarget);

  if (!Number.isSafeInteger(monthlyTarget) || monthlyTarget < 1 || monthlyTarget > 100000) {
    throw new BridgeError(400, 'Monthly target must be a whole number between 1 and 100000.');
  }

  return {
    loginId,
    name,
    mobile,
    role,
    designation,
    branchId,
    contactEmail,
    department: String(body.department || 'Field Sales').trim().slice(0, 100),
    reportsTo: String(body.reportsTo || 'Branch Manager').trim().slice(0, 100),
    monthlyTarget
  };
}

function enforceRateLimit(address) {
  const now = Date.now();
  const current = rateLimits.get(address);

  if (!current || now - current.startedAt >= 60_000) {
    rateLimits.set(address, { startedAt: now, count: 1 });
    return;
  }

  if (current.count >= MAX_REQUESTS_PER_MINUTE) {
    throw new BridgeError(429, 'Too many provisioning attempts. Wait one minute and retry.');
  }

  current.count += 1;
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (!match || match[1].length > 12000) {
    throw new BridgeError(401, 'A valid Firebase sign-in token is required.');
  }

  return match[1];
}

async function verifyOwnerRequest(req) {
  const token = getBearerToken(req);

  const operator = await authenticateOperator();

  const decoded = await getFirebaseAdminAuth().verifyIdToken(token, true);

  if (
    !decoded.uid ||
    !decoded.email ||
    decoded.email_verified !== true ||
    decoded.uid !== operator.adminUid ||
    decoded.email.toLowerCase() !== operator.operatorEmail.toLowerCase()
  ) {
    throw new BridgeError(
      403,
      'Browser identity does not match the authorized Google ADC operator.'
    );
  }

  return operator;
}

export async function startLocalBridge() {
  if (
    process.env.FLMS_PROJECT_ID !== EXPECTED_PROJECT ||
    process.env.FLMS_DATABASE_ID !== EXPECTED_DATABASE ||
    process.env.GOOGLE_CLOUD_PROJECT !== EXPECTED_PROJECT
  ) {
    throw new Error('Bridge startup refused: explicit Production project and database environment variables are required.');
  }

  if (
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  ) {
    throw new Error('Bridge startup refused: emulator variables must not be set for this Production bridge.');
  }

  if (
    getProjectId() !== EXPECTED_PROJECT ||
    getDatabaseId() !== EXPECTED_DATABASE
  ) {
    throw new Error('Bridge startup refused: Firebase target mismatch.');
  }

  const startupOperator = await authenticateOperator();

  const server = http.createServer(async (req, res) => {
    const origin = String(req.headers.origin || '');

    if (req.headers.host !== `${HOST}:${PORT}`) {
      res.writeHead(403);
      res.end('Invalid local Host header.');
      return;
    }

    if (origin !== ALLOWED_ORIGIN) {
      res.writeHead(403);
      res.end('Origin not allowed.');
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-FLMS-Bridge-Request',
        'Cache-Control': 'no-store',
        'Vary': 'Origin'
      });
      res.end();
      return;
    }

    let url;
    try {
      url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    } catch {
      sendJson(res, 400, { success: false, error: 'Invalid request URL.' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        ready: true,
        service: 'FLMS Local Admin Bridge',
        version: '1.0.0'
      });
      return;
    }

    if (req.method !== 'POST' || url.pathname !== '/provision') {
      sendJson(res, 404, { success: false, error: 'Endpoint not found.' });
      return;
    }

    try {
      if (req.headers['x-flms-bridge-request'] !== '1') {
        throw new BridgeError(403, 'Required FLMS request header is missing.');
      }

      if (
        String(req.headers['content-type'] || '')
          .split(';')[0].trim().toLowerCase() !== 'application/json'
      ) {
        throw new BridgeError(415, 'Content-Type must be application/json.');
      }

      const operator = await verifyOwnerRequest(req);
      enforceRateLimit(req.socket.remoteAddress || 'localhost');

      const body = await readJsonBody(req);
      const employee = validateProvisioningPayload(body);

      const result = await executeProvisioning({
        ...employee,
        dryRun: false,
        displayTempPassword: false
      });

      if (!result?.success || !result?.tempPassword || !result?.uid) {
        throw new Error('Provisioning returned an incomplete result. Inspect recovery status before retrying.');
      }

      console.log(
        `[LOCAL BRIDGE] Employee provisioned. Login ID=${result.loginId}, UID=${result.uid}, Operator=${operator.operatorEmail}`
      );

      sendJson(res, 201, {
        success: true,
        operationId: result.operationId,
        loginId: result.loginId,
        uid: result.uid,
        tempPassword: result.tempPassword,
        auditRecorded: result.auditRecorded === true,
        mustChangePassword: true
      });
    } catch (error) {
      const accessDenied = String(error.message || '').startsWith('Access Denied:');

      const status = error instanceof BridgeError
        ? error.status
        : accessDenied
          ? 403
          : 500;

      const clientMessage = error instanceof BridgeError
        ? error.message
        : accessDenied
          ? 'Provisioning authorization failed.'
          : 'Provisioning could not be confirmed. Inspect the authorized Local Bridge terminal and operation status before retrying.';

      console.error(`[LOCAL BRIDGE] Provisioning request failed: ${error.message}`);

      if (!res.headersSent) {
        sendJson(res, status, {
          success: false,
          error: clientMessage
        });
      }
    }
  });

  server.on('clientError', (_error, socket) => {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });

  console.log('');
  console.log('FLMS LOCAL ADMIN BRIDGE READY');
  console.log(`Address:   http://${HOST}:${PORT}`);
  console.log(`Operator:  ${startupOperator.operatorEmail}`);
  console.log(`Project:   ${EXPECTED_PROJECT}`);
  console.log(`Database:  ${EXPECTED_DATABASE}`);
  console.log('Allowed web origin: https://paw0nkeshari.github.io');
  console.log('Keep this terminal open while using Admin Panel.');
  console.log('Press Ctrl+C to stop the Bridge.');
  console.log('');

  return server;
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startLocalBridge().catch((error) => {
    console.error('[LOCAL BRIDGE STARTUP FAILED]', error.message);
    process.exitCode = 1;
  });
}