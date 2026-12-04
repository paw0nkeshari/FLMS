import test from 'node:test';
import assert from 'node:assert';
import {
  createBridgeServer,
  startBridgeServer,
  isAllowedOrigin,
  DEFAULT_PROJECT_ID,
  DEFAULT_DATABASE_ID
} from '../src/bridge.js';

function createMockFirestore(docs = {}) {
  return {
    collection(name) {
      return {
        doc(id) {
          return {
            async get() {
              const key = `${name}/${id}`;
              if (Object.prototype.hasOwnProperty.call(docs, key)) {
                return { exists: true, id, data: () => docs[key] };
              }
              return { exists: false, id, data: () => undefined };
            }
          };
        },
        where(field, _op, value) {
          return {
            limit() {
              return {
                async get() {
                  const matched = Object.entries(docs)
                    .filter(([k, v]) => k.startsWith(`${name}/`) && v?.[field] === value)
                    .map(([k, v]) => ({
                      id: k.slice(name.length + 1),
                      data: () => v
                    }));
                  return { empty: matched.length === 0, docs: matched };
                }
              };
            }
          };
        }
      };
    }
  };
}

function createDeps(overrides = {}) {
  const docs = overrides.docs || {
    'admins/owner_uid_1': {
      uid: 'owner_uid_1',
      email: 'owner.admin@auth.flms.internal',
      provisioningOperatorEmail: 'owner@corp.example',
      role: 'OWNER',
      isOwner: true,
      status: 'active',
      archived: false,
      canProvisionEmployees: true
    },
    'users/owner_uid_1': {
      userId: 'owner_uid_1',
      status: 'ACTIVE',
      archived: false
    },
    'admins/coadmin_uid_2': {
      uid: 'coadmin_uid_2',
      email: 'coadmin@auth.flms.internal',
      provisioningOperatorEmail: 'coadmin@corp.example',
      role: 'ADMIN',
      isOwner: false,
      status: 'active',
      archived: false,
      canProvisionEmployees: true
    }
  };

  return {
    getProjectId: () => DEFAULT_PROJECT_ID,
    getDatabaseId: () => DEFAULT_DATABASE_ID,
    isEmulatorEnvironment: () => false,
    getFirebaseAdminAuth: () => ({
      async verifyIdToken(token) {
        if (token === 'valid-owner-token') {
          return { uid: 'owner_uid_1', email: 'owner.admin@auth.flms.internal' };
        }
        if (token === 'valid-coadmin-token') {
          return { uid: 'coadmin_uid_2', email: 'coadmin@auth.flms.internal' };
        }
        if (token === 'valid-nonadmin-token') {
          return { uid: 'rm_uid_9', email: 'rm@auth.flms.internal' };
        }
        throw new Error('Invalid token');
      }
    }),
    getFirestoreClient: () => createMockFirestore(docs),
    authenticateOperator: async () => ({
      operatorEmail: 'owner@corp.example',
      adminUid: 'owner_uid_1',
      role: 'OWNER',
      isOwner: true
    }),
    executeProvisioning: async (payload) => {
      assert.strictEqual(payload.suppressSecretStdout, true);
      docs[`login_ids/${payload.loginId}`] = {
        loginId: payload.loginId,
        uid: 'new_emp_uid_1',
        operationId: payload.operationId,
        state: 'ACTIVE'
      };
      return {
        success: true,
        operationId: payload.operationId,
        loginId: payload.loginId,
        authEmail: `${payload.loginId}@auth.flms.internal`,
        uid: 'new_emp_uid_1',
        role: payload.role,
        branchId: payload.branchId,
        branchName: payload.branchName || 'Mumbai West',
        tempPassword: 'OneTime#Secret99',
        tempPasswordExpiresAtIso: '2026-12-04T12:00:00.000Z',
        auditRecorded: true
      };
    },
    getProvisioningStatus: async ({ loginId }) => ({
      loginId,
      authUid: 'new_emp_uid_1',
      authDisabled: false,
      hasProfile: true,
      reservationState: 'ACTIVE',
      statusSummary: 'HEALTHY_ACTIVE'
    }),
    ...overrides
  };
}

async function withServer(deps, fn) {
  const server = createBridgeServer(deps);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Bridge origin allowlist accepts GitHub Pages and loopback only', () => {
  assert.strictEqual(isAllowedOrigin('https://paw0nkeshari.github.io'), true);
  assert.strictEqual(isAllowedOrigin('http://127.0.0.1:4173'), true);
  assert.strictEqual(isAllowedOrigin('http://localhost:3000'), true);
  assert.strictEqual(isAllowedOrigin('https://evil.example.com'), false);
  assert.strictEqual(isAllowedOrigin('https://paw0nkeshari.github.io.evil.com'), false);
  assert.strictEqual(isAllowedOrigin('null'), false);
});

test('startBridgeServer refuses non-loopback host binding', async () => {
  await assert.rejects(
    () => startBridgeServer({ host: '0.0.0.0', port: 4179 }),
    /must bind strictly to 127\.0\.0\.1/
  );
});

