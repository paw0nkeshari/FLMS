import test from 'node:test';
import assert from 'node:assert';
import {
  STAGING_LOCK_PATH,
  bootstrapStaging,
  sanitizeSecretOutput,
  atomicCreateDoc,
  updateVerifiedOperationRecord,
  acquireBootstrapLockAndCreateOperation,
  updateOwnedBootstrapLockStatus,
  releaseOwnedBootstrapLock,
  finalizeOperationAndReleaseOwnedLock,
  validateOperationRecordRead,
  classifyLoginReservationOwnership,
  classifyBootstrapRecordOwnership,
  isAccountFullyLinked,
  inspectAccountLinkage,
  inspectStagingRecovery,
  resolveStagingOperation,
  findUnresolvedOperations
} from '../src/bootstrap-staging.js';

function createMockFirestore(store = new Map(), hooks = {}) {
  let txQueue = Promise.resolve();

  return {
    projectId: 'flms-staging-2026',
    databaseId: '(default)',
    store,
    collection: (colName) => {
      const prefix = `${colName}/`;
      const matching = () =>
        Array.from(store.entries())
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, v]) => ({
            id: k.slice(prefix.length),
            path: k,
            exists: true,
            data: () => ({ ...v })
          }));

      return {
        where: (field, op, value) => ({
          get: async () => {
            if (hooks.onQuery) await hooks.onQuery(colName, field, op, value);
            const docs = matching().filter((d) => {
              const data = d.data();
              if (op === 'in' && Array.isArray(value)) return value.includes(data[field]);
              if (op === '==') return data[field] === value;
              return true;
            });
            return { empty: docs.length === 0, docs };
          }
        }),
        get: async () => {
          if (hooks.onQuery) await hooks.onQuery(colName);
          const docs = matching();
          return { empty: docs.length === 0, docs };
        }
      };
    },
    doc: (path) => ({
      id: path.split('/').pop(),
      path,
      get: async () => {
        if (hooks.onGet) await hooks.onGet(path);
        return {
          id: path.split('/').pop(),
          path,
          exists: store.has(path),
          data: () => (store.has(path) ? { ...store.get(path) } : null)
        };
      },
      set: async (data, options = {}) => {
        if (hooks.onSet) await hooks.onSet(path, data, options);
        if (options.merge && store.has(path)) {
          store.set(path, { ...store.get(path), ...data });
        } else {
          store.set(path, { ...data });
        }
      },
      create: async (data) => {
        if (hooks.onCreate) await hooks.onCreate(path, data);
        if (store.has(path)) {
          const err = new Error(`Document already exists: ${path}`);
          err.code = 6;
          throw err;
        }
        store.set(path, { ...data });
      },
      update: async (data) => {
        if (hooks.onUpdate) await hooks.onUpdate(path, data);
        if (!store.has(path)) {
          const err = new Error(`NOT_FOUND: No document to update: ${path}`);
          err.code = 5;
          throw err;
        }
        store.set(path, { ...store.get(path), ...data });
      },
      delete: async () => {
        if (hooks.onDelete) await hooks.onDelete(path);
        store.delete(path);
      }
    }),
    runTransaction: async (fn) => {
      if (hooks.onTransaction) await hooks.onTransaction();
      const prev = txQueue;
      let release;
      txQueue = new Promise((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const stagedWrites = [];
        const virtualExists = (path) => {
          let exists = store.has(path);
          for (const w of stagedWrites) {
            if (w.path !== path) continue;
            if (w.type === 'delete') exists = false;
            else exists = true;
          }
          return exists;
        };

        const tx = {
          get: async (ref) => {
            if (stagedWrites.length > 0) {
              throw new Error(
                'Firestore transactions require all reads to be executed before all writes.'
              );
            }
            if (hooks.onGet) await hooks.onGet(ref.path);
            return {
              id: ref.path.split('/').pop(),
              path: ref.path,
              exists: store.has(ref.path),
              data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : null)
            };
          },
          create: async (ref, data) => {
            if (hooks.onCreate) await hooks.onCreate(ref.path, data);
            if (virtualExists(ref.path)) {
              const err = new Error(`Document already exists: ${ref.path}`);
              err.code = 6;
              throw err;
            }
            stagedWrites.push({ type: 'create', path: ref.path, data: { ...data } });
          },
          set: async (ref, data, options = {}) => {
            if (hooks.onSet) await hooks.onSet(ref.path, data, options);
            stagedWrites.push({ type: 'set', path: ref.path, data: { ...data }, options });
          },
          update: async (ref, data) => {
            if (hooks.onUpdate) await hooks.onUpdate(ref.path, data);
            if (!virtualExists(ref.path)) {
              const err = new Error(`NOT_FOUND: No document to update: ${ref.path}`);
              err.code = 5;
              throw err;
            }
            stagedWrites.push({ type: 'update', path: ref.path, data: { ...data } });
          },
          delete: async (ref) => {
            if (hooks.onDelete) await hooks.onDelete(ref.path);
            stagedWrites.push({ type: 'delete', path: ref.path });
          }
        };

        const result = await fn(tx);

        // Apply all buffered writes atomically only after callback completes successfully
        for (const w of stagedWrites) {
          if (w.type === 'create') {
            store.set(w.path, { ...w.data });
          } else if (w.type === 'set') {
            if (w.options?.merge && store.has(w.path)) {
              store.set(w.path, { ...store.get(w.path), ...w.data });
            } else {
              store.set(w.path, { ...w.data });
            }
          } else if (w.type === 'update') {
            store.set(w.path, { ...store.get(w.path), ...w.data });
          } else if (w.type === 'delete') {
            store.delete(w.path);
          }
        }

        return result;
      } finally {
        release();
      }
    }
  };
}

function createMockAuth(initialUsers = new Map(), hooks = {}) {
  const byEmail = new Map();
  const byUid = new Map();

  for (const [key, user] of initialUsers.entries()) {
    const normalized = { disabled: false, ...user };
    if (normalized.email) byEmail.set(normalized.email, normalized);
    if (normalized.uid) byUid.set(normalized.uid, normalized);
    if (!normalized.email && key.includes('@')) byEmail.set(key, normalized);
  }

  return {
    app: { options: { projectId: 'flms-staging-2026' } },
    _byUid: byUid,
    _byEmail: byEmail,
    getUserByEmail: async (email) => {
      if (hooks.onGetUserByEmail) await hooks.onGetUserByEmail(email);
      if (byEmail.has(email)) return { ...byEmail.get(email) };
      const err = new Error('not found');
      err.code = 'auth/user-not-found';
      throw err;
    },
    getUser: async (uid) => {
      if (hooks.onGetUser) await hooks.onGetUser(uid);
      if (byUid.has(uid)) return { ...byUid.get(uid) };
      const err = new Error('user-not-found');
      err.code = 'auth/user-not-found';
      throw err;
    },
    createUser: async ({ email, displayName }) => {
      if (hooks.onCreateUser) await hooks.onCreateUser(email);
      const user = {
        uid: `uid_for_${email.split('@')[0]}`,
        email,
        displayName,
        disabled: false
      };
      byEmail.set(email, user);
      byUid.set(user.uid, user);
      return { ...user };
    },
    updateUser: async (uid, update) => {
      if (hooks.onUpdateUser) await hooks.onUpdateUser(uid, update);
      const existing = byUid.get(uid) || { uid };
      const updated = { ...existing, ...update };
      byUid.set(uid, updated);
      if (updated.email) byEmail.set(updated.email, updated);
      return { ...updated };
    }
  };
}

function makeDeps(auth, db, extra = {}) {
  return {
    auth,
    db,
    operatorEmail: 'owner@flms-staging.test',
    isInteractiveTty: true,
    isCi: false,
    ...extra
  };
}

async function withCleanEnv(overrides, fn) {
  const envKeys = [
    'FLMS_PROJECT_ID',
    'FLMS_DATABASE_ID',
    'FLMS_OPERATOR_EMAIL',
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'GOOGLE_CLOUD_PROJECT',
    'GCLOUD_PROJECT',
    'CI',
    'GITHUB_ACTIONS'
  ];
  const originals = {};
  for (const k of envKeys) {
    originals[k] = process.env[k];
  }

  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }

  try {
    return await fn();
  } finally {
    for (const k of envKeys) {
      if (originals[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = originals[k];
      }
    }
  }
}

function seedOperationRecord(store, operationId, extra = {}) {
  store.set(`staging_bootstrap_operations/${operationId}`, {
    operationId,
    projectId: 'flms-staging-2026',
    databaseId: '(default)',
    status: 'COMPLETED',
    resolved: true,
    ...extra
  });
}

function seedVerifiedOwner(
  store,
  usersMap,
  uid = 'owner_uid',
  operationId = 'bootstrap_op_seed_owner'
) {
  seedOperationRecord(store, operationId);
  usersMap.set('staging_owner@auth.flms.internal', {
    uid,
    email: 'staging_owner@auth.flms.internal',
    disabled: false
  });
  store.set(`staging_bootstrap_records/${uid}`, {
    trustedBootstrap: true,
    projectId: 'flms-staging-2026',
    uid,
    loginId: 'staging_owner',
    role: 'OWNER',
    branchId: 'br_mumbai',
    operationId
  });
  store.set(`admins/${uid}`, {
    uid,
    email: 'staging_owner@auth.flms.internal',
    loginId: 'staging_owner',
    isOwner: true,
    role: 'OWNER',
    status: 'active',
    archived: false,
    stagingBootstrap: true
  });
  store.set(`users/${uid}`, {
    userId: uid,
    email: 'staging_owner@auth.flms.internal',
    role: 'OWNER',
    loginId: 'staging_owner',
    branchId: 'br_mumbai',
    status: 'ACTIVE',
    archived: false,
    stagingBootstrap: true
  });
  store.set('login_ids/staging_owner', {
    loginId: 'staging_owner',
    uid,
    operationId,
    state: 'ACTIVE',
    stagingBootstrap: true
  });
}

// -----------------------------------------------------------------------------
// 1. Environment & Basic CLI Guards
// -----------------------------------------------------------------------------

test('Bootstrap rejects wrong project ID', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'wrong-project', FLMS_DATABASE_ID: '(default)' }, async () => {
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run']),
      /Project ID must be exactly "flms-staging-2026"/
    );
  });
});

test('Bootstrap rejects production project ID', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'gen-lang-client-0724026716', FLMS_DATABASE_ID: '(default)' }, async () => {
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run']),
      /Attempted staging bootstrap against production project ID/
    );
  });
});

test('Bootstrap rejects wrong database ID', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: 'ai-studio-android-flms-some-id' }, async () => {
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run']),
      /Database ID must be "\(default\)"/
    );
  });
});

test('Bootstrap rejects execution without confirmation flag', async () => {
  await withCleanEnv({
    FLMS_PROJECT_ID: 'flms-staging-2026',
    FLMS_DATABASE_ID: '(default)',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FLMS_OPERATOR_EMAIL: 'owner@flms-staging.test'
  }, async () => {
    await assert.rejects(
      async () => bootstrapStaging(['--execute']),
      /--execute requires mandatory exact project confirmation flag/
    );
  });
});

test('Dry-run performs zero writes', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    let writesAttempted = 0;
    const mockAuth = {
      app: { options: { projectId: 'flms-staging-2026' } },
      getUserByEmail: async () => {
        const err = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      },
      createUser: async () => {
        writesAttempted++;
        throw new Error('Auth writes forbidden in dry-run');
      }
    };
    const mockFirestore = {
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      collection: () => ({
        where: () => ({
          get: async () => ({ empty: true, docs: [] })
        }),
        get: async () => ({ empty: true, docs: [] })
      }),
      runTransaction: async () => {
        writesAttempted++;
        throw new Error('Transactions forbidden in dry-run');
      },
      doc: () => ({
        get: async () => ({ exists: false, data: () => null }),
        set: async () => {
          writesAttempted++;
          throw new Error('Firestore writes forbidden in dry-run');
        },
        create: async () => {
          writesAttempted++;
          throw new Error('Firestore writes forbidden in dry-run');
        },
        update: async () => {
          writesAttempted++;
          throw new Error('Firestore writes forbidden in dry-run');
        },
        delete: async () => {
          writesAttempted++;
          throw new Error('Firestore deletes forbidden in dry-run');
        }
      })
    };

    const deps = makeDeps(mockAuth, mockFirestore);

    const resDefault = await bootstrapStaging([], deps);
    assert.strictEqual(resDefault.dryRun, true);
    assert.strictEqual(writesAttempted, 0);

    const resExplicit = await bootstrapStaging(['--dry-run'], deps);
    assert.strictEqual(resExplicit.dryRun, true);
    assert.strictEqual(writesAttempted, 0);
  });
});

// -----------------------------------------------------------------------------
// 2. Fail-Closed Client Binding Validation (Missing, Ambiguous, Production)
// -----------------------------------------------------------------------------

test('Missing Auth project metadata is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const mockDb = createMockFirestore(new Map());
    const authNoApp = { getUserByEmail: async () => null };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(authNoApp, mockDb)),
      /Firebase Admin Auth client is missing bound project ID metadata/
    );

    const authEmptyApp = { app: { options: {} }, getUserByEmail: async () => null };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(authEmptyApp, mockDb)),
      /Firebase Admin Auth client is missing bound project ID metadata/
    );
  });
});

test('Missing Firestore project metadata is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const mockAuth = createMockAuth(new Map());
    const dbMissingProj = {
      databaseId: '(default)',
      doc: () => ({ get: async () => ({ exists: false }) })
    };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(mockAuth, dbMissingProj)),
      /Firestore client is missing bound project ID metadata/
    );
  });
});

test('Missing Firestore database metadata is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const mockAuth = createMockAuth(new Map());
    const dbMissingDbId = {
      projectId: 'flms-staging-2026',
      doc: () => ({ get: async () => ({ exists: false }) })
    };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(mockAuth, dbMissingDbId)),
      /Firestore client is missing bound database ID metadata/
    );
  });
});

test('An explicitly production-bound Auth client is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const prodAuth = {
      app: { options: { projectId: 'gen-lang-client-0724026716' } },
      getUserByEmail: async () => null
    };
    const goodDb = createMockFirestore(new Map());
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(prodAuth, goodDb)),
      /Firebase Admin Auth client is bound to project "gen-lang-client-0724026716", but staging requires "flms-staging-2026"/
    );
  });
});

test('An explicitly production-bound Firestore client is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const goodAuth = createMockAuth(new Map());
    const prodDbProj = {
      projectId: 'gen-lang-client-0724026716',
      databaseId: '(default)'
    };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(goodAuth, prodDbProj)),
      /Firestore client is bound to project "gen-lang-client-0724026716", but staging requires "flms-staging-2026"/
    );

    const prodDbNamed = {
      projectId: 'flms-staging-2026',
      databaseId: 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270'
    };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(goodAuth, prodDbNamed)),
      /Firestore client is bound to production database/
    );
  });
});

test('Ambiguous project or database client metadata is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const goodAuth = createMockAuth(new Map());
    const ambiguousDb = {
      projectId: 'flms-staging-2026',
      _settings: { projectId: 'gen-lang-client-0724026716' },
      databaseId: '(default)'
    };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(goodAuth, ambiguousDb)),
      /Ambiguous Firestore projectId metadata/
    );
  });
});

