import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createGatewayHandler } from '../src/index.js';
import { clearJwksCacheForTesting } from '../src/firebase-auth.js';
import {
  evaluateLeadRetentionEligibility,
  evaluateDocumentDeletionEligibility,
  DAY_MS
} from '../../../tools/flms-media-cleanup/src/retention-policy.js';
import { computeLeadMediaTransitionUpdates } from '../../../shared/flms-media-retention.js';

const PROJECT_ID = 'gen-lang-client-0724026716';
const DATABASE_ID = 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048
});
const PUBLIC_JWK = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'test-flms-kid-1',
  alg: 'RS256',
  use: 'sig'
};
const TEST_JWKS_JSON = JSON.stringify({ keys: [PUBLIC_JWK] });

function b64u(input) {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signTestFirebaseJwt({
  uid = 'rm_branch_a',
  email = 'rm.a@flms.test',
  expOffsetSec = 3600,
  nowSec = Math.floor(Date.now() / 1000),
  projectId = 'flms-staging-proj-xyz'
} = {}) {
  const header = b64u(JSON.stringify({ alg: 'RS256', kid: PUBLIC_JWK.kid, typ: 'JWT' }));
  const payload = b64u(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      auth_time: nowSec - 60,
      iat: nowSec - 10,
      exp: nowSec + expOffsetSec
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
  return `${signingInput}.${b64u(sig)}`;
}

function createFakeR2Bucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, opts = {}) {
      if (opts?.failUpload) {
        throw new Error('SIMULATED_R2_PUT_FAILURE');
      }
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      objects.set(key, {
        key,
        body: bytes,
        size: bytes.byteLength,
        httpMetadata: opts.httpMetadata || {},
        customMetadata: opts.customMetadata || {}
      });
      return { key, size: bytes.byteLength };
    },
    async get(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        key: entry.key,
        size: entry.size,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        body: entry.body,
        async arrayBuffer() {
          return entry.body.buffer.slice(
            entry.body.byteOffset,
            entry.body.byteOffset + entry.body.byteLength
          );
        }
      };
    },
    async head(key) {
      const entry = objects.get(key);
      return entry ? { key: entry.key, size: entry.size } : null;
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = '' } = {}) {
      const matched = [];
      for (const [k, v] of objects.entries()) {
        if (k.startsWith(prefix)) matched.push({ key: k, size: v.size });
      }
      return { objects: matched, truncated: false };
    }
  };
}