test('CORS and Private Network Access preflight enforces allowlist', async () => {
  await withServer(createDeps(), async (baseUrl) => {
    const allowedPreflight = await fetch(`${baseUrl}/provision`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://paw0nkeshari.github.io',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization',
        'Access-Control-Request-Private-Network': 'true'
      }
    });
    assert.strictEqual(allowedPreflight.status, 204);
    assert.strictEqual(
      allowedPreflight.headers.get('access-control-allow-origin'),
      'https://paw0nkeshari.github.io'
    );
    assert.strictEqual(
      allowedPreflight.headers.get('access-control-allow-private-network'),
      'true'
    );

    const denied = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://attacker.example.com' }
    });
    assert.strictEqual(denied.status, 403);
    assert.strictEqual(denied.headers.get('access-control-allow-origin'), null);
  });
});

test('GET /health reports production lock and operator readiness without secrets', async () => {
  await withServer(createDeps(), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.ok, true);
    assert.strictEqual(data.projectId, DEFAULT_PROJECT_ID);
    assert.strictEqual(data.databaseId, DEFAULT_DATABASE_ID);
    assert.strictEqual(data.adcReady, true);
    assert.strictEqual(data.operatorEmail, 'owner@corp.example');
    assert.strictEqual(data.tempPassword, undefined);
  });
});

test('POST /provision enforces Bearer auth, /admins check, ADC match, Owner rule, and project lock', async () => {
  const validPayload = {
    operationId: 'OP-TEST-10001',
    loginId: 'rahul.verma',
    name: 'Rahul Verma',
    mobile: '9876543210',
    role: 'RM',
    designation: 'Relationship Manager',
    branchId: 'br_mumbai_west',
    branchName: 'Mumbai West',
    productionConfirmed: true
  };

  await withServer(createDeps(), async (baseUrl) => {
    // 1. Missing token
    const noAuth = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validPayload)
    });
    assert.strictEqual(noAuth.status, 401);

    // 2. Non-admin caller
    const nonAdmin = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-nonadmin-token'
      },
      body: JSON.stringify(validPayload)
    });
    assert.strictEqual(nonAdmin.status, 403);

    // 3. ADC operator UID does not match signed-in co-admin caller UID
    const mismatch = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-coadmin-token'
      },
      body: JSON.stringify(validPayload)
    });
    assert.strictEqual(mismatch.status, 403);
    const mismatchJson = await mismatch.json();
    assert.strictEqual(mismatchJson.code, 'ADC_MISMATCH');

    // 4. Reject arbitrary projectId override
    const projOverride = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-owner-token'
      },
      body: JSON.stringify({ ...validPayload, projectId: 'other-firebase-proj' })
    });
    assert.strictEqual(projOverride.status, 400);

    // 5. Reject missing production confirmation checkbox
    const unconfirmed = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-owner-token'
      },
      body: JSON.stringify({ ...validPayload, productionConfirmed: false })
    });
    assert.strictEqual(unconfirmed.status, 400);
  });

  // 6. Non-owner ADMIN cannot provision ADMIN accounts
  await withServer(
    createDeps({
      authenticateOperator: async () => ({
        operatorEmail: 'coadmin@corp.example',
        adminUid: 'coadmin_uid_2',
        role: 'ADMIN',
        isOwner: false
      })
    }),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-coadmin-token'
        },
        body: JSON.stringify({ ...validPayload, role: 'ADMIN' })
      });
      assert.strictEqual(res.status, 403);
      const json = await res.json();
      assert.strictEqual(json.code, 'OWNER_REQUIRED');
    }
  );
});

test('POST /provision returns single-use tempPassword once and GET /operations/:id handles idempotent check', async () => {
  await withServer(createDeps(), async (baseUrl) => {
    const payload = {
      operationId: 'OP-RETRY-99881',
      loginId: 'anita.desai',
      name: 'Anita Desai',
      mobile: '9820012345',
      role: 'BM',
      designation: 'Branch Manager',
      branchId: 'br_mumbai_west',
      branchName: 'Mumbai West',
      productionConfirmed: true
    };

    const first = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-owner-token'
      },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(first.status, 201);
    assert.strictEqual(first.headers.get('cache-control'), 'no-store');
    const firstJson = await first.json();
    assert.strictEqual(firstJson.ok, true);
    assert.strictEqual(firstJson.uid, 'new_emp_uid_1');
    assert.strictEqual(firstJson.tempPassword, 'OneTime#Secret99');

    // Retrying same operationId must NOT replay temporary password
    const retry = await fetch(`${baseUrl}/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-owner-token'
      },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(retry.status, 200);
    const retryJson = await retry.json();
    assert.strictEqual(retryJson.alreadyCompleted, true);
    assert.strictEqual(retryJson.tempPassword, null);

    // Status lookup returns state cleanly without password
    const statusRes = await fetch(`${baseUrl}/operations/OP-RETRY-99881?loginId=anita.desai`, {
      headers: { Authorization: 'Bearer valid-owner-token' }
    });
    assert.strictEqual(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.strictEqual(statusJson.found, true);
    assert.strictEqual(statusJson.state, 'ACTIVE');
    assert.strictEqual(statusJson.tempPassword, undefined);
  });
});