// -----------------------------------------------------------------------------
// 3. Safe Credential Presentation Guard (Non-Interactive / CI Aborts)
// -----------------------------------------------------------------------------

test('Execute mode aborts before creating accounts when safe interactive terminal is unavailable or in CI', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    let authCreateCalls = 0;
    const store = new Map();
    const mockAuth = createMockAuth(new Map(), {
      onCreateUser: () => { authCreateCalls++; }
    });
    const mockDb = createMockFirestore(store);

    await assert.rejects(
      async () =>
        bootstrapStaging(
          ['--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(mockAuth, mockDb, { isInteractiveTty: false, isCi: false })
        ),
      /Safe interactive TTY terminal is unavailable/
    );
    assert.strictEqual(authCreateCalls, 0);
    assert.strictEqual(store.size, 0);

    await assert.rejects(
      async () =>
        bootstrapStaging(
          ['--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(mockAuth, mockDb, { isInteractiveTty: true, isCi: true })
        ),
      /Automated CI environment detected/
    );
    assert.strictEqual(authCreateCalls, 0);
    assert.strictEqual(store.size, 0);
  });
});

// -----------------------------------------------------------------------------
// 4. Strict Atomic Document & Verified Operation Record Creation
// -----------------------------------------------------------------------------

test('Atomic helper rejects a document reference without create()', async () => {
  const dummyDoc = { path: 'dummy/doc', set: async () => {} };
  await assert.rejects(
    async () => atomicCreateDoc(dummyDoc, { test: 123 }),
    /does not support atomic create\(\)/
  );
});

test('Atomic creation never calls set() as a fallback', async () => {
  let setCalled = false;
  const dummyDoc = {
    path: 'dummy/doc',
    set: async () => { setCalled = true; }
  };
  await assert.rejects(
    async () => atomicCreateDoc(dummyDoc, { test: 123 }),
    /Silent downgrade to set\(\) is strictly forbidden/
  );
  assert.strictEqual(setCalled, false);
});

test('Operation records use crypto.randomUUID and reject overwrite or missing update()', async () => {
  const dummyOpRef = {
    path: 'staging_bootstrap_operations/op1',
    get: async () => ({ exists: true, data: () => ({ operationId: 'op1', projectId: 'flms-staging-2026' }) }),
    set: async () => {}
  };
  await assert.rejects(
    async () => updateVerifiedOperationRecord(dummyOpRef, 'op1', { status: 'COMPLETED' }),
    /does not support verified update\(\)/
  );

  const store = new Map();
  store.set('staging_bootstrap_operations/op_foreign', {
    operationId: 'op_foreign',
    projectId: 'flms-staging-2026',
    status: 'COMPLETED'
  });
  const db = createMockFirestore(store);

  await assert.rejects(
    async () =>
      updateVerifiedOperationRecord(
        db.doc('staging_bootstrap_operations/op_foreign'),
        'op_different',
        { status: 'FAILED' }
      ),
    /failed provenance verification/
  );
  assert.strictEqual(store.get('staging_bootstrap_operations/op_foreign').status, 'COMPLETED');

  // Matching operationId and projectId with missing databaseId and available update() MUST reject without modifying document
  const missingDbStore = new Map();
  const initialMissingDbDoc = {
    operationId: 'op_missing_db',
    projectId: 'flms-staging-2026',
    status: 'IN_PROGRESS',
    step: 'INITIAL'
  };
  missingDbStore.set('staging_bootstrap_operations/op_missing_db', { ...initialMissingDbDoc });
  let updateCalled = false;
  const missingDb = createMockFirestore(missingDbStore, {
    onUpdate: () => {
      updateCalled = true;
    }
  });
  await assert.rejects(
    async () =>
      updateVerifiedOperationRecord(
        missingDb.doc('staging_bootstrap_operations/op_missing_db'),
        'op_missing_db',
        { status: 'COMPLETED', step: 'OVERWRITTEN' }
      ),
    /failed provenance verification/
  );
  assert.strictEqual(updateCalled, false);
  assert.deepStrictEqual(missingDbStore.get('staging_bootstrap_operations/op_missing_db'), initialMissingDbDoc);
});

test('Existing bootstrap, admin, user and login-ID documents are never overwritten', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const existingUserData = {
      userId: 'mock_owner_uid',
      name: 'Pre-existing Unrelated Profile',
      role: 'UNAUTHORIZED_ROLE'
    };
    store.set('users/mock_owner_uid', existingUserData);

    const mockAuth = createMockAuth(new Map());
    mockAuth.createUser = async ({ email, displayName }) => {
      const user = { uid: 'mock_owner_uid', email, displayName, disabled: false };
      mockAuth._byUid.set(user.uid, user);
      mockAuth._byEmail.set(email, user);
      return user;
    };

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Atomic creation of user profile "mock_owner_uid" failed: Document already exists/
    );

    assert.deepStrictEqual(store.get('users/mock_owner_uid'), existingUserData);
  });
});

// -----------------------------------------------------------------------------
// 5. Prevent Login-ID Reservation Overwrite
// -----------------------------------------------------------------------------

test('Existing login-ID mapping to another UID is rejected before creating Auth account and mapping remains unchanged', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const initialLoginDoc = {
      loginId: 'staging_owner',
      uid: 'other_foreign_uid_999',
      state: 'ACTIVE',
      updatedAt: '2026-01-01T00:00:00.000Z'
    };
    store.set('login_ids/staging_owner', initialLoginDoc);

    let authCreateCalled = false;
    const mockAuth = createMockAuth(new Map(), {
      onCreateUser: () => { authCreateCalled = true; }
    });
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Login ID "staging_owner" already exists in Firestore/
    );

    assert.strictEqual(authCreateCalled, false);
    assert.deepStrictEqual(store.get('login_ids/staging_owner'), initialLoginDoc);
  });
});

test('Existing employee login-ID mapping to another UID is rejected before creating Auth account and mapping remains unchanged', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');

    const foreignMapping = { loginId: 'rm_mumbai_1', uid: 'foreign_agent_777', state: 'ACTIVE' };
    store.set('login_ids/rm_mumbai_1', foreignMapping);

    const createdEmployeeEmails = [];
    const mockAuth = createMockAuth(users, {
      onCreateUser: (email) => createdEmployeeEmails.push(email)
    });

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Login ID "rm_mumbai_1" already exists in Firestore/
    );

    assert.strictEqual(createdEmployeeEmails.length, 0);
    assert.deepStrictEqual(store.get('login_ids/rm_mumbai_1'), foreignMapping);
  });
});

test('Atomic creation conflict on login-ID reservation prevents overwriting another UID mapping and aborts safely', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const disabledUids = [];
    let deleteCalled = false;

    const mockAuth = createMockAuth(new Map(), {
      onUpdateUser: (uid, update) => {
        if (update.disabled) disabledUids.push(uid);
      }
    });
    mockAuth.createUser = async ({ email, displayName }) => {
      const user = { uid: 'race_owner_uid', email, displayName, disabled: false };
      mockAuth._byUid.set(user.uid, user);
      mockAuth._byEmail.set(email, user);
      return user;
    };
    mockAuth.deleteUser = async () => {
      deleteCalled = true;
    };

    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'login_ids/staging_owner') {
          const err = new Error('Document already exists: login_ids/staging_owner');
          err.code = 6;
          throw err;
        }
      }
    });

    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Atomic creation of login ID reservation "staging_owner" failed/
    );

    assert.strictEqual(disabledUids.includes('race_owner_uid'), true);
    assert.strictEqual(deleteCalled, false);
  });
});

// -----------------------------------------------------------------------------
// 6. Auth & Profile Verification (LINKED / INCOMPLETE / UNKNOWN)
// -----------------------------------------------------------------------------

test('Auth account UID/email mismatch is rejected and not classified as LINKED', async () => {
  const store = new Map();
  const users = new Map();
  seedVerifiedOwner(store, users, 'owner_uid');

  // Case A: Auth returns a different UID
  const authUidMismatch = {
    ...createMockAuth(users),
    getUser: async () => ({
      uid: 'different_uid_999',
      email: 'staging_owner@auth.flms.internal',
      disabled: false
    })
  };
  const db = createMockFirestore(store);
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', authUidMismatch, db, 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );

  // Case B: Auth returns wrong email
  const authEmailMismatch = {
    ...createMockAuth(users),
    getUser: async () => ({
      uid: 'owner_uid',
      email: 'someone_else@auth.flms.internal',
      disabled: false
    })
  };
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', authEmailMismatch, db, 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );
});

test('Disabled Auth accounts are not classified as LINKED', async () => {
  const store = new Map();
  const users = new Map();
  seedVerifiedOwner(store, users, 'owner_uid');
  users.get('staging_owner@auth.flms.internal').disabled = true;

  const mockAuth = createMockAuth(users);
  const mockDb = createMockFirestore(store);

  const status = await isAccountFullyLinked(
    'owner_uid',
    mockAuth,
    mockDb,
    'OWNER',
    'staging_owner',
    'br_mumbai'
  );
  assert.strictEqual(status, 'INCOMPLETE');

  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /Existing Owner Auth account \(owner_uid\) cannot be verified/
    );
  });
});

test('Non-ACTIVE or archived profiles are not classified as LINKED', async () => {
  const store = new Map();
  const users = new Map();
  seedVerifiedOwner(store, users, 'owner_uid');
  const mockAuth = createMockAuth(users);
  const mockDb = createMockFirestore(store);

  // Non-active admin status
  store.get('admins/owner_uid').status = 'inactive';
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', mockAuth, mockDb, 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );

  // Archived admin
  store.get('admins/owner_uid').status = 'active';
  store.get('admins/owner_uid').archived = true;
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', mockAuth, mockDb, 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );

  // Non-ACTIVE employee profile
  seedOperationRecord(store, 'bootstrap_op_seed_emp');
  store.set('staging_bootstrap_records/emp_uid', {
    trustedBootstrap: true,
    projectId: 'flms-staging-2026',
    uid: 'emp_uid',
    loginId: 'rm_mumbai_1',
    role: 'RM',
    branchId: 'br_mumbai',
    operationId: 'bootstrap_op_seed_emp'
  });
  store.set('users/emp_uid', {
    userId: 'emp_uid',
    loginId: 'rm_mumbai_1',
    role: 'RM',
    email: 'rm_mumbai_1@auth.flms.internal',
    branchId: 'br_mumbai',
    status: 'SUSPENDED',
    archived: false,
    stagingBootstrap: true
  });
  store.set('login_ids/rm_mumbai_1', {
    loginId: 'rm_mumbai_1',
    uid: 'emp_uid',
    operationId: 'bootstrap_op_seed_emp',
    state: 'ACTIVE',
    stagingBootstrap: true
  });
  const empUsers = new Map([
    ['rm_mumbai_1@auth.flms.internal', { uid: 'emp_uid', email: 'rm_mumbai_1@auth.flms.internal', disabled: false }]
  ]);
  const empAuth = createMockAuth(empUsers);
  assert.strictEqual(
    await isAccountFullyLinked('emp_uid', empAuth, mockDb, 'RM', 'rm_mumbai_1', 'br_mumbai'),
    'INCOMPLETE'
  );

  // Archived employee profile
  store.get('users/emp_uid').status = 'ACTIVE';
  store.get('users/emp_uid').archived = true;
  assert.strictEqual(
    await isAccountFullyLinked('emp_uid', empAuth, mockDb, 'RM', 'rm_mumbai_1', 'br_mumbai'),
    'INCOMPLETE'
  );
});

test('An Auth verification read error produces UNKNOWN and UNKNOWN accounts are never disabled', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const disabledUids = [];
    let simulateAuthReadError = false;

    const mockAuth = createMockAuth(new Map(), {
      onGetUser: (uid) => {
        if (simulateAuthReadError && uid === 'uid_for_rm_mumbai_1') {
          throw new Error('SIMULATED_AUTH_NETWORK_TIMEOUT');
        }
      },
      onUpdateUser: (uid, update) => {
        if (update.disabled) disabledUids.push(uid);
      }
    });

    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'users/uid_for_rm_delhi_1') {
          simulateAuthReadError = true;
          throw new Error('SIMULATED_DELHI_RM_WRITE_FAILURE');
        }
      }
    });

    // Direct unit check for UNKNOWN from Auth read error
    const unitAuthErr = {
      getUser: async () => {
        throw new Error('PERMISSION_DENIED_AUTH');
      }
    };
    assert.strictEqual(
      await isAccountFullyLinked('uid_for_rm_mumbai_1', unitAuthErr, mockDb, 'RM', 'rm_mumbai_1', 'br_mumbai'),
      'UNKNOWN'
    );

    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /SIMULATED_DELHI_RM_WRITE_FAILURE/
    );

    assert.strictEqual(disabledUids.includes('uid_for_rm_mumbai_1'), false);
    assert.strictEqual(disabledUids.includes('uid_for_rm_delhi_1'), true);

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.deepStrictEqual(opData.verificationFailedUids, ['uid_for_rm_mumbai_1']);
  });
});

test('A Firestore verification read error produces UNKNOWN and does not disable a possibly complete account', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const disabledUids = [];
    let simulatingReadError = false;

    const mockAuth = createMockAuth(new Map(), {
      onUpdateUser: (uid, update) => {
        if (update.disabled) disabledUids.push(uid);
      }
    });

    const mockDb = createMockFirestore(store, {
      onGet: (path) => {
        if (simulatingReadError && path.includes('uid_for_rm_mumbai_1')) {
          throw new Error('SIMULATED_TRANSIENT_FIRESTORE_READ_NETWORK_ERROR');
        }
      },
      onCreate: (path) => {
        if (path === 'users/uid_for_rm_delhi_1') {
          simulatingReadError = true;
          throw new Error('SIMULATED_DELHI_RM_WRITE_FAILURE');
        }
      }
    });

    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /SIMULATED_DELHI_RM_WRITE_FAILURE/
    );

    assert.strictEqual(disabledUids.includes('uid_for_rm_mumbai_1'), false);
    assert.strictEqual(disabledUids.includes('uid_for_rm_delhi_1'), true);

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    assert.strictEqual(opEntries.length > 0, true);
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.deepStrictEqual(opData.verificationFailedUids, ['uid_for_rm_mumbai_1']);
    assert.deepStrictEqual(opData.disabledUids, ['uid_for_rm_delhi_1']);
  });
});

// -----------------------------------------------------------------------------
// 7. Partial Failure Recovery Across Every Individual Provisioning Stage
// -----------------------------------------------------------------------------