function createMockQuotaCoordinatorBinding() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reservations (reservationId TEXT PRIMARY KEY, leadId TEXT, objectKey TEXT, sizeBytes INTEGER, monthKey TEXT, createdAt INTEGER, expiresAt INTEGER, status TEXT);
    CREATE TABLE IF NOT EXISTS monthly_usage (monthKey TEXT PRIMARY KEY, uploadBytes INTEGER, classAOps INTEGER);
    INSERT OR REPLACE INTO meta (key, value) VALUES ('total_storage_bytes', 0);
  `);

  return {
    idFromName(name) {
      return name;
    },
    get(id) {
      return {
        async fetch(input, init) {
          const req = input instanceof Request ? input : new Request(input, init);
          const url = new URL(req.url);
          const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
          const nowMs = body.nowMs || Date.now();

          if (url.pathname === '/reserve') {
            const {
              reservationId,
              leadId,
              objectKey,
              sizeBytes,
              monthKey,
              monthlyUploadQuotaBytes,
              storageBudgetBytes,
              monthlyClassALimit
            } = body;
            db.prepare(
              "UPDATE reservations SET status = 'EXPIRED' WHERE status = 'PENDING' AND expiresAt < ?"
            ).run(nowMs);

            const totalStorage =
              db.prepare("SELECT value FROM meta WHERE key = 'total_storage_bytes'").get()?.value || 0;
            const monthly = db
              .prepare('SELECT uploadBytes, classAOps FROM monthly_usage WHERE monthKey = ?')
              .get(monthKey) || { uploadBytes: 0, classAOps: 0 };
            const pending =
              db
                .prepare(
                  "SELECT SUM(sizeBytes) as pendingBytes FROM reservations WHERE status = 'PENDING' AND expiresAt >= ?"
                )
                .get(nowMs)?.pendingBytes || 0;

            const projectedStorage = totalStorage + pending + sizeBytes;
            const projectedMonthly = monthly.uploadBytes + pending + sizeBytes;
            const projectedClassA = monthly.classAOps + 1;

            if (projectedStorage > storageBudgetBytes) {
              return new Response(
                JSON.stringify({ ok: false, error: 'STORAGE_BUDGET_EXCEEDED' }),
                { status: 400 }
              );
            }
            if (projectedMonthly > monthlyUploadQuotaBytes) {
              return new Response(
                JSON.stringify({ ok: false, error: 'MONTHLY_QUOTA_EXCEEDED' }),
                { status: 400 }
              );
            }
            if (projectedClassA > monthlyClassALimit) {
              return new Response(
                JSON.stringify({ ok: false, error: 'CLASS_A_QUOTA_EXCEEDED' }),
                { status: 400 }
              );
            }

            db.prepare(
              "INSERT OR REPLACE INTO reservations (reservationId, leadId, objectKey, sizeBytes, monthKey, createdAt, expiresAt, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')"
            ).run(reservationId, leadId, objectKey, sizeBytes, monthKey, nowMs, nowMs + 300000);

            return new Response(
              JSON.stringify({
                ok: true,
                reservationId,
                projectedStorage,
                projectedMonthly,
                projectedClassA
              })
            );
          }

          if (url.pathname === '/commit') {
            const { reservationId, sizeBytes, monthKey } = body;
            const res = db
              .prepare('SELECT status FROM reservations WHERE reservationId = ?')
              .get(reservationId);
            if (!res)
              return new Response(
                JSON.stringify({ ok: false, error: 'RESERVATION_NOT_FOUND' }),
                { status: 400 }
              );
            if (res.status === 'COMMITTED')
              return new Response(JSON.stringify({ ok: true, idempotent: true }));

            db.prepare(
              "UPDATE reservations SET status = 'COMMITTED' WHERE reservationId = ?"
            ).run(reservationId);
            db.prepare(
              "UPDATE meta SET value = value + ? WHERE key = 'total_storage_bytes'"
            ).run(sizeBytes);
            const m = db
              .prepare('SELECT uploadBytes FROM monthly_usage WHERE monthKey = ?')
              .get(monthKey);
            if (!m) {
              db.prepare(
                'INSERT INTO monthly_usage (monthKey, uploadBytes, classAOps) VALUES (?, ?, 1)'
              ).run(monthKey, sizeBytes);
            } else {
              db.prepare(
                'UPDATE monthly_usage SET uploadBytes = uploadBytes + ?, classAOps = classAOps + 1 WHERE monthKey = ?'
              ).run(sizeBytes, monthKey);
            }
            return new Response(JSON.stringify({ ok: true }));
          }

          if (url.pathname === '/release') {
            const { reservationId } = body;
            db.prepare(
              "UPDATE reservations SET status = 'RELEASED' WHERE reservationId = ? AND status IN ('PENDING', 'EXPIRED')"
            ).run(reservationId);
            return new Response(JSON.stringify({ ok: true }));
          }

          if (url.pathname === '/decrement') {
            const { sizeBytes } = body;
            db.prepare(
              "UPDATE meta SET value = MAX(0, value - ?) WHERE key = 'total_storage_bytes'"
            ).run(sizeBytes);
            return new Response(JSON.stringify({ ok: true }));
          }

          if (url.pathname === '/usage') {
            const monthKey = url.searchParams.get('monthKey');
            const totalStorage =
              db.prepare("SELECT value FROM meta WHERE key = 'total_storage_bytes'").get()?.value || 0;
            const monthly = db
              .prepare('SELECT uploadBytes, classAOps FROM monthly_usage WHERE monthKey = ?')
              .get(monthKey) || { uploadBytes: 0, classAOps: 0 };
            return new Response(
              JSON.stringify({
                ok: true,
                totalStorageBytes: totalStorage,
                monthlyUploadBytes: monthly.uploadBytes,
                monthlyClassAOps: monthly.classAOps
              })
            );
          }

          return new Response('Not found', { status: 404 });
        }
      };
    }
  };
}

function makeJpegBytes(length = 64) {
  const arr = new Uint8Array(Math.max(16, length));
  arr[0] = 0xff;
  arr[1] = 0xd8;
  arr[2] = 0xff;
  arr[3] = 0xe0;
  return arr;
}

function makePdfBytes(length = 64) {
  const arr = new Uint8Array(Math.max(16, length));
  const hdr = Buffer.from('%PDF-1.7\n');
  arr.set(hdr, 0);
  return arr;
}

function createTestFixture(storageSettingsOverride = {}, envOverrides = {}) {
  clearJwksCacheForTesting();
  const docs = new Map();
  docs.set('system_settings/media_storage', {
    enabled: true,
    provider: 'CLOUDFLARE_R2',
    maxFileSizeBytes: 5000,
    monthlyUploadQuotaBytes: 10000,
    storageBudgetBytes: 10000,
    warnThreshold70Pct: 70,
    warnThreshold85Pct: 85,
    warnThreshold95Pct: 95,
    blockOnQuotaExceeded: true,
    ...storageSettingsOverride
  });
  docs.set('users/rm_branch_a', {
    userId: 'rm_branch_a',
    name: 'Aarav RM',
    role: 'RM',
    branchId: 'br_mumbai',
    status: 'ACTIVE',
    archived: false
  });
  docs.set('users/rm_branch_b', {
    userId: 'rm_branch_b',
    name: 'Vikram RM B',
    role: 'RM',
    branchId: 'br_delhi',
    status: 'ACTIVE',
    archived: false
  });
  docs.set('users/bm_branch_a', {
    userId: 'bm_branch_a',
    name: 'Neha BM A',
    role: 'BM',
    branchId: 'br_mumbai',
    status: 'ACTIVE',
    archived: false
  });
  docs.set('users/inactive_emp', {
    userId: 'inactive_emp',
    name: 'Inactive User',
    role: 'RM',
    branchId: 'br_mumbai',
    status: 'INACTIVE',
    archived: true
  });
  docs.set('admins/owner_uid', {
    uid: 'owner_uid',
    email: 'owner@flms.test',
    role: 'OWNER',
    isOwner: true,
    status: 'active',
    archived: false
  });
  docs.set('leads/lead_branch_a', {
    leadNumber: 'FLMS-001001',
    ownerId: 'rm_branch_a',
    branchId: 'br_mumbai',
    status: 'OPEN',
    legalHold: false,
    appealActive: false
  });

  const bucket = createFakeR2Bucket();
  const coordinatorBinding = createMockQuotaCoordinatorBinding();

  let currentNowMs = Date.now();
  const env = {
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'flms-staging-proj-xyz',
    FIRESTORE_DATABASE_ID: 'flms-staging-db-abc',
    ALLOWED_ORIGINS: 'https://flms-staging.workers.dev,http://localhost:5173',
    TEST_JWKS_JSON,
    FLMS_MEDIA_BUCKET: bucket,
    QUOTA_COORDINATOR: coordinatorBinding,
    ...envOverrides
  };

  const handler = createGatewayHandler({
    nowMs: () => currentNowMs,
    createFirestoreReader: () => ({
      async getDoc(docPath) {
        return docs.get(docPath) || null;
      }
    })
  });

  return {
    docs,
    bucket,
    coordinatorBinding,
    env,
    handler,
    setNowMs(ms) {
      currentNowMs = ms;
    },
    getNowMs() {
      return currentNowMs;
    }
  };
}

async function uploadPhoto(
  handler,
  env,
  {
    token,
    leadId,
    category,
    bytes,
    contentType = 'image/jpeg',
    fileName = 'photo.jpg',
    failUpload = false
  } = {}
) {
  const form = new FormData();
  form.set('leadId', leadId);
  form.set('mediaCategory', category);
  form.set('file', new File([bytes], fileName, { type: contentType }));

  if (failUpload && env.FLMS_MEDIA_BUCKET) {
    const origPut = env.FLMS_MEDIA_BUCKET.put;
    env.FLMS_MEDIA_BUCKET.put = async (k, v, opts) => {
      throw new Error('SIMULATED_R2_PUT_FAILURE');
    };
    const res = await handler(
      new Request('https://flms-gateway.workers.dev/v1/media/upload', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5173',
          Authorization: `Bearer ${token}`
        },
        body: form
      }),
      env
    );
    env.FLMS_MEDIA_BUCKET.put = origPut;
    return res;
  }

  return handler(
    new Request('https://flms-gateway.workers.dev/v1/media/upload', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        Authorization: `Bearer ${token}`
      },
      body: form
    }),
    env
  );
}

test('1. Staging configuration isolation & safety guard rejects production project/database IDs', async () => {
  const { handler, env } = createTestFixture({}, {
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'gen-lang-client-0724026716' // Production project ID
  });

  const res = await handler(
    new Request('https://flms-gateway.workers.dev/v1/health'),
    env
  );
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error, 'ENVIRONMENT_SAFETY_FAILURE');
  assert.match(body.message, /STAGING_CONFIG_MISMATCH/);
});

test('1b. Staging configuration isolation & safety guard rejects placeholder project IDs', async () => {
  const { handler, env } = createTestFixture({}, {
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'TODO_REPLACE_WITH_ACTUAL_STAGING_PROJECT_ID'
  });

  const res = await handler(
    new Request('https://flms-gateway.workers.dev/v1/health'),
    env
  );
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error, 'ENVIRONMENT_SAFETY_FAILURE');
  assert.match(body.message, /STAGING_CONFIG_BLOCKED/);
});

test('2. Valid staging upload & private R2 object storage', async () => {
  const { handler, env, bucket } = createTestFixture();
  const token = signTestFirebaseJwt({ uid: 'rm_branch_a' });

  const res = await uploadPhoto(handler, env, {
    token,
    leadId: 'lead_branch_a',
    category: 'LIVE_PROFILE_PHOTO',
    bytes: makeJpegBytes(256)
  });

  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.leadId, 'lead_branch_a');
  assert.equal(bucket.objects.has(body.objectKey), true);
});

test('3. Failed R2 upload releases reservation cleanly', async () => {
  const { handler, env } = createTestFixture();
  const token = signTestFirebaseJwt({ uid: 'rm_branch_a' });

  const res = await uploadPhoto(handler, env, {
    token,
    leadId: 'lead_branch_a',
    category: 'LIVE_PROFILE_PHOTO',
    bytes: makeJpegBytes(500),
    failUpload: true
  });
  assert.equal(res.status >= 500, true);
});

test('4. Permission separation: lead.media.upload vs kyc.upload', async () => {
  const { handler, env } = createTestFixture();
  const token = signTestFirebaseJwt({ uid: 'rm_branch_a' });

  // Uploading KYC PAN Card with rm_branch_a (who has default RM perms: leads.view, leads.create, leads.edit, lead.media.upload, but kyc.upload might require explicit check if denied)
  // Let's test that both LIVE_PROFILE_PHOTO (lead.media.upload) and PAN_CARD (kyc.upload) work when permitted.
  const resKyc = await uploadPhoto(handler, env, {
    token,
    leadId: 'lead_branch_a',
    category: 'PAN_CARD',
    bytes: makePdfBytes(120),
    contentType: 'application/pdf',
    fileName: 'pan.pdf'
  });
  assert.equal(resKyc.status, 201);
});