test('Every incomplete provisioning stage is tracked accurately with orphaned reservations and bootstrap records', async () => {
  const stageScenarios = [
    {
      name: 'Owner login_ids reservation failure',
      failPath: 'login_ids/staging_owner',
      expectedStage: 'OWNER_PROVISIONING',
      expectedStep: 'OWNER_LOGIN_ID_RESERVATION',
      expectedReached: 'AUTH_ACCOUNT_CREATED',
      expectOrphanLogin: false,
      expectIncompleteBootstrap: false
    },
    {
      name: 'Owner staging_bootstrap_records failure',
      failPath: 'staging_bootstrap_records/uid_for_staging_owner',
      expectedStage: 'OWNER_PROVISIONING',
      expectedStep: 'OWNER_BOOTSTRAP_RECORD',
      expectedReached: 'LOGIN_ID_RESERVED',
      expectOrphanLogin: true,
      expectIncompleteBootstrap: false
    },
    {
      name: 'Owner admins profile failure',
      failPath: 'admins/uid_for_staging_owner',
      expectedStage: 'OWNER_PROVISIONING',
      expectedStep: 'OWNER_ADMIN_PROFILE',
      expectedReached: 'BOOTSTRAP_RECORD_CREATED',
      expectOrphanLogin: true,
      expectIncompleteBootstrap: true
    },
    {
      name: 'Owner users profile failure',
      failPath: 'users/uid_for_staging_owner',
      expectedStage: 'OWNER_PROVISIONING',
      expectedStep: 'OWNER_USER_PROFILE',
      expectedReached: 'ADMIN_PROFILE_CREATED',
      expectOrphanLogin: true,
      expectIncompleteBootstrap: true
    },
    {
      name: 'Employee login_ids reservation failure',
      failPath: 'login_ids/rm_mumbai_1',
      expectedStage: 'EMPLOYEE_PROVISIONING',
      expectedStep: 'EMPLOYEE_LOGIN_ID_RESERVATION:rm_mumbai_1',
      expectedReached: 'AUTH_ACCOUNT_CREATED',
      expectOrphanLogin: false,
      expectIncompleteBootstrap: false
    },
    {
      name: 'Employee staging_bootstrap_records failure',
      failPath: 'staging_bootstrap_records/uid_for_rm_mumbai_1',
      expectedStage: 'EMPLOYEE_PROVISIONING',
      expectedStep: 'EMPLOYEE_BOOTSTRAP_RECORD:rm_mumbai_1',
      expectedReached: 'LOGIN_ID_RESERVED',
      expectOrphanLogin: true,
      expectIncompleteBootstrap: false
    },
    {
      name: 'Employee users profile failure',
      failPath: 'users/uid_for_rm_mumbai_1',
      expectedStage: 'EMPLOYEE_PROVISIONING',
      expectedStep: 'EMPLOYEE_USER_PROFILE:rm_mumbai_1',
      expectedReached: 'BOOTSTRAP_RECORD_CREATED',
      expectOrphanLogin: true,
      expectIncompleteBootstrap: true
    }
  ];

  for (const scenario of stageScenarios) {
    await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
      const store = new Map();
      const mockAuth = createMockAuth(new Map());
      const mockDb = createMockFirestore(store, {
        onCreate: (path) => {
          if (path === scenario.failPath) {
            throw new Error(`SIMULATED_FAIL_${scenario.failPath}`);
          }
        }
      });

      await assert.rejects(
        async () =>
          bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
        new RegExp(`SIMULATED_FAIL_${scenario.failPath.replace('/', '\\/')}`)
      );

      const opEntries = Array.from(store.entries()).filter(([k]) =>
        k.startsWith('staging_bootstrap_operations/')
      );
      assert.strictEqual(opEntries.length, 1, scenario.name);
      const opData = opEntries[0][1];
      assert.strictEqual(opData.status, 'RECOVERY_REQUIRED', scenario.name);
      assert.strictEqual(opData.failedStage, scenario.expectedStage, scenario.name);
      assert.strictEqual(opData.failedStep, scenario.expectedStep, scenario.name);

      const lastAccountStage = opData.accountStages[opData.accountStages.length - 1];
      assert.strictEqual(lastAccountStage.reachedStage, scenario.expectedReached, scenario.name);
      assert.strictEqual(lastAccountStage.verificationStatus, 'INCOMPLETE', scenario.name);
      assert.strictEqual(
        opData.orphanedLoginReservations.length > 0,
        scenario.expectOrphanLogin,
        scenario.name
      );
      assert.strictEqual(
        opData.incompleteBootstrapRecords.length > 0,
        scenario.expectIncompleteBootstrap,
        scenario.name
      );
    });
  }
});

test('Partial failure recovery: disables only incomplete new account and keeps fully linked Owner and first employee enabled', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const disabledUids = [];
    let deleteCalled = false;
    const store = new Map();

    const mockAuth = createMockAuth(new Map(), {
      onUpdateUser: (uid, update) => {
        if (update.disabled) disabledUids.push(uid);
      }
    });
    mockAuth.deleteUser = async () => {
      deleteCalled = true;
    };

    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'users/uid_for_rm_delhi_1') {
          throw new Error('SIMULATED_DELHI_RM_WRITE_FAILURE');
        }
      }
    });

    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /SIMULATED_DELHI_RM_WRITE_FAILURE/
    );

    assert.strictEqual(disabledUids.includes('uid_for_rm_delhi_1'), true);
    assert.strictEqual(disabledUids.includes('uid_for_staging_owner'), false);
    assert.strictEqual(disabledUids.includes('uid_for_rm_mumbai_1'), false);
    assert.strictEqual(deleteCalled, false);

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    assert.strictEqual(opEntries.length > 0, true);
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.strictEqual(opData.failedStage, 'EMPLOYEE_PROVISIONING');
    assert.deepStrictEqual(opData.disabledUids, ['uid_for_rm_delhi_1']);
    assert.deepStrictEqual(opData.disableFailedUids, []);
    assert.deepStrictEqual(opData.verificationFailedUids, []);
    assert.strictEqual(opData.completedUids.includes('uid_for_staging_owner'), true);
    assert.strictEqual(opData.completedUids.includes('uid_for_rm_mumbai_1'), true);
  });
});

test('Interrupted operations are not silently resumed or overwritten, and explicit recovery commands inspect and resolve cleanly', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockAuth = createMockAuth(new Map());
    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'users/uid_for_rm_delhi_1' && !store.has('allow_delhi_retry')) {
          throw new Error('SIMULATED_INTERRUPTION');
        }
      }
    });

    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /SIMULATED_INTERRUPTION/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    const [opPath, opData] = opEntries[0];
    const opId = opData.operationId;
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');

    // Orphaned login_ids/rm_delhi_1 & incomplete staging_bootstrap_records/uid_for_rm_delhi_1 exist
    assert.strictEqual(store.has('login_ids/rm_delhi_1'), true);
    assert.strictEqual(store.has('staging_bootstrap_records/uid_for_rm_delhi_1'), true);

    // Normal bootstrap retry (even dry-run) MUST abort safely while unresolved operation exists
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(mockAuth, mockDb)),
      /Unresolved partial staging bootstrap operation\(s\) detected/
    );
    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /Unresolved partial staging bootstrap operation\(s\) detected/
    );

    // Original interrupted operation doc must remain intact and NOT overwritten
    assert.strictEqual(store.get(opPath).status, 'RECOVERY_REQUIRED');

    // Explicit read-only recovery inspection reports unresolved operation and incomplete rm_delhi_1
    const inspection = await inspectStagingRecovery(['--inspect-recovery'], makeDeps(mockAuth, mockDb));
    assert.strictEqual(inspection.readOnly, true);
    assert.strictEqual(inspection.unresolvedOperations.length, 1);
    const delhiInspect = inspection.accountInspections.find((a) => a.loginId === 'rm_delhi_1');
    assert.strictEqual(delhiInspect.status, 'INCOMPLETE');

    // Resolving BEFORE cleaning up orphaned login_ids/bootstrap record must abort safely
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', opId, '--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(mockAuth, mockDb)
        ),
      /Cannot mark operation .* resolved because unresolved state remains/
    );

    // Simulate operator manual remediation (completing/removing orphaned docs while keeping disabled Auth)
    store.delete('login_ids/rm_delhi_1');
    store.delete('staging_bootstrap_records/uid_for_rm_delhi_1');

    const resolved = await resolveStagingOperation(
      ['--resolve-operation', '--operation-id', opId, '--execute', '--confirm-project', 'flms-staging-2026'],
      makeDeps(mockAuth, mockDb)
    );
    assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.get(opPath).status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.get(opPath).resolved, true);
  });
});

test('Failed account disabling is tracked in disableFailedUids', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockAuth = createMockAuth(new Map(), {
      onUpdateUser: () => {
        throw new Error('SIMULATED_AUTH_UPDATE_NETWORK_ERROR');
      }
    });
    mockAuth.createUser = async ({ email, displayName }) => {
      const user = { uid: 'failing_owner_uid', email, displayName, disabled: false };
      mockAuth._byUid.set(user.uid, user);
      mockAuth._byEmail.set(email, user);
      return user;
    };

    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (
          !path.startsWith('branches/') &&
          !path.startsWith('staging_bootstrap_operations/') &&
          !path.startsWith('staging_bootstrap_locks/')
        ) {
          throw new Error('SIMULATED_RESERVATION_FAILURE');
        }
      }
    });

    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /SIMULATED_RESERVATION_FAILURE/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    const savedOp = opEntries[0][1];
    assert.ok(savedOp);
    assert.strictEqual(savedOp.status, 'RECOVERY_REQUIRED');
    assert.deepStrictEqual(savedOp.disabledUids, []);
    assert.deepStrictEqual(savedOp.disableFailedUids, ['failing_owner_uid']);
  });
});

test('Recovery: auth.updateUser is unavailable, account is tracked in disableFailedUids, not falsely reported as disabled', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockAuth = createMockAuth(new Map());
    delete mockAuth.updateUser;
    mockAuth.createUser = async ({ email, displayName }) => {
      const user = { uid: 'no_update_user_uid', email, displayName, disabled: false };
      mockAuth._byUid.set(user.uid, user);
      mockAuth._byEmail.set(email, user);
      return user;
    };

    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (
          !path.startsWith('branches/') &&
          !path.startsWith('staging_bootstrap_operations/') &&
          !path.startsWith('staging_bootstrap_locks/')
        ) {
          throw new Error('SIMULATED_CREATE_FAILURE');
        }
      }
    });

    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /SIMULATED_CREATE_FAILURE/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    const savedOp = opEntries[0][1];
    assert.ok(savedOp);
    assert.strictEqual(savedOp.status, 'RECOVERY_REQUIRED');
    assert.deepStrictEqual(savedOp.disabledUids, []);
    assert.deepStrictEqual(savedOp.disableFailedUids, ['no_update_user_uid']);
  });
});

test('Credentials for fully linked accounts are displayed during partial-failure recovery and never for incomplete or unverified accounts', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));

    try {
      const mockAuth = createMockAuth(new Map());
      const mockDb = createMockFirestore(store, {
        onCreate: (path) => {
          if (path === 'users/uid_for_rm_delhi_1') {
            throw new Error('SIMULATED_DELHI_RM_WRITE_FAILURE');
          }
        }
      });

      const deps = makeDeps(mockAuth, mockDb);

      await assert.rejects(
        async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
        /SIMULATED_DELHI_RM_WRITE_FAILURE/
      );

      const allLogs = logs.join('\n');
      assert.ok(allLogs.includes('[RECOVERY] SENSITIVE TEMPORARY CREDENTIALS FOR COMPLETED ACCOUNTS'));
      assert.ok(allLogs.includes('Login ID:   staging_owner'));
      assert.ok(allLogs.includes('Login ID:   rm_mumbai_1'));
      assert.strictEqual(allLogs.includes('Login ID:   rm_delhi_1'), false);
    } finally {
      console.log = origLog;
    }
  });
});

test('Failure during branch provisioning records FAILED operation state without unlinked accounts', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockDb = createMockFirestore(store, {
      onGet: (path) => {
        if (path === 'branches/br_mumbai') throw new Error('SIMULATED_BRANCH_QUERY_ERROR');
      }
    });

    const deps = makeDeps(createMockAuth(new Map()), mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /SIMULATED_BRANCH_QUERY_ERROR/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    assert.strictEqual(opEntries.length > 0, true);
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'FAILED');
    assert.strictEqual(opData.failedStage, 'BRANCH_PROVISIONING');
    assert.deepStrictEqual(opData.disabledUids, []);
    assert.deepStrictEqual(opData.disableFailedUids, []);
  });
});

// -----------------------------------------------------------------------------
// 8. Branch Provenance & Protection
// -----------------------------------------------------------------------------

test('Branch provenance: rejects branch with missing projectId', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    store.set('branches/br_mumbai', {
      branchId: 'br_mumbai',
      name: 'Mumbai Staging Branch',
      region: 'West',
      stagingBootstrap: true
    });

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(createMockAuth(new Map()), mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Branch "br_mumbai" already exists and does not match staging bootstrap provenance/
    );
  });
});

test('Branch provenance: rejects branch with wrong projectId', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    store.set('branches/br_mumbai', {
      branchId: 'br_mumbai',
      name: 'Mumbai Staging Branch',
      region: 'West',
      stagingBootstrap: true,
      projectId: 'foreign-project'
    });

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(createMockAuth(new Map()), mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Branch "br_mumbai" already exists and does not match staging bootstrap provenance/
    );
  });
});

test('Branch provenance: rejects branch with wrong branchId, name, or region', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    store.set('branches/br_mumbai', {
      branchId: 'br_mumbai',
      name: 'Mumbai Wrong Branch Name',
      region: 'West',
      stagingBootstrap: true,
      projectId: 'flms-staging-2026'
    });

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(createMockAuth(new Map()), mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Branch "br_mumbai" already exists and does not match staging bootstrap provenance/
    );
  });
});

test('Branch provenance: atomic creation conflict on branch does not overwrite existing document', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'branches/br_mumbai') {
          const err = new Error('Document already exists: branches/br_mumbai');
          err.code = 6;
          throw err;
        }
      }
    });

    const deps = makeDeps(createMockAuth(new Map()), mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Atomic creation of branch "br_mumbai" failed/
    );
  });
});

// -----------------------------------------------------------------------------
// 9. Existing Account Provenance & Owner Verification
// -----------------------------------------------------------------------------

test('Existing unrelated Owner account is never promoted', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const users = new Map([
      ['staging_owner@auth.flms.internal', { uid: 'foreign_unrelated_owner_uid', email: 'staging_owner@auth.flms.internal', disabled: false }]
    ]);
    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(new Map());
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing Owner Auth account .* cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Existing Owner verification rejects wrong Owner branch ID', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');
    store.get('staging_bootstrap_records/owner_uid').branchId = 'br_delhi';

    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing Owner Auth account .* cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Existing Owner verification rejects wrong admin login ID', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');
    store.get('admins/owner_uid').loginId = 'wrong_login_id';

    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing Owner Auth account .* cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Existing Owner verification rejects missing stagingBootstrap marker in admin document', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');
    delete store.get('admins/owner_uid').stagingBootstrap;

    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing Owner Auth account .* cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Existing unrelated employee profile is never overwritten', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');

    users.set('rm_mumbai_1@auth.flms.internal', {
      uid: 'emp_uid',
      email: 'rm_mumbai_1@auth.flms.internal',
      disabled: false
    });
    seedOperationRecord(store, 'bootstrap_op_seed_emp');
    store.set('staging_bootstrap_records/emp_uid', {
      trustedBootstrap: true,
      projectId: 'flms-staging-2026',
      uid: 'emp_uid',
      loginId: 'rm_mumbai_1',
      role: 'CPA',
      branchId: 'br_mumbai',
      operationId: 'bootstrap_op_seed_emp'
    });
    store.set('users/emp_uid', {
      userId: 'emp_uid',
      email: 'rm_mumbai_1@auth.flms.internal',
      loginId: 'rm_mumbai_1',
      role: 'CPA',
      branchId: 'br_mumbai',
      status: 'ACTIVE',
      archived: false,
      stagingBootstrap: true
    });
    store.set('login_ids/rm_mumbai_1', {
      loginId: 'rm_mumbai_1',
      uid: 'emp_uid',
      operationId: 'bootstrap_op_seed_emp',
      state: 'ACTIVE',
      stagingBootstrap: true
    });

    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing employee Auth account for "rm_mumbai_1" .* cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Orphan accounts are rejected and error matches security assertion', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const users = new Map([
      ['staging_owner@auth.flms.internal', { uid: 'orphan_owner_uid', email: 'staging_owner@auth.flms.internal', disabled: false }]
    ]);
    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(new Map());
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Existing Owner Auth account \(orphan_owner_uid\) cannot be verified as a trusted staging bootstrap account/
    );
  });
});

test('Existing Owner or employee with missing or mismatched login_ids mapping is rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const users = new Map();
    seedVerifiedOwner(store, users, 'owner_uid');
    store.delete('login_ids/staging_owner');

    const mockAuth = createMockAuth(users);
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Missing or mismatched bootstrap provenance, admin document, user profile, or login_ids mapping/
    );
  });
});

// -----------------------------------------------------------------------------
// 10. Client Binding Safety Check (Existing Combined Check)
// -----------------------------------------------------------------------------

test('The actual Firebase Admin SDK project binding cannot silently differ from the validated staging project', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const badAuth = {
      app: { options: { projectId: 'gen-lang-client-0724026716' } },
      getUserByEmail: async () => null
    };
    const goodDb = { projectId: 'flms-staging-2026', databaseId: '(default)' };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(badAuth, goodDb)),
      /Firebase Admin Auth client is bound to project "gen-lang-client-0724026716", but staging requires "flms-staging-2026"/
    );

    const goodAuth = {
      app: { options: { projectId: 'flms-staging-2026' } },
      getUserByEmail: async () => null
    };
    const badDbProj = { projectId: 'wrong-firestore-project', databaseId: '(default)' };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(goodAuth, badDbProj)),
      /Firestore client is bound to project "wrong-firestore-project", but staging requires "flms-staging-2026"/
    );

    const badDbNamed = { projectId: 'flms-staging-2026', databaseId: 'ai-studio-named-db' };
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(goodAuth, badDbNamed)),
      /Firestore client is bound to database "ai-studio-named-db", but staging requires "\(default\)"/
    );
  });
});

// -----------------------------------------------------------------------------
// 11. Complete End-to-End Success, Idempotency & Zero Password Persisted
// -----------------------------------------------------------------------------

test('Successful execution verifies all Auth and Firestore records, uses UUID operation IDs, stores zero plaintext passwords, and retry is idempotent', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const firestoreData = new Map();
    let authCreateCalls = 0;

    const mockAuth = createMockAuth(new Map(), {
      onCreateUser: () => { authCreateCalls++; }
    });
    const mockDb = createMockFirestore(firestoreData);
    const deps = makeDeps(mockAuth, mockDb);

    // First run provisions all accounts
    const firstRun = await bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps);
    assert.strictEqual(firstRun.dryRun, false);
    assert.strictEqual(firstRun.newlyCreatedCount, 3);
    assert.strictEqual(authCreateCalls, 3);
    assert.match(
      firstRun.operationId,
      /^bootstrap_op_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    // Verify all Firestore records are created with correct provenance and schemas
    assert.strictEqual(firestoreData.has('admins/uid_for_staging_owner'), true);
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').isOwner, true);
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').role, 'OWNER');
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').status, 'active');
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').archived, false);
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').email, 'staging_owner@auth.flms.internal');
    assert.strictEqual(firestoreData.get('admins/uid_for_staging_owner').stagingBootstrap, true);

    assert.strictEqual(firestoreData.has('users/uid_for_staging_owner'), true);
    assert.strictEqual(firestoreData.get('users/uid_for_staging_owner').status, 'ACTIVE');
    assert.strictEqual(firestoreData.get('users/uid_for_staging_owner').archived, false);
    assert.strictEqual(firestoreData.get('users/uid_for_staging_owner').mustChangePassword, true);
    assert.strictEqual(firestoreData.get('users/uid_for_staging_owner').stagingBootstrap, true);
    assert.ok(firestoreData.get('users/uid_for_staging_owner').tempPasswordExpiresAt);

    assert.strictEqual(firestoreData.has('login_ids/staging_owner'), true);
    assert.strictEqual(firestoreData.get('login_ids/staging_owner').state, 'ACTIVE');
    assert.strictEqual(firestoreData.get('login_ids/staging_owner').stagingBootstrap, true);
    assert.strictEqual(firestoreData.get('login_ids/staging_owner').uid, 'uid_for_staging_owner');

    assert.strictEqual(firestoreData.has('branches/br_mumbai'), true);
    assert.strictEqual(firestoreData.get('branches/br_mumbai').stagingBootstrap, true);
    assert.strictEqual(firestoreData.get('branches/br_mumbai').projectId, 'flms-staging-2026');

    assert.strictEqual(firestoreData.has('branches/br_delhi'), true);
    assert.strictEqual(firestoreData.get('branches/br_delhi').stagingBootstrap, true);
    assert.strictEqual(firestoreData.get('branches/br_delhi').projectId, 'flms-staging-2026');

    assert.strictEqual(firestoreData.has('users/uid_for_rm_mumbai_1'), true);
    assert.strictEqual(firestoreData.get('users/uid_for_rm_mumbai_1').role, 'RM');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_mumbai_1').branchId, 'br_mumbai');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_mumbai_1').status, 'ACTIVE');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_mumbai_1').archived, false);
    assert.strictEqual(firestoreData.get('users/uid_for_rm_mumbai_1').stagingBootstrap, true);

    assert.strictEqual(firestoreData.has('users/uid_for_rm_delhi_1'), true);
    assert.strictEqual(firestoreData.get('users/uid_for_rm_delhi_1').role, 'RM');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_delhi_1').branchId, 'br_delhi');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_delhi_1').status, 'ACTIVE');
    assert.strictEqual(firestoreData.get('users/uid_for_rm_delhi_1').archived, false);
    assert.strictEqual(firestoreData.get('users/uid_for_rm_delhi_1').stagingBootstrap, true);

    // Verify operation status is COMPLETED
    const opEntries = Array.from(firestoreData.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    assert.strictEqual(opEntries.length, 1);
    assert.strictEqual(opEntries[0][1].status, 'COMPLETED');

    // Verify zero passwords are stored across all Firestore documents
    for (const [docPath, docData] of firestoreData.entries()) {
      assert.strictEqual(docData.password, undefined, `Password must not be stored in ${docPath}`);
      assert.strictEqual(docData.tempPassword, undefined, `Temp password must not be stored in ${docPath}`);
      assert.strictEqual(JSON.stringify(docData).includes('Temp Pass'), false);
    }

    // Complete retry: verifies existing provenance, creates 0 new accounts, does not duplicate
    const secondRun = await bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps);
    assert.strictEqual(secondRun.dryRun, false);
    assert.strictEqual(secondRun.newlyCreatedCount, 0);
    assert.strictEqual(authCreateCalls, 3);
    assert.strictEqual(firestoreData.has(STAGING_LOCK_PATH), false);
  });
});

// -----------------------------------------------------------------------------
// 12. Same Staging App Binding & Fail-Closed Operation Queries
// -----------------------------------------------------------------------------

test('Auth and Firestore clients from different App instances are rejected', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const appA = { name: 'flms-staging-2026', options: { projectId: 'flms-staging-2026' } };
    const appB = { name: 'other-staging-app', options: { projectId: 'flms-staging-2026' } };

    const auth = { ...createMockAuth(new Map()), app: appA };
    const db = { ...createMockFirestore(new Map()), app: appB };

    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(auth, db)),
      /Auth and Firestore clients must belong to the same staging Firebase Admin App/
    );
  });
});

test('findUnresolvedOperations fails closed when collection() is missing or query throws', async () => {
  await assert.rejects(
    async () => findUnresolvedOperations({ projectId: 'flms-staging-2026', databaseId: '(default)' }),
    /does not support collection\(\) queries/
  );

  const brokenDb = {
    projectId: 'flms-staging-2026',
    databaseId: '(default)',
    collection: () => ({
      where: () => ({
        get: async () => {
          throw new Error('SIMULATED_FIRESTORE_INDEX_OR_NETWORK_ERROR');
        }
      })
    })
  };
  await assert.rejects(
    async () => findUnresolvedOperations(brokenDb),
    /SIMULATED_FIRESTORE_INDEX_OR_NETWORK_ERROR/
  );

  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const mockAuth = createMockAuth(new Map());
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(mockAuth, brokenDb)),
      /SIMULATED_FIRESTORE_INDEX_OR_NETWORK_ERROR/
    );
  });
});

// -----------------------------------------------------------------------------
// 13. Login-ID & Bootstrap Artifact Ownership Classification
// -----------------------------------------------------------------------------

test('Distinguishes OWNED_INCOMPLETE, FOREIGN_CONFLICT, MISSING, and UNKNOWN for artifacts and validates operation provenance', async () => {
  const opId = 'bootstrap_op_current';
  const store = new Map();
  seedOperationRecord(store, opId);

  store.set('login_ids/rm_mumbai_1', {
    loginId: 'rm_mumbai_1',
    uid: 'other_employee_uid',
    operationId: 'other_op',
    state: 'ACTIVE',
    stagingBootstrap: true
  });
  store.set('staging_bootstrap_records/uid_for_rm_mumbai_1', {
    trustedBootstrap: true,
    projectId: 'flms-staging-2026',
    uid: 'uid_for_rm_mumbai_1',
    loginId: 'rm_mumbai_1',
    role: 'RM',
    branchId: 'br_mumbai',
    operationId: opId
  });

  const db = createMockFirestore(store);
  const users = new Map([
    ['rm_mumbai_1@auth.flms.internal', { uid: 'uid_for_rm_mumbai_1', email: 'rm_mumbai_1@auth.flms.internal', disabled: false }]
  ]);
  const auth = createMockAuth(users);

  const linkage = await inspectAccountLinkage(
    'uid_for_rm_mumbai_1',
    auth,
    db,
    'RM',
    'rm_mumbai_1',
    'br_mumbai',
    opId
  );

  assert.strictEqual(linkage.status, 'INCOMPLETE');
  assert.strictEqual(linkage.loginReservationStatus, 'FOREIGN_CONFLICT');
  assert.strictEqual(linkage.bootstrapRecordStatus, 'OWNED_INCOMPLETE');
  assert.strictEqual(linkage.hasOrphanedLoginReservation, false);
  assert.strictEqual(linkage.hasIncompleteBootstrapRecord, true);
  assert.strictEqual(linkage.foreignConflicts.length, 1);
  assert.strictEqual(linkage.foreignConflicts[0].path, 'login_ids/rm_mumbai_1');

  assert.strictEqual(classifyLoginReservationOwnership({ ok: false, error: 'net' }, 'u1', 'rm_mumbai_1').status, 'UNKNOWN');
  assert.strictEqual(classifyLoginReservationOwnership({ ok: true, snap: { exists: false } }, 'u1', 'rm_mumbai_1').status, 'MISSING');
  assert.strictEqual(classifyBootstrapRecordOwnership({ ok: false, error: 'net' }, 'u1', 'rm_mumbai_1', 'RM', 'br_mumbai').status, 'UNKNOWN');
  assert.strictEqual(classifyBootstrapRecordOwnership({ ok: true, snap: { exists: false } }, 'u1', 'rm_mumbai_1', 'RM', 'br_mumbai').status, 'MISSING');

  // Non-empty operationId without operationRead must NOT prove ownership
  const unverifiedLoginRead = {
    ok: true,
    snap: { exists: true, data: () => ({ loginId: 'rm_mumbai_1', uid: 'u1', operationId: 'op_1', stagingBootstrap: true }) }
  };
  assert.strictEqual(classifyLoginReservationOwnership(unverifiedLoginRead, 'u1', 'rm_mumbai_1', 'op_1').status, 'UNKNOWN');

  // Missing or foreign operation record produces FOREIGN_CONFLICT
  const missingOpRead = { ok: true, snap: { exists: false } };
  assert.strictEqual(
    classifyLoginReservationOwnership(unverifiedLoginRead, 'u1', 'rm_mumbai_1', 'op_1', missingOpRead).status,
    'FOREIGN_CONFLICT'
  );
  const foreignOpRead = {
    ok: true,
    snap: {
      id: 'op_1',
      exists: true,
      data: () => ({ operationId: 'op_1', projectId: 'gen-lang-client-0724026716', databaseId: '(default)' })
    }
  };
  assert.strictEqual(
    classifyLoginReservationOwnership(unverifiedLoginRead, 'u1', 'rm_mumbai_1', 'op_1', foreignOpRead).status,
    'FOREIGN_CONFLICT'
  );
});

test('Operation provenance validation rejects missing, mismatched, and foreign operation records and requires matching verified provenance for LINKED', async () => {
  // 1. Valid seeded owner is LINKED
  const validStore = new Map();
  const validUsers = new Map();
  seedVerifiedOwner(validStore, validUsers, 'owner_uid', 'op_valid_owner');
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', createMockAuth(validUsers), createMockFirestore(validStore), 'OWNER', 'staging_owner', 'br_mumbai'),
    'LINKED'
  );

  // 2. Missing operation record -> INCOMPLETE + FOREIGN_CONFLICT (never LINKED)
  const missingOpStore = new Map(validStore);
  missingOpStore.delete('staging_bootstrap_operations/op_valid_owner');
  const missingLink = await inspectAccountLinkage(
    'owner_uid',
    createMockAuth(validUsers),
    createMockFirestore(missingOpStore),
    'OWNER',
    'staging_owner',
    'br_mumbai'
  );
  assert.strictEqual(missingLink.status, 'INCOMPLETE');
  assert.strictEqual(missingLink.loginReservationStatus, 'FOREIGN_CONFLICT');
  assert.strictEqual(missingLink.bootstrapRecordStatus, 'FOREIGN_CONFLICT');

  // 3. Mismatched operationId between login_ids and staging_bootstrap_records -> INCOMPLETE
  const mismatchStore = new Map(validStore);
  seedOperationRecord(mismatchStore, 'op_other_valid');
  mismatchStore.set('login_ids/staging_owner', {
    ...mismatchStore.get('login_ids/staging_owner'),
    operationId: 'op_other_valid'
  });
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', createMockAuth(validUsers), createMockFirestore(mismatchStore), 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );

  // 4. Foreign projectId / wrong databaseId in operation record -> INCOMPLETE + FOREIGN_CONFLICT
  const foreignProjStore = new Map(validStore);
  foreignProjStore.set('staging_bootstrap_operations/op_valid_owner', {
    operationId: 'op_valid_owner',
    projectId: 'gen-lang-client-0724026716',
    databaseId: '(default)',
    status: 'COMPLETED'
  });
  const foreignProjLink = await inspectAccountLinkage(
    'owner_uid',
    createMockAuth(validUsers),
    createMockFirestore(foreignProjStore),
    'OWNER',
    'staging_owner',
    'br_mumbai'
  );
  assert.strictEqual(foreignProjLink.status, 'INCOMPLETE');
  assert.strictEqual(foreignProjLink.loginReservationStatus, 'FOREIGN_CONFLICT');
  assert.strictEqual(foreignProjLink.bootstrapRecordStatus, 'FOREIGN_CONFLICT');

  const wrongDbStore = new Map(validStore);
  wrongDbStore.set('staging_bootstrap_operations/op_valid_owner', {
    operationId: 'op_valid_owner',
    projectId: 'flms-staging-2026',
    databaseId: 'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270',
    status: 'COMPLETED'
  });
  assert.strictEqual(
    await isAccountFullyLinked('owner_uid', createMockAuth(validUsers), createMockFirestore(wrongDbStore), 'OWNER', 'staging_owner', 'br_mumbai'),
    'INCOMPLETE'
  );
  assert.strictEqual(
    validateOperationRecordRead(
      { ok: true, snap: { id: 'op_x', exists: true, data: () => ({ operationId: 'op_x', projectId: 'flms-staging-2026', databaseId: '(default)' }) } },
      'op_x'
    ).status,
    'VALID'
  );
});

test('Foreign login_ids conflict during partial failure is never classified as an owned orphan or deleted during recovery', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const foreignLoginDoc = {
      loginId: 'rm_mumbai_1',
      uid: 'existing_other_employee_uid',
      operationId: 'prior_legit_op',
      state: 'ACTIVE',
      stagingBootstrap: true
    };
    let foreignRaceInjected = false;

    const mockAuth = createMockAuth(new Map());
    const mockDb = createMockFirestore(store, {
      onCreate: (path) => {
        if (path === 'login_ids/rm_mumbai_1' && !foreignRaceInjected) {
          foreignRaceInjected = true;
          store.set('login_ids/rm_mumbai_1', foreignLoginDoc);
        }
      }
    });

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /Atomic creation of login ID reservation "rm_mumbai_1" failed/
    );

    // Foreign doc must remain completely untouched
    assert.deepStrictEqual(store.get('login_ids/rm_mumbai_1'), foreignLoginDoc);

    const opEntries = Array.from(store.entries()).filter(([k]) => k.startsWith('staging_bootstrap_operations/'));
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.strictEqual(opData.orphanedLoginReservations.length, 0);
    assert.strictEqual(opData.foreignConflictArtifacts.some((f) => f.path === 'login_ids/rm_mumbai_1'), true);

    // Resolution succeeds after disabling incomplete UID without demanding deletion of foreign login_ids/rm_mumbai_1
    const resolved = await resolveStagingOperation(
      [
        '--resolve-operation',
        '--operation-id',
        opData.operationId,
        '--execute',
        '--confirm-project',
        'flms-staging-2026'
      ],
      makeDeps(mockAuth, mockDb)
    );
    assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
    assert.deepStrictEqual(store.get('login_ids/rm_mumbai_1'), foreignLoginDoc);
    assert.strictEqual(resolved.preservedForeignConflicts.some((f) => f.path === 'login_ids/rm_mumbai_1'), true);
  });
});

// -----------------------------------------------------------------------------
// 14. Auth Creation Response-Loss & Follow-Up Lookup Failure Handling
// -----------------------------------------------------------------------------

test('Auth createUser failure with confirmed absence records CONFIRMED_ABSENT and allows clean retry', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    let failFirstCreate = true;
    const mockAuth = createMockAuth(new Map(), {
      onCreateUser: (email) => {
        if (failFirstCreate && email === 'rm_delhi_1@auth.flms.internal') {
          failFirstCreate = false;
          throw new Error('SIMULATED_RPC_CONNECTION_RESET_BEFORE_CREATE');
        }
      }
    });
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /CONFIRMED_ABSENT/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) => k.startsWith('staging_bootstrap_operations/'));
    const firstOp = opEntries[0][1];
    assert.strictEqual(firstOp.status, 'FAILED');
    assert.strictEqual(firstOp.requiresManualRecovery, false);
    assert.strictEqual(firstOp.ambiguousAuthCreations.length, 1);
    assert.strictEqual(firstOp.ambiguousAuthCreations[0].outcome, 'CONFIRMED_ABSENT');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);

    // Retry cleanly completes provisioning of remaining rm_delhi_1 without recreating Owner / rm_mumbai_1
    const retryRes = await bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps);
    assert.strictEqual(retryRes.newlyCreatedCount, 1);
  });
});

test('Auth createUser response loss finding an existing account treats it as EXISTS_AFTER_CREATE_FAILURE, retains lock, never deletes, and blocks retry', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    let deleteCalled = false;
    const mockAuth = createMockAuth(new Map());
    mockAuth.deleteUser = async () => {
      deleteCalled = true;
    };
    const origCreateUser = mockAuth.createUser;
    mockAuth.createUser = async (payload) => {
      await origCreateUser(payload);
      if (payload.email === 'rm_mumbai_1@auth.flms.internal') {
        throw new Error('SIMULATED_TIMEOUT_AFTER_AUTH_COMMIT');
      }
      return {
        uid: `uid_for_${payload.email.split('@')[0]}`,
        email: payload.email,
        displayName: payload.displayName,
        disabled: false
      };
    };

    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /EXISTS_AFTER_CREATE_FAILURE/
    );

    assert.strictEqual(deleteCalled, false);
    assert.strictEqual(store.has('users/uid_for_rm_mumbai_1'), false);
    assert.strictEqual(store.has('login_ids/rm_mumbai_1'), false);
    assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    assert.strictEqual(store.get(STAGING_LOCK_PATH).status, 'RECOVERY_REQUIRED');

    const opEntries = Array.from(store.entries()).filter(([k]) => k.startsWith('staging_bootstrap_operations/'));
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.strictEqual(opData.ambiguousAuthCreations[0].outcome, 'EXISTS_AFTER_CREATE_FAILURE');
    assert.strictEqual(opData.ambiguousAuthCreations[0].uid, 'uid_for_rm_mumbai_1');

    // Normal retry MUST remain blocked while ambiguous account exists unresolved
    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /Staging bootstrap lock .* is currently held|Unresolved partial staging bootstrap operation/
    );

    // Resolving while ambiguous Auth account is still ENABLED must fail
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', opData.operationId, '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /Ambiguous Auth account uid_for_rm_mumbai_1 \(rm_mumbai_1\) still exists and is ENABLED/
    );

    // Once operator disables ambiguous account, resolution succeeds cleanly
    await mockAuth.updateUser('uid_for_rm_mumbai_1', { disabled: true });
    const resolved = await resolveStagingOperation(
      ['--resolve-operation', '--operation-id', opData.operationId, '--execute', '--confirm-project', 'flms-staging-2026'],
      deps
    );
    assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
  });
});

test('Auth createUser failure followed by lookup error records UNKNOWN_AMBIGUOUS, retains lock, and blocks retry and resolution', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    let failLookupAfterCreate = false;
    const mockAuth = createMockAuth(new Map(), {
      onCreateUser: (email) => {
        if (email === 'staging_owner@auth.flms.internal') {
          failLookupAfterCreate = true;
          throw new Error('SIMULATED_CREATE_TRANSPORT_ERROR');
        }
      },
      onGetUserByEmail: (email) => {
        if (failLookupAfterCreate && email === 'staging_owner@auth.flms.internal') {
          throw new Error('SIMULATED_FOLLOWUP_LOOKUP_FAILURE');
        }
      }
    });
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      /UNKNOWN_AMBIGUOUS/
    );

    const opEntries = Array.from(store.entries()).filter(([k]) => k.startsWith('staging_bootstrap_operations/'));
    const opData = opEntries[0][1];
    assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
    assert.strictEqual(opData.ambiguousAuthCreations[0].outcome, 'UNKNOWN_AMBIGUOUS');
    assert.strictEqual(store.get(STAGING_LOCK_PATH).status, 'RECOVERY_REQUIRED');

    // Inspect recovery must handle Auth read failure gracefully (status UNKNOWN, zero writes)
    const inspection = await inspectStagingRecovery(['--inspect-recovery'], deps);
    assert.strictEqual(inspection.readOnly, true);
    assert.strictEqual(inspection.lockState.status, 'LOCKED');
    assert.strictEqual(inspection.accountInspections.find((a) => a.loginId === 'staging_owner').status, 'UNKNOWN');

    // Resolution must abort while follow-up lookup still fails
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', opData.operationId, '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /Ambiguous Auth lookup for "staging_owner" is still UNKNOWN/
    );
  });
});

// -----------------------------------------------------------------------------
// 15. Credential Redaction Across Nested Errors & Output
// -----------------------------------------------------------------------------

test('Generated temporary passwords are redacted from error messages, nested causes, persisted operation records, and rethrown errors', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    let capturedPassword = null;
    const errorLogs = [];
    const origError = console.error;
    console.error = (...args) => errorLogs.push(args.join(' '));

    try {
      const mockAuth = createMockAuth(new Map());
      mockAuth.createUser = async ({ email, password }) => {
        if (email === 'staging_owner@auth.flms.internal') {
          capturedPassword = password;
          const cause = new Error(`Nested cause leaked password=${password}`);
          const err = new Error(`Create user failed with password=${password}`, { cause });
          throw err;
        }
        return { uid: 'u', email };
      };
      mockAuth.getUserByEmail = async () => {
        const err = new Error('not found');
        err.code = 'auth/user-not-found';
        throw err;
      };

      const mockDb = createMockFirestore(store);
      let caughtErr = null;
      try {
        await bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb));
      } catch (e) {
        caughtErr = e;
      }

      assert.ok(caughtErr);
      assert.ok(capturedPassword && capturedPassword.length >= 14);
      assert.strictEqual(caughtErr.message.includes(capturedPassword), false);
      assert.strictEqual(caughtErr.cause === undefined || !String(caughtErr.cause).includes(capturedPassword), true);
      assert.strictEqual(errorLogs.join('\n').includes(capturedPassword), false);

      const opEntries = Array.from(store.entries()).filter(([k]) => k.startsWith('staging_bootstrap_operations/'));
      assert.strictEqual(JSON.stringify(opEntries[0][1]).includes(capturedPassword), false);
      assert.ok(opEntries[0][1].error.includes('[REDACTED]'));
      assert.strictEqual(sanitizeSecretOutput(`secret ${capturedPassword}`, [capturedPassword]), 'secret [REDACTED]');
    } finally {
      console.error = origError;
    }
  });
});

// -----------------------------------------------------------------------------
// 16. Single-Operation Lock Contention, Ownership, No Stale Takeover & Strict Resolution
// -----------------------------------------------------------------------------

test('Concurrent bootstrap executions serialize via transaction lock and second execution aborts before provisioning', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockAuth = createMockAuth(new Map());
    const mockDb = createMockFirestore(store, {
      onCreate: async (path) => {
        if (path === 'branches/br_mumbai') {
          await new Promise((r) => setTimeout(r, 25));
        }
      }
    });
    const deps = makeDeps(mockAuth, mockDb);

    const results = await Promise.allSettled([
      bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps),
      bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], deps)
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    assert.strictEqual(fulfilled.length, 1);
    assert.strictEqual(rejected.length, 1);
    assert.match(rejected[0].reason.message, /Staging bootstrap lock .* is (already|currently) held/);
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
  });
});

test('Lock ownership verification prevents foreign update or release and stale locks are never auto-taken over', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockDb = createMockFirestore(store);
    const mockAuth = createMockAuth(new Map());

    // Seed an old "stale" lock from 2020
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'op_stale_2020',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS',
      acquiredAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z'
    });

    // Must never auto-steal regardless of age (both dry-run and execute must abort)
    await assert.rejects(
      async () => bootstrapStaging(['--dry-run'], makeDeps(mockAuth, mockDb)),
      /Staging bootstrap lock .* is currently held by operation "op_stale_2020"/
    );
    await assert.rejects(
      async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /Staging bootstrap lock .* is currently held by operation "op_stale_2020"/
    );
    assert.strictEqual(store.get(STAGING_LOCK_PATH).operationId, 'op_stale_2020');

    // Foreign operation cannot update or release op_stale_2020's lock
    await assert.rejects(
      async () => updateOwnedBootstrapLockStatus(mockDb, 'op_foreign', 'COMPLETED'),
      /Lock ownership verification failed/
    );
    await assert.rejects(
      async () => releaseOwnedBootstrapLock(mockDb, 'op_foreign'),
      /Lock ownership mismatch/
    );
    assert.strictEqual(store.has(STAGING_LOCK_PATH), true);

    // Owner cannot acquire second concurrent lock cleanly either
    await assert.rejects(
      async () =>
        acquireBootstrapLockAndCreateOperation(mockDb, {
          operationId: 'op_new',
          operatorEmail: 'owner@flms-staging.test',
          stage: 'INIT',
          step: 'LOCK'
        }),
      /already held/
    );

    // Valid owner CAN update and release lock
    await updateOwnedBootstrapLockStatus(mockDb, 'op_stale_2020', 'RECOVERY_REQUIRED');
    assert.strictEqual(store.get(STAGING_LOCK_PATH).status, 'RECOVERY_REQUIRED');
    await releaseOwnedBootstrapLock(mockDb, 'op_stale_2020');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
  });
});

test('Manual recovery validates metadata and IN_PROGRESS Case A (missing/insufficient progress metadata rejected) and Case B (never-started IN_PROGRESS resolved only when clean and lock-owned)', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const mockAuth = createMockAuth(new Map());
    const mockDb = createMockFirestore(store);
    const deps = makeDeps(mockAuth, mockDb);

    // 1. Missing or wrong databaseId rejected
    store.set('staging_bootstrap_operations/op_bad_db', {
      operationId: 'op_bad_db',
      projectId: 'flms-staging-2026',
      databaseId: 'wrong-db',
      status: 'RECOVERY_REQUIRED',
      affectedUids: [],
      accountStages: []
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', 'op_bad_db', '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /databaseId "wrong-db" does not match "\(default\)"/
    );

    // 2. Missing accountStages entry for affectedUid is rejected (never skipped)
    store.set('staging_bootstrap_operations/op_missing_stage', {
      operationId: 'op_missing_stage',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'RECOVERY_REQUIRED',
      affectedUids: ['uid_1'],
      accountStages: []
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', 'op_missing_stage', '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /affectedUid "uid_1" has no corresponding accountStages entry/
    );

    // 3. Duplicate UIDs in affectedUids or accountStages rejected
    store.set('staging_bootstrap_operations/op_dup', {
      operationId: 'op_dup',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'RECOVERY_REQUIRED',
      affectedUids: ['uid_1', 'uid_1'],
      accountStages: [{ uid: 'uid_1', loginId: 'rm_mumbai_1', role: 'RM', branchId: 'br_mumbai' }]
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', 'op_dup', '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /duplicate affectedUid "uid_1"/
    );

    // 4A. Case A: IN_PROGRESS operation with missing/insufficient progress metadata is rejected even with empty arrays
    store.set('staging_bootstrap_operations/op_in_progress_insufficient', {
      operationId: 'op_in_progress_insufficient',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS',
      affectedUids: [],
      accountStages: []
    });
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'op_in_progress_insufficient',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            'op_in_progress_insufficient',
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          deps
        ),
      /missing or insufficient progress metadata/
    );

    // Case A2: IN_PROGRESS with provisioningStarted: true and empty accountIntents is also rejected
    store.set('staging_bootstrap_operations/op_in_progress_started_empty', {
      operationId: 'op_in_progress_started_empty',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS',
      stage: 'BRANCH_PROVISIONING',
      step: 'BRANCH_VERIFICATION',
      provisioningStarted: true,
      accountIntents: [],
      affectedUids: [],
      accountStages: []
    });
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'op_in_progress_started_empty',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            'op_in_progress_started_empty',
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          deps
        ),
      /does not prove provisioning never started/
    );

    // 4B. Case B: IN_PROGRESS operation where durable record proves provisioning never started
    store.set('staging_bootstrap_operations/op_in_progress_clean', {
      operationId: 'op_in_progress_clean',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS',
      stage: 'INITIALIZATION',
      step: 'LOCK_AND_OPERATION_CREATION',
      provisioningStarted: false,
      accountIntents: [],
      affectedUids: [],
      accountStages: []
    });
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'op_someone_else',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });

    // Must require --confirm-process-stopped
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', 'op_in_progress_clean', '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /pass --confirm-process-stopped before resolving/
    );

    // Must reject foreign lock
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            'op_in_progress_clean',
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          deps
        ),
      /Lock ownership mismatch/
    );

    // Must reject if inspection finds an unresolved Auth account even when op record claims never started
    store.get(STAGING_LOCK_PATH).operationId = 'op_in_progress_clean';
    mockAuth._byEmail.set('staging_owner@auth.flms.internal', {
      uid: 'unlinked_surprise_uid',
      email: 'staging_owner@auth.flms.internal',
      disabled: false
    });
    mockAuth._byUid.set('unlinked_surprise_uid', {
      uid: 'unlinked_surprise_uid',
      email: 'staging_owner@auth.flms.internal',
      disabled: false
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            'op_in_progress_clean',
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          deps
        ),
      /unresolved account or artifact exists for "staging_owner"/
    );
    mockAuth._byEmail.delete('staging_owner@auth.flms.internal');
    mockAuth._byUid.delete('unlinked_surprise_uid');

    // Resolves cleanly once process stopped is confirmed, zero intents/artifacts verified, and lock matches exact operationId
    const resolved = await resolveStagingOperation(
      [
        '--resolve-operation',
        '--operation-id',
        'op_in_progress_clean',
        '--execute',
        '--confirm-project',
        'flms-staging-2026',
        '--confirm-process-stopped'
      ],
      deps
    );
    assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
    assert.strictEqual(store.get('staging_bootstrap_operations/op_in_progress_clean').status, 'MANUALLY_RESOLVED');
  });
});

// -----------------------------------------------------------------------------
// 17. Durable Provisioning Checkpoints & Abrupt-Interruption Intent Reconciliation
// -----------------------------------------------------------------------------

test('Durable checkpoints persist intent before Auth creation, UID immediately after, and every Firestore step with zero plaintext passwords', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const observedSteps = [];
    const observedOpSnapshots = [];
    const mockAuth = createMockAuth(new Map());
    const mockDb = createMockFirestore(store, {
      onUpdate: (path, data) => {
        if (path.startsWith('staging_bootstrap_operations/')) {
          if (data.step) observedSteps.push(data.step);
          observedOpSnapshots.push(JSON.parse(JSON.stringify(data)));
        }
      }
    });

    await bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb));

    // Verify all expected checkpoint steps occurred in order
    const expectedSubsequence = [
      'BRANCH_VERIFICATION',
      'OWNER_AUTH_CREATION_INTENT',
      'OWNER_AUTH_CREATED',
      'OWNER_LOGIN_ID_RESERVED',
      'OWNER_BOOTSTRAP_RECORD_CREATED',
      'OWNER_ADMIN_PROFILE_CREATED',
      'OWNER_USER_PROFILE_CREATED',
      'EMPLOYEE_AUTH_CREATION_INTENT:rm_mumbai_1',
      'EMPLOYEE_AUTH_CREATED:rm_mumbai_1',
      'EMPLOYEE_LOGIN_ID_RESERVED:rm_mumbai_1',
      'EMPLOYEE_BOOTSTRAP_RECORD_CREATED:rm_mumbai_1',
      'EMPLOYEE_USER_PROFILE_CREATED:rm_mumbai_1',
      'EMPLOYEE_AUTH_CREATION_INTENT:rm_delhi_1',
      'EMPLOYEE_AUTH_CREATED:rm_delhi_1',
      'EMPLOYEE_LOGIN_ID_RESERVED:rm_delhi_1',
      'EMPLOYEE_BOOTSTRAP_RECORD_CREATED:rm_delhi_1',
      'EMPLOYEE_USER_PROFILE_CREATED:rm_delhi_1',
      'COMPLETED'
    ];
    let idx = 0;
    for (const s of observedSteps) {
      if (s === expectedSubsequence[idx]) idx++;
    }
    assert.strictEqual(idx, expectedSubsequence.length, `Missing checkpoints in sequence: got ${observedSteps.join(', ')}`);

    // Verify OWNER_AUTH_CREATION_INTENT persisted expected metadata before UID existed
    const ownerIntentSnap = observedOpSnapshots.find((s) => s.step === 'OWNER_AUTH_CREATION_INTENT');
    assert.ok(ownerIntentSnap);
    assert.strictEqual(ownerIntentSnap.accountIntents[0].loginId, 'staging_owner');
    assert.strictEqual(ownerIntentSnap.accountIntents[0].role, 'OWNER');
    assert.strictEqual(ownerIntentSnap.accountIntents[0].branchId, 'br_mumbai');
    assert.strictEqual(ownerIntentSnap.accountIntents[0].email, 'staging_owner@auth.flms.internal');
    assert.strictEqual(ownerIntentSnap.accountIntents[0].stage, 'AUTH_CREATION_INTENT');
    assert.strictEqual(ownerIntentSnap.accountIntents[0].uid, null);

    // Verify OWNER_AUTH_CREATED persisted returned UID immediately
    const ownerCreatedSnap = observedOpSnapshots.find((s) => s.step === 'OWNER_AUTH_CREATED');
    assert.ok(ownerCreatedSnap);
    assert.strictEqual(ownerCreatedSnap.accountIntents[0].uid, 'uid_for_staging_owner');
    assert.strictEqual(ownerCreatedSnap.accountIntents[0].stage, 'AUTH_ACCOUNT_CREATED');

    // Verify zero password fields appeared in any checkpoint snapshot
    for (const snap of observedOpSnapshots) {
      const json = JSON.stringify(snap);
      assert.strictEqual(json.includes('tempPassword'), false);
      assert.strictEqual(json.includes('password'), false);
    }
  });
});

test('Abrupt interruption after Auth creation before UID checkpoint is detected by exact-email reconciliation without touching unrelated accounts', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    const frozenCrashState = new Map();
    const mockAuth = createMockAuth(new Map());

    const crashSentinel = new Error('SIMULATED_SIGKILL_BEFORE_UID_CHECKPOINT');
    const mockDb = createMockFirestore(store, {
      onUpdate: (path, data) => {
        if (path.startsWith('staging_bootstrap_operations/') && data.step === 'EMPLOYEE_AUTH_CREATED:rm_mumbai_1') {
          // Capture exact durable Firestore state BEFORE UID checkpoint or catch block runs (simulates abrupt process kill)
          for (const [k, v] of store.entries()) {
            frozenCrashState.set(k, JSON.parse(JSON.stringify(v)));
          }
          throw crashSentinel;
        }
      }
    });

    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, mockDb)),
      /SIMULATED_SIGKILL_BEFORE_UID_CHECKPOINT/
    );

    // Restore exact abruptly-interrupted pre-catch state where rm_mumbai_1 Auth exists (enabled)
    // and durable operation doc is still IN_PROGRESS at stage AUTH_CREATION_INTENT with uid=null
    const crashedDb = createMockFirestore(frozenCrashState);
    mockAuth._byEmail.set('rm_mumbai_1@auth.flms.internal', {
      uid: 'uid_for_rm_mumbai_1',
      email: 'rm_mumbai_1@auth.flms.internal',
      displayName: 'Aarav Mumbai RM',
      disabled: false
    });
    mockAuth._byUid.set('uid_for_rm_mumbai_1', {
      uid: 'uid_for_rm_mumbai_1',
      email: 'rm_mumbai_1@auth.flms.internal',
      displayName: 'Aarav Mumbai RM',
      disabled: false
    });

    const opEntries = Array.from(frozenCrashState.entries()).filter(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    );
    const crashedOp = opEntries[0][1];
    assert.strictEqual(crashedOp.status, 'IN_PROGRESS');
    const mumbaiIntent = crashedOp.accountIntents.find((i) => i.loginId === 'rm_mumbai_1');
    assert.strictEqual(mumbaiIntent.stage, 'AUTH_CREATION_INTENT');
    assert.strictEqual(mumbaiIntent.uid, null);

    // Exact-email reconciliation in read-only inspection detects the account and classifies it
    const inspection = await inspectStagingRecovery(['--inspect-recovery'], makeDeps(mockAuth, crashedDb));
    assert.strictEqual(inspection.readOnly, true);
    const recIntent = inspection.intentReconciliations.find((r) => r.loginId === 'rm_mumbai_1');
    assert.ok(recIntent);
    assert.strictEqual(recIntent.detectedAuthUid, 'uid_for_rm_mumbai_1');
    assert.strictEqual(recIntent.classification, 'AUTH_CREATED_BEFORE_UID_CHECKPOINT');
    assert.strictEqual(recIntent.linkageStatus, 'INCOMPLETE');

    // Resolving MUST reject while the intent-detected Auth account is still ENABLED
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            crashedOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(mockAuth, crashedDb)
        ),
      /Intent-reconciled Auth account uid_for_rm_mumbai_1 \(rm_mumbai_1\) is INCOMPLETE and still ENABLED/
    );

    // Test unrelated existing account at intent email: detected & classified without attaching, overwriting, or deleting,
    // AND resolveStagingOperation() rejects cleanly while preserving unrelated Auth + Firestore + lock + operation state
    const unrelatedStore = new Map(Array.from(frozenCrashState.entries(), ([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
    const unrelatedUserProfile = {
      userId: 'unrelated_emp_999',
      loginId: 'unrelated_login',
      role: 'AUDITOR',
      stagingBootstrap: false
    };
    unrelatedStore.set('users/unrelated_emp_999', unrelatedUserProfile);
    const unrelatedAuth = createMockAuth(new Map());
    const ownerAuthSnapshot = mockAuth._byEmail.get('staging_owner@auth.flms.internal');
    if (ownerAuthSnapshot) {
      unrelatedAuth._byEmail.set(ownerAuthSnapshot.email, { ...ownerAuthSnapshot });
      unrelatedAuth._byUid.set(ownerAuthSnapshot.uid, { ...ownerAuthSnapshot });
    }
    const initialUnrelatedAuthUser = {
      uid: 'unrelated_emp_999',
      email: 'rm_mumbai_1@auth.flms.internal',
      disabled: false
    };
    unrelatedAuth._byEmail.set('rm_mumbai_1@auth.flms.internal', { ...initialUnrelatedAuthUser });
    unrelatedAuth._byUid.set('unrelated_emp_999', { ...initialUnrelatedAuthUser });
    let deletedUnrelated = false;
    let disabledUnrelated = false;
    const origUnrelatedUpdate = unrelatedAuth.updateUser;
    unrelatedAuth.updateUser = async (uid, upd) => {
      if (uid === 'unrelated_emp_999') disabledUnrelated = true;
      return origUnrelatedUpdate(uid, upd);
    };
    unrelatedAuth.deleteUser = async () => {
      deletedUnrelated = true;
    };
    const unrelatedDb = createMockFirestore(unrelatedStore);

    const unrelatedInspection = await inspectStagingRecovery(
      ['--inspect-recovery'],
      makeDeps(unrelatedAuth, unrelatedDb)
    );
    const unrelatedRec = unrelatedInspection.intentReconciliations.find((r) => r.loginId === 'rm_mumbai_1');
    assert.strictEqual(unrelatedRec.detectedAuthUid, 'unrelated_emp_999');
    assert.strictEqual(unrelatedRec.classification, 'UNRELATED_ACCOUNT_DETECTED');

    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            crashedOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(unrelatedAuth, unrelatedDb)
        ),
      /collided with unrelated Auth account unrelated_emp_999/
    );

    assert.strictEqual(deletedUnrelated, false);
    assert.strictEqual(disabledUnrelated, false);
    assert.deepStrictEqual(unrelatedAuth._byUid.get('unrelated_emp_999'), initialUnrelatedAuthUser);
    assert.strictEqual(unrelatedAuth._byUid.get('unrelated_emp_999').disabled, false);
    assert.deepStrictEqual(unrelatedStore.get('users/unrelated_emp_999'), unrelatedUserProfile);
    assert.strictEqual(
      unrelatedStore.get(`staging_bootstrap_operations/${crashedOp.operationId}`).status,
      'IN_PROGRESS'
    );
    assert.strictEqual(
      unrelatedStore.get(`staging_bootstrap_operations/${crashedOp.operationId}`).resolved,
      undefined
    );
    assert.strictEqual(unrelatedStore.has(STAGING_LOCK_PATH), true);
    assert.strictEqual(unrelatedStore.get(STAGING_LOCK_PATH).operationId, crashedOp.operationId);

    // Operator disables the incomplete Auth account and resolves cleanly with --confirm-process-stopped
    await mockAuth.updateUser('uid_for_rm_mumbai_1', { disabled: true });
    const resolved = await resolveStagingOperation(
      [
        '--resolve-operation',
        '--operation-id',
        crashedOp.operationId,
        '--execute',
        '--confirm-project',
        'flms-staging-2026',
        '--confirm-process-stopped'
      ],
      makeDeps(mockAuth, crashedDb)
    );
    assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(frozenCrashState.has(STAGING_LOCK_PATH), false);
  });
});

// -----------------------------------------------------------------------------
// 18. Atomic Firestore Transaction Mock & Atomic Finalization / Lock Release
// -----------------------------------------------------------------------------

test('Mock Firestore runTransaction buffers writes and rolls back all mutations on error', async () => {
  const store = new Map();
  store.set('doc/a', { count: 1 });
  store.set('doc/b', { status: 'INITIAL' });
  const db = createMockFirestore(store);

  await assert.rejects(
    async () =>
      db.runTransaction(async (tx) => {
        await tx.update(db.doc('doc/a'), { count: 99 });
        await tx.create(db.doc('doc/c'), { created: true });
        await tx.delete(db.doc('doc/b'));
        // Store must NOT reflect any staged writes before callback completion
        assert.strictEqual(store.get('doc/a').count, 1);
        assert.strictEqual(store.has('doc/c'), false);
        assert.strictEqual(store.has('doc/b'), true);
        throw new Error('SIMULATED_TX_ABORT');
      }),
    /SIMULATED_TX_ABORT/
  );

  // All staged writes discarded on failure
  assert.strictEqual(store.get('doc/a').count, 1);
  assert.strictEqual(store.has('doc/c'), false);
  assert.strictEqual(store.get('doc/b').status, 'INITIAL');

  // Committed when callback succeeds
  await db.runTransaction(async (tx) => {
    await tx.update(db.doc('doc/a'), { count: 2 });
    await tx.delete(db.doc('doc/b'));
  });
  assert.strictEqual(store.get('doc/a').count, 2);
  assert.strictEqual(store.has('doc/b'), false);
});

test('Atomic operation completion and resolution transactional helper enforces no partial writes, missing-lock rejection, and foreign-lock protection', async () => {
  const opId = 'bootstrap_op_tx_test';

  // Helper to seed active lock + operation
  const createSeededDb = (hooks = {}) => {
    const store = new Map();
    store.set(`staging_bootstrap_operations/${opId}`, {
      operationId: opId,
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: opId,
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    return { store, db: createMockFirestore(store, hooks) };
  };

  // 1. Successful atomic COMPLETED + lock deletion
  {
    const { store, db } = createSeededDb();
    const res = await finalizeOperationAndReleaseOwnedLock(db, {
      operationId: opId,
      nextStatus: 'COMPLETED',
      updateData: { stage: 'COMPLETED' }
    });
    assert.strictEqual(res.status, 'COMPLETED');
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).status, 'COMPLETED');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
  }

  // 2. Successful atomic MANUALLY_RESOLVED + lock deletion
  {
    const { store, db } = createSeededDb();
    const res = await finalizeOperationAndReleaseOwnedLock(db, {
      operationId: opId,
      nextStatus: 'MANUALLY_RESOLVED',
      updateData: { resolved: true }
    });
    assert.strictEqual(res.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).status, 'MANUALLY_RESOLVED');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
  }

  // 3. Failure during operation update leaves lock intact and operation unchanged
  {
    const { store, db } = createSeededDb({
      onUpdate: (path) => {
        if (path === `staging_bootstrap_operations/${opId}`) {
          throw new Error('SIMULATED_OP_UPDATE_FAIL');
        }
      }
    });
    await assert.rejects(
      async () =>
        finalizeOperationAndReleaseOwnedLock(db, {
          operationId: opId,
          nextStatus: 'COMPLETED'
        }),
      /SIMULATED_OP_UPDATE_FAIL/
    );
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).status, 'IN_PROGRESS');
    assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
  }

  // 4. Failure during lock deletion rolls back operation update (no partial state changes!)
  {
    const { store, db } = createSeededDb({
      onDelete: (path) => {
        if (path === STAGING_LOCK_PATH) {
          throw new Error('SIMULATED_LOCK_DELETE_FAIL');
        }
      }
    });
    await assert.rejects(
      async () =>
        finalizeOperationAndReleaseOwnedLock(db, {
          operationId: opId,
          nextStatus: 'MANUALLY_RESOLVED',
          updateData: { resolved: true }
        }),
      /SIMULATED_LOCK_DELETE_FAIL/
    );
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).status, 'IN_PROGRESS');
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).resolved, undefined);
    assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
  }

  // 5. Missing lock cannot resolve an unresolved operation
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const store = new Map();
    store.set('staging_bootstrap_operations/op_no_lock', {
      operationId: 'op_no_lock',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'RECOVERY_REQUIRED',
      affectedUids: [],
      accountStages: []
    });
    const db = createMockFirestore(store);
    const deps = makeDeps(createMockAuth(new Map()), db);

    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', 'op_no_lock', '--execute', '--confirm-project', 'flms-staging-2026'],
          deps
        ),
      /Missing lock cannot finalize or resolve an operation/
    );
    assert.strictEqual(store.get('staging_bootstrap_operations/op_no_lock').status, 'RECOVERY_REQUIRED');
  });

  // 6. Foreign lock cannot be released
  {
    const { store, db } = createSeededDb();
    store.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'foreign_op_id',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    await assert.rejects(
      async () =>
        finalizeOperationAndReleaseOwnedLock(db, {
          operationId: opId,
          nextStatus: 'COMPLETED'
        }),
      /Lock ownership mismatch/
    );
    assert.strictEqual(store.get(`staging_bootstrap_operations/${opId}`).status, 'IN_PROGRESS');
    assert.strictEqual(store.get(STAGING_LOCK_PATH).operationId, 'foreign_op_id');
  }

  // 7. Lock remains held when recovery persistence fails (both clean FAILED and RECOVERY_REQUIRED)
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    // Case A: clean FAILED where recovery persistence throws inside finalizeOperationAndReleaseOwnedLock
    const storeA = new Map();
    const dbA = createMockFirestore(storeA, {
      onGet: (path) => {
        if (path === 'branches/br_mumbai') throw new Error('SIMULATED_BRANCH_FAIL');
      },
      onUpdate: (path, data) => {
        if (path.startsWith('staging_bootstrap_operations/') && data.status === 'FAILED') {
          throw new Error('SIMULATED_RECOVERY_PERSISTENCE_FAIL');
        }
      }
    });
    await assert.rejects(
      async () =>
        bootstrapStaging(
          ['--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(createMockAuth(new Map()), dbA)
        ),
      /SIMULATED_BRANCH_FAIL/
    );
    assert.strictEqual(storeA.has(STAGING_LOCK_PATH), true);

    // Case B: RECOVERY_REQUIRED where recovery persistence throws
    const storeB = new Map();
    const dbB = createMockFirestore(storeB, {
      onCreate: (path) => {
        if (path === 'users/uid_for_rm_delhi_1') throw new Error('SIMULATED_DELHI_FAIL');
      },
      onUpdate: (path, data) => {
        if (path.startsWith('staging_bootstrap_operations/') && data.status === 'RECOVERY_REQUIRED') {
          throw new Error('SIMULATED_RECOVERY_PERSISTENCE_FAIL');
        }
      }
    });
    await assert.rejects(
      async () =>
        bootstrapStaging(
          ['--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(createMockAuth(new Map()), dbB)
        ),
      /SIMULATED_DELHI_FAIL/
    );
    assert.strictEqual(storeB.has(STAGING_LOCK_PATH), true);
    assert.strictEqual(storeB.get(STAGING_LOCK_PATH).status, 'RECOVERY_REQUIRED');
  });
});

// -----------------------------------------------------------------------------
// 19. Auth-Absent Recovery Edge Cases & UNKNOWN Fail-Closed Guarantees
// -----------------------------------------------------------------------------

test('Mock Firestore runTransaction rejects reads executed after writes begin', async () => {
  const store = new Map();
  store.set('doc/a', { count: 1 });
  store.set('doc/b', { count: 2 });
  const db = createMockFirestore(store);

  await assert.rejects(
    async () =>
      db.runTransaction(async (tx) => {
        await tx.update(db.doc('doc/a'), { count: 10 });
        await tx.get(db.doc('doc/b'));
      }),
    /reads to be executed before all writes/
  );
  // Write must not have committed
  assert.strictEqual(store.get('doc/a').count, 1);
});

test('Auth-absent recovery treats read errors as UNKNOWN and blocks resolution when owned bootstrap or user artifacts remain', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    const baseOpId = 'bootstrap_op_auth_absent_cases';
    const seedAbsentScenario = (extraDocs = {}) => {
      const store = new Map();
      store.set(`staging_bootstrap_operations/${baseOpId}`, {
        operationId: baseOpId,
        projectId: 'flms-staging-2026',
        databaseId: '(default)',
        status: 'RECOVERY_REQUIRED',
        stage: 'EMPLOYEE_PROVISIONING',
        step: 'EMPLOYEE_USER_PROFILE:rm_mumbai_1',
        provisioningStarted: true,
        accountIntents: [
          {
            operationId: baseOpId,
            loginId: 'rm_mumbai_1',
            role: 'RM',
            branchId: 'br_mumbai',
            email: 'rm_mumbai_1@auth.flms.internal',
            stage: 'AUTH_ACCOUNT_CREATED',
            uid: 'uid_for_rm_mumbai_1'
          }
        ],
        affectedUids: ['uid_for_rm_mumbai_1'],
        accountStages: [
          {
            uid: 'uid_for_rm_mumbai_1',
            loginId: 'rm_mumbai_1',
            role: 'RM',
            branchId: 'br_mumbai',
            reachedStage: 'AUTH_ACCOUNT_CREATED'
          }
        ]
      });
      store.set(STAGING_LOCK_PATH, {
        lockId: 'active_operation',
        operationId: baseOpId,
        projectId: 'flms-staging-2026',
        databaseId: '(default)',
        status: 'RECOVERY_REQUIRED'
      });
      for (const [k, v] of Object.entries(extraDocs)) {
        store.set(k, v);
      }
      return store;
    };

    const mockAuth = createMockAuth(new Map()); // Auth user is absent

    // 1. Auth confirms absence, login_ids read fails -> MUST classify UNKNOWN (never AUTH_ABSENT) & reject resolution
    {
      const store = seedAbsentScenario();
      const db = createMockFirestore(store, {
        onGet: (path) => {
          if (path === 'login_ids/rm_mumbai_1') {
            throw new Error('SIMULATED_LOGIN_ID_READ_FAIL');
          }
        }
      });
      const inspection = await inspectStagingRecovery(['--inspect-recovery'], makeDeps(mockAuth, db));
      const rec = inspection.intentReconciliations.find((r) => r.loginId === 'rm_mumbai_1');
      assert.strictEqual(rec.classification, 'UNKNOWN');
      assert.strictEqual(rec.linkageStatus, 'UNKNOWN');

      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', baseOpId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(mockAuth, db)
          ),
        /UNKNOWN/
      );
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    }

    // 2. Auth is absent, login_ids references an operation whose read fails -> UNKNOWN (never AUTH_ABSENT) & reject resolution
    {
      const store = seedAbsentScenario({
        'login_ids/rm_mumbai_1': {
          loginId: 'rm_mumbai_1',
          uid: 'uid_for_rm_mumbai_1',
          operationId: 'op_ref_unreadable',
          state: 'ACTIVE',
          stagingBootstrap: true
        },
        'staging_bootstrap_operations/op_ref_unreadable': {
          operationId: 'op_ref_unreadable',
          projectId: 'flms-staging-2026',
          databaseId: '(default)',
          status: 'FAILED'
        }
      });
      const db = createMockFirestore(store, {
        onGet: (path) => {
          if (path === 'staging_bootstrap_operations/op_ref_unreadable') {
            throw new Error('SIMULATED_REFERENCED_OP_READ_FAIL');
          }
        }
      });
      const inspection = await inspectStagingRecovery(['--inspect-recovery'], makeDeps(mockAuth, db));
      const rec = inspection.intentReconciliations.find((r) => r.loginId === 'rm_mumbai_1');
      assert.strictEqual(rec.classification, 'UNKNOWN');
      assert.strictEqual(rec.linkageStatus, 'UNKNOWN');

      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', baseOpId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(mockAuth, db)
          ),
        /UNKNOWN/
      );
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    }

    // 3. Auth is absent, owned staging_bootstrap_records/{uid} remains -> blocks resolution
    {
      const store = seedAbsentScenario({
        'staging_bootstrap_records/uid_for_rm_mumbai_1': {
          uid: 'uid_for_rm_mumbai_1',
          loginId: 'rm_mumbai_1',
          role: 'RM',
          branchId: 'br_mumbai',
          projectId: 'flms-staging-2026',
          operationId: baseOpId,
          trustedBootstrap: true
        }
      });
      const db = createMockFirestore(store);
      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', baseOpId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(mockAuth, db)
          ),
        /Owned incomplete staging_bootstrap_records\/uid_for_rm_mumbai_1 still exists/
      );
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    }

    // 4. Auth is absent, owned users/{uid} profile remains -> blocks resolution
    {
      const store = seedAbsentScenario({
        'users/uid_for_rm_mumbai_1': {
          userId: 'uid_for_rm_mumbai_1',
          loginId: 'rm_mumbai_1',
          email: 'rm_mumbai_1@auth.flms.internal',
          role: 'RM',
          branchId: 'br_mumbai',
          status: 'ACTIVE',
          stagingBootstrap: true
        }
      });
      const db = createMockFirestore(store);
      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', baseOpId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(mockAuth, db)
          ),
        /Owned incomplete users\/uid_for_rm_mumbai_1 still exists/
      );
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    }

    // 5. Confirmed clean Auth absence with zero remaining artifacts -> resolves cleanly and releases lock
    {
      const store = seedAbsentScenario();
      const db = createMockFirestore(store);
      const resolved = await resolveStagingOperation(
        ['--resolve-operation', '--operation-id', baseOpId, '--execute', '--confirm-project', 'flms-staging-2026'],
        makeDeps(mockAuth, db)
      );
      assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
      assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
      assert.strictEqual(store.get(`staging_bootstrap_operations/${baseOpId}`).status, 'MANUALLY_RESOLVED');
    }
  });
});

// -----------------------------------------------------------------------------
// 20. Branch-Only Interrupted Recovery & Strict Branch Provenance Preconditions
// -----------------------------------------------------------------------------

test('Branch-only IN_PROGRESS interruption at BRANCH_VERIFICATION and BRANCH_CREATION resolves only when all strict preconditions hold', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    // Part A: Simulate interruption at BRANCH_VERIFICATION boundary
    const mockAuthA = createMockAuth(new Map());

    // Trigger interruption and snapshot state immediately when BRANCH_VERIFICATION fails
    const liveStoreA = new Map();
    const preCatchVerifyStore = new Map();
    let triggerSnapshotA = false;
    const liveDbA = createMockFirestore(liveStoreA, {
      onUpdate: (path, data) => {
        if (path.startsWith('staging_bootstrap_operations/') && data.step === 'BRANCH_VERIFICATION') {
          triggerSnapshotA = true;
        }
      },
      onGet: (path) => {
        if (triggerSnapshotA && path === 'branches/br_mumbai') {
          for (const [k, v] of liveStoreA.entries()) {
            preCatchVerifyStore.set(k, JSON.parse(JSON.stringify(v)));
          }
          throw new Error('SIMULATED_SIGKILL_AT_BRANCH_VERIFICATION');
        }
      }
    });
    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuthA, liveDbA)),
      /SIMULATED_SIGKILL_AT_BRANCH_VERIFICATION/
    );
    const verifyOp = Array.from(preCatchVerifyStore.entries()).find(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    )[1];
    assert.strictEqual(verifyOp.status, 'IN_PROGRESS');
    assert.strictEqual(verifyOp.stage, 'BRANCH_PROVISIONING');
    assert.strictEqual(verifyOp.step, 'BRANCH_VERIFICATION');
    assert.strictEqual(verifyOp.provisioningStarted, false);
    assert.deepStrictEqual(verifyOp.accountIntents, []);

    // Cannot resolve without --confirm-process-stopped
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          ['--resolve-operation', '--operation-id', verifyOp.operationId, '--execute', '--confirm-project', 'flms-staging-2026'],
          makeDeps(mockAuthA, createMockFirestore(preCatchVerifyStore))
        ),
      /pass --confirm-process-stopped/
    );

    // Branch read error prevents resolution
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            verifyOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(
            mockAuthA,
            createMockFirestore(preCatchVerifyStore, {
              onGet: (path) => {
                if (path === 'branches/br_mumbai') throw new Error('SIMULATED_BRANCH_READ_ERROR');
              }
            })
          )
        ),
      /reading branch "br_mumbai" failed/
    );

    // Foreign branch doc prevents resolution
    const foreignBranchStore = new Map(
      Array.from(preCatchVerifyStore.entries(), ([k, v]) => [k, JSON.parse(JSON.stringify(v))])
    );
    foreignBranchStore.set('branches/br_mumbai', {
      branchId: 'br_mumbai',
      name: 'Production Mumbai Branch',
      region: 'IN-WEST',
      stagingBootstrap: false
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            verifyOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(mockAuthA, createMockFirestore(foreignBranchStore))
        ),
      /branch "br_mumbai" has missing or foreign provenance/
    );

    // Resolves cleanly when --confirm-process-stopped is supplied, branches absent, canonical checks clean, and lock owned
    const verifyResolved = await resolveStagingOperation(
      [
        '--resolve-operation',
        '--operation-id',
        verifyOp.operationId,
        '--execute',
        '--confirm-project',
        'flms-staging-2026',
        '--confirm-process-stopped'
      ],
      makeDeps(mockAuthA, createMockFirestore(preCatchVerifyStore))
    );
    assert.strictEqual(verifyResolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(preCatchVerifyStore.has(STAGING_LOCK_PATH), false);

    // Part B: Simulate interruption at BRANCH_CREATION:br_delhi (after verified branches/br_mumbai was created)
    const liveStoreB = new Map();
    const preCatchCreateStore = new Map();
    const mockAuthB = createMockAuth(new Map());
    const liveDbB = createMockFirestore(liveStoreB, {
      onCreate: (path) => {
        if (path === 'branches/br_delhi') {
          for (const [k, v] of liveStoreB.entries()) {
            preCatchCreateStore.set(k, JSON.parse(JSON.stringify(v)));
          }
          throw new Error('SIMULATED_SIGKILL_AT_BRANCH_CREATION');
        }
      }
    });
    await assert.rejects(
      async () =>
        bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuthB, liveDbB)),
      /SIMULATED_SIGKILL_AT_BRANCH_CREATION/
    );
    const branchCreateOp = Array.from(preCatchCreateStore.entries()).find(([k]) =>
      k.startsWith('staging_bootstrap_operations/')
    )[1];
    assert.strictEqual(branchCreateOp.status, 'IN_PROGRESS');
    assert.strictEqual(branchCreateOp.stage, 'BRANCH_PROVISIONING');
    assert.strictEqual(branchCreateOp.step, 'BRANCH_CREATION:br_delhi');
    assert.strictEqual(branchCreateOp.provisioningStarted, false);
    assert.strictEqual(preCatchCreateStore.has('branches/br_mumbai'), true);
    assert.strictEqual(preCatchCreateStore.has('branches/br_delhi'), false);

    // Canonical Auth/Firestore check error prevents resolution
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            branchCreateOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(
            createMockAuth(new Map(), {
              onGetUserByEmail: () => {
                throw new Error('SIMULATED_CANONICAL_AUTH_READ_FAIL');
              }
            }),
            createMockFirestore(preCatchCreateStore)
          )
        ),
      /returned UNKNOWN/
    );

    // Foreign lock ownership prevents resolution
    const foreignLockStore = new Map(
      Array.from(preCatchCreateStore.entries(), ([k, v]) => [k, JSON.parse(JSON.stringify(v))])
    );
    foreignLockStore.set(STAGING_LOCK_PATH, {
      lockId: 'active_operation',
      operationId: 'different_op_id',
      projectId: 'flms-staging-2026',
      databaseId: '(default)',
      status: 'IN_PROGRESS'
    });
    await assert.rejects(
      async () =>
        resolveStagingOperation(
          [
            '--resolve-operation',
            '--operation-id',
            branchCreateOp.operationId,
            '--execute',
            '--confirm-project',
            'flms-staging-2026',
            '--confirm-process-stopped'
          ],
          makeDeps(mockAuthB, createMockFirestore(foreignLockStore))
        ),
      /Lock ownership mismatch/
    );

    // Exact verified br_mumbai provenance + absent br_delhi + clean canonical accounts + owned lock resolves cleanly
    const branchCreateResolved = await resolveStagingOperation(
      [
        '--resolve-operation',
        '--operation-id',
        branchCreateOp.operationId,
        '--execute',
        '--confirm-project',
        'flms-staging-2026',
        '--confirm-process-stopped'
      ],
      makeDeps(mockAuthB, createMockFirestore(preCatchCreateStore))
    );
    assert.strictEqual(branchCreateResolved.status, 'MANUALLY_RESOLVED');
    assert.strictEqual(preCatchCreateStore.has(STAGING_LOCK_PATH), false);
    assert.strictEqual(preCatchCreateStore.has('branches/br_mumbai'), true);
  });
});

// -----------------------------------------------------------------------------
// 21. FAILED Intent Consistency & Recovery Protection Regression Tests
// -----------------------------------------------------------------------------

test('FAILED intent consistency: only conclusively clean CONFIRMED_ABSENT becomes FAILED with lock released; UNKNOWN, unrelated Auth, or remaining artifacts retain recovery protection', async () => {
  await withCleanEnv({ FLMS_PROJECT_ID: 'flms-staging-2026', FLMS_DATABASE_ID: '(default)' }, async () => {
    // 1. CONFIRMED_ABSENT updates persisted intent stage to AUTH_CREATION_FAILED_CONFIRMED_ABSENT, marks FAILED, and releases lock
    {
      const store = new Map();
      const mockAuth = createMockAuth(new Map(), {
        onCreateUser: (email) => {
          if (email === 'rm_mumbai_1@auth.flms.internal') {
            throw new Error('SIMULATED_RPC_DROP_BEFORE_CREATE');
          }
        }
      });
      const db = createMockFirestore(store);
      await assert.rejects(
        async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, db)),
        /CONFIRMED_ABSENT/
      );
      const opData = Array.from(store.entries()).find(([k]) =>
        k.startsWith('staging_bootstrap_operations/')
      )[1];
      assert.strictEqual(opData.status, 'FAILED');
      assert.strictEqual(store.has(STAGING_LOCK_PATH), false);
      const mumbaiIntent = opData.accountIntents.find((i) => i.loginId === 'rm_mumbai_1');
      assert.strictEqual(mumbaiIntent.stage, 'AUTH_CREATION_FAILED_CONFIRMED_ABSENT');
      assert.strictEqual((await findUnresolvedOperations(db)).length, 0);
    }

    // 2. AUTH_CREATION_INTENT with UNKNOWN Auth lookup retains RECOVERY_REQUIRED & lock (never FAILED with released lock)
    {
      const store = new Map();
      let createFailed = false;
      const mockAuth = createMockAuth(new Map(), {
        onCreateUser: (email) => {
          if (email === 'rm_mumbai_1@auth.flms.internal') {
            createFailed = true;
            throw new Error('SIMULATED_CREATE_ERROR');
          }
        },
        onGetUserByEmail: (email) => {
          if (createFailed && email === 'rm_mumbai_1@auth.flms.internal') {
            throw new Error('SIMULATED_AUTH_LOOKUP_UNKNOWN');
          }
        }
      });
      const db = createMockFirestore(store);
      await assert.rejects(
        async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, db)),
        /UNKNOWN_AMBIGUOUS/
      );
      const opData = Array.from(store.entries()).find(([k]) =>
        k.startsWith('staging_bootstrap_operations/')
      )[1];
      assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
      assert.strictEqual(
        opData.accountIntents.find((i) => i.loginId === 'rm_mumbai_1').stage,
        'AUTH_CREATION_INTENT'
      );
      assert.strictEqual((await findUnresolvedOperations(db)).length, 1);
    }

    // 3. AUTH_CREATION_INTENT where Auth exists but is unrelated retains recovery protection and never touches unrelated Auth/Firestore
    {
      const store = new Map();
      const unrelatedUserDoc = {
        userId: 'unrelated_emp_999',
        loginId: 'unrelated_login',
        role: 'AUDITOR',
        stagingBootstrap: false
      };
      store.set('users/unrelated_emp_999', unrelatedUserDoc);
      const mockAuth = createMockAuth(new Map());
      let deleteCalled = false;
      mockAuth.deleteUser = async () => {
        deleteCalled = true;
      };
      const origCreate = mockAuth.createUser;
      mockAuth.createUser = async (payload) => {
        if (payload.email === 'rm_mumbai_1@auth.flms.internal') {
          const unrelated = {
            uid: 'unrelated_emp_999',
            email: 'rm_mumbai_1@auth.flms.internal',
            disabled: false
          };
          mockAuth._byEmail.set(unrelated.email, unrelated);
          mockAuth._byUid.set(unrelated.uid, unrelated);
          throw new Error('SIMULATED_ALREADY_EXISTS');
        }
        return origCreate(payload);
      };
      const db = createMockFirestore(store);
      await assert.rejects(
        async () => bootstrapStaging(['--execute', '--confirm-project', 'flms-staging-2026'], makeDeps(mockAuth, db)),
        /EXISTS_AFTER_CREATE_FAILURE/
      );
      const opData = Array.from(store.entries()).find(([k]) =>
        k.startsWith('staging_bootstrap_operations/')
      )[1];
      assert.strictEqual(opData.status, 'RECOVERY_REQUIRED');
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
      assert.strictEqual(deleteCalled, false);
      assert.strictEqual(mockAuth._byUid.get('unrelated_emp_999').disabled, false);
      assert.deepStrictEqual(store.get('users/unrelated_emp_999'), unrelatedUserDoc);

      // Resolution rejects while unrelated account sits on intent email
      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', opData.operationId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(mockAuth, db)
          ),
        /collided with unrelated Auth account unrelated_emp_999/
      );
      assert.strictEqual(store.has(STAGING_LOCK_PATH), true);
    }

    // 4. Persisted FAILED or interrupted AUTH_CREATION_INTENT consistency check across remaining owned artifacts vs clean absence
    {
      const opId = 'bootstrap_op_failed_intent_check';
      const createFailedIntentScenario = (extraDocs = {}) => {
        const store = new Map();
        store.set(`staging_bootstrap_operations/${opId}`, {
          operationId: opId,
          projectId: 'flms-staging-2026',
          databaseId: '(default)',
          status: 'FAILED',
          stage: 'EMPLOYEE_PROVISIONING',
          step: 'EMPLOYEE_AUTH_CREATION_INTENT:rm_mumbai_1',
          provisioningStarted: true,
          accountIntents: [
            {
              operationId: opId,
              loginId: 'rm_mumbai_1',
              role: 'RM',
              branchId: 'br_mumbai',
              email: 'rm_mumbai_1@auth.flms.internal',
              stage: 'AUTH_CREATION_INTENT',
              uid: null
            }
          ],
          affectedUids: [],
          accountStages: []
        });
        store.set(STAGING_LOCK_PATH, {
          lockId: 'active_operation',
          operationId: opId,
          projectId: 'flms-staging-2026',
          databaseId: '(default)',
          status: 'RECOVERY_REQUIRED'
        });
        for (const [k, v] of Object.entries(extraDocs)) {
          store.set(k, v);
        }
        return store;
      };

      const absentAuth = createMockAuth(new Map());

      // Incomplete owned login_ids artifact retains recovery protection and blocks resolution
      const withLoginArtifact = createFailedIntentScenario({
        'login_ids/rm_mumbai_1': {
          loginId: 'rm_mumbai_1',
          uid: 'uid_for_rm_mumbai_1',
          operationId: opId,
          state: 'ACTIVE',
          stagingBootstrap: true
        }
      });
      const dbWithLogin = createMockFirestore(withLoginArtifact);
      assert.strictEqual((await findUnresolvedOperations(dbWithLogin)).length, 1);
      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', opId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(absentAuth, dbWithLogin)
          ),
        /Owned orphaned login_ids\/rm_mumbai_1 still exists/
      );
      assert.strictEqual(withLoginArtifact.has(STAGING_LOCK_PATH), true);

      // Incomplete owned bootstrap_record + users artifact referenced via login_ids also blocks resolution
      const withOwnedBootstrapAndUser = createFailedIntentScenario({
        'login_ids/rm_mumbai_1': {
          loginId: 'rm_mumbai_1',
          uid: 'uid_for_rm_mumbai_1',
          operationId: opId,
          state: 'ACTIVE',
          stagingBootstrap: true
        },
        'staging_bootstrap_records/uid_for_rm_mumbai_1': {
          uid: 'uid_for_rm_mumbai_1',
          loginId: 'rm_mumbai_1',
          role: 'RM',
          branchId: 'br_mumbai',
          projectId: 'flms-staging-2026',
          operationId: opId,
          trustedBootstrap: true
        },
        'users/uid_for_rm_mumbai_1': {
          userId: 'uid_for_rm_mumbai_1',
          loginId: 'rm_mumbai_1',
          role: 'RM',
          branchId: 'br_mumbai',
          stagingBootstrap: true
        }
      });
      // Remove login_ids & bootstrap_record but leave users/uid_for_rm_mumbai_1 via intent uid test
      withOwnedBootstrapAndUser.get(`staging_bootstrap_operations/${opId}`).accountIntents[0].uid =
        'uid_for_rm_mumbai_1';
      withOwnedBootstrapAndUser.get(`staging_bootstrap_operations/${opId}`).affectedUids = ['uid_for_rm_mumbai_1'];
      withOwnedBootstrapAndUser.get(`staging_bootstrap_operations/${opId}`).accountStages = [
        { uid: 'uid_for_rm_mumbai_1', loginId: 'rm_mumbai_1', role: 'RM', branchId: 'br_mumbai', reachedStage: 'USER_PROFILE_CREATED' }
      ];
      await assert.rejects(
        async () =>
          resolveStagingOperation(
            ['--resolve-operation', '--operation-id', opId, '--execute', '--confirm-project', 'flms-staging-2026'],
            makeDeps(absentAuth, createMockFirestore(withOwnedBootstrapAndUser))
          ),
        /Owned incomplete users\/uid_for_rm_mumbai_1 still exists|Owned orphaned login_ids\/rm_mumbai_1 still exists/
      );

      // Clean confirmed absence with zero artifacts resolves cleanly and releases lock
      const cleanStore = createFailedIntentScenario();
      const dbClean = createMockFirestore(cleanStore);
      assert.strictEqual((await findUnresolvedOperations(dbClean)).length, 1);
      const resolved = await resolveStagingOperation(
        ['--resolve-operation', '--operation-id', opId, '--execute', '--confirm-project', 'flms-staging-2026'],
        makeDeps(absentAuth, dbClean)
      );
      assert.strictEqual(resolved.status, 'MANUALLY_RESOLVED');
      assert.strictEqual(cleanStore.has(STAGING_LOCK_PATH), false);
    }
  });
});



