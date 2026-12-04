const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");

function loadBundledFirebase(subpath) {
  try {
    return require(subpath);
  } catch {
    const rutDir = path.dirname(require.resolve("@firebase/rules-unit-testing/package.json"));
    return require(path.join(rutDir, "node_modules", subpath));
  }
}

const { initializeApp, deleteApp } = loadBundledFirebase("firebase/app");
const {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  terminate,
} = loadBundledFirebase("firebase/firestore");

const PROJECT_ID = process.env.GCP_PROJECT || "demo-flms-local-test";
const DATABASE_ID = "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270";
const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

const ALICE_UID = "alice_rm_1";
const BOB_UID = "bob_rm_2";
const BM_WEST_UID = "bm_west_1";
const COO_UID = "coo_global_1";
const OWNER_ADMIN_UID = "owner_admin_1";
const CO_ADMIN_UID = "co_admin_2";

const createdClients = [];

function createNamedDbClient(name, mockUserToken, dbId = DATABASE_ID) {
  const app = initializeApp({ projectId: PROJECT_ID }, `${name}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const db = getFirestore(app, dbId);
  const options = mockUserToken !== undefined ? { mockUserToken } : {};
  connectFirestoreEmulator(db, emulatorHost, emulatorPort, options);
  createdClients.push({ app, db });
  return db;
}

async function clearDatabaseDocuments(dbId = DATABASE_ID) {
  const url = `http://${emulatorHost}:${emulatorPort}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(dbId)}/documents`;
  const resp = await fetch(url, { method: "DELETE" });
  assert.strictEqual(resp.ok, true, `Failed to clear emulator database ${dbId}: HTTP ${resp.status}`);
}

async function loadNamedDatabaseRules() {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  const resp = await fetch(
    `http://${emulatorHost}:${emulatorPort}/emulator/v1/projects/${PROJECT_ID}:securityRules`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rules: { files: [{ content: rules }] } }),
    }
  );
  assert.strictEqual(resp.ok, true, `Failed to load firestore.rules into emulator: HTTP ${resp.status}`);
}

function validProfile(uid, role = "RM", branchId = "br_mumbai_west", branchName = "Mumbai West", status = "ACTIVE", extra = {}) {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    employeeId: `EMP-${uid.slice(0, 6).toUpperCase()}`,
    name: "Aarav Sharma",
    email: `${uid}@auth.flms.internal`,
    loginId: `${uid}`,
    role,
    designation: role === "BM" ? "Branch Manager" : role === "COO" ? "Chief Operating Officer" : "Relationship Manager",
    department: "Retail Lending",
    mobile: "9876543210",
    branchId,
    branchName,
    reportsTo: "Priya Nair",
    status,
    archived: false,
    mustChangePassword: false,
    monthlyTarget: 20,
    monthlyVolumeTarget: 5000000,
    biometricEnabled: false,
    notificationsEnabled: true,
    darkThemeEnabled: false,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

function validLead(ownerId, branchId = "br_mumbai_west", branchName = "Mumbai West", status = "OPEN") {
  const now = new Date(Date.now() - 2000);
  return {
    leadNumber: "FLMS-000001",
    ownerId,
    ownerName: "Aarav Sharma",
    branchId,
    branchName,
    area: "Andheri East",
    dsaId: "DSA-104",
    customerName: "Apex Traders",
    mobile: "9876543210",
    entityType: "Proprietorship",
    incorporationDate: "15-06-2019",
    premisesType: "Rented",
    businessLocation: "Metro",
    addressLine: "Plot 14, MIDC Road",
    pinCode: "400093",
    city: "Mumbai",
    state: "Maharashtra",
    district: "Mumbai Suburban",
    country: "India",
    latitude: 19.1136,
    longitude: 72.8697,
    gpsAccuracyMeters: 12.5,
    gpsCapturedAt: "2026-11-27 22:00",
    productType: "Secured / Unsecured",
    productCategory: "MSME Finance",
    product: "Business Loan",
    productCode: "BL",
    purpose: "Working Capital",
    subPurpose: "Inventory Expansion",
    loanAmount: 1000000,
    status,
    nextFollowUpAt: new Date(Date.now() + 86400000),
    nextFollowUpLabel: "Tomorrow, 11:00 AM",
    nextFollowUpType: "CALL",
    lastRemark: "Initial inquiry captured",
    kycConsentGiven: true,
    kycConsentAt: now,
    syncStatus: "SYNCED",
    createdAt: now,
    updatedAt: now,
  };
}

let adminNamedDb;
let adminDefaultDb;
let unauthNamedDb;
let ownerNamedDb;
let aliceNamedDb;
let bobNamedDb;
let bmWestNamedDb;
let cooNamedDb;
let coAdminNamedDb;

before(async () => {
  await loadNamedDatabaseRules();

  adminNamedDb = createNamedDbClient("admin_named", "owner", DATABASE_ID);
  adminDefaultDb = createNamedDbClient("admin_default", "owner", "(default)");
  unauthNamedDb = createNamedDbClient("unauth_named", undefined, DATABASE_ID);
  ownerNamedDb = createNamedDbClient("owner_named", {
    sub: OWNER_ADMIN_UID,
    user_id: OWNER_ADMIN_UID,
    email: "owner@flms.test",
    email_verified: true,
  });
  aliceNamedDb = createNamedDbClient("alice_named", { sub: ALICE_UID, user_id: ALICE_UID });
  bobNamedDb = createNamedDbClient("bob_named", { sub: BOB_UID, user_id: BOB_UID });
  bmWestNamedDb = createNamedDbClient("bm_west_named", { sub: BM_WEST_UID, user_id: BM_WEST_UID });
  cooNamedDb = createNamedDbClient("coo_named", { sub: COO_UID, user_id: COO_UID });
  coAdminNamedDb = createNamedDbClient("co_admin_named", { sub: CO_ADMIN_UID, user_id: CO_ADMIN_UID });
});

after(async () => {
  await Promise.all(
    createdClients.map(async ({ app, db }) => {
      try {
        await terminate(db);
      } catch {
        // ignore
      }
      try {
        await deleteApp(app);
      } catch {
        // ignore
      }
    })
  );
});

beforeEach(async () => {
  await clearDatabaseDocuments(DATABASE_ID);
  await clearDatabaseDocuments("(default)");
});

async function seedOwnerAdminOnNamedDb() {
  await setDoc(doc(adminNamedDb, "admins", OWNER_ADMIN_UID), {
    uid: OWNER_ADMIN_UID,
    isOwner: true,
    email: "owner@flms.test",
    createdAt: new Date(Date.now() - 5000),
  });
  await setDoc(
    doc(adminNamedDb, "users", OWNER_ADMIN_UID),
    validProfile(OWNER_ADMIN_UID, "ADMIN", "br_mumbai_west", "Mumbai West", "ACTIVE", {
      email: "owner@flms.test",
    })
  );
}

test("1. Client targets exact named DB and remains strictly isolated from (default)", async () => {
  assert.strictEqual(adminNamedDb._databaseId.projectId, PROJECT_ID);
  assert.strictEqual(adminNamedDb._databaseId.database, DATABASE_ID);
  assert.strictEqual(aliceNamedDb._databaseId.database, DATABASE_ID);
  assert.strictEqual(adminDefaultDb._databaseId.database, "(default)");

  // Seed admin ONLY on (default) database -> MUST NOT grant admin privilege on named database
  await setDoc(doc(adminDefaultDb, "admins", BOB_UID), {
    uid: BOB_UID,
    isOwner: true,
    email: "bob@default.test",
  });
  await setDoc(doc(adminNamedDb, "leads", "lead_named_only"), validLead(ALICE_UID));

  const namedAdminSnap = await getDoc(doc(adminNamedDb, "admins", BOB_UID));
  assert.strictEqual(namedAdminSnap.exists(), false);
  await assertFails(getDoc(doc(bobNamedDb, "leads", "lead_named_only")));

  console.log(
    `[EVIDENCE] Verified rules evaluated on projects/${PROJECT_ID}/databases/${adminNamedDb._databaseId.database}`
  );
});

test("2. Unauthenticated access denied across named DB collections (no open-rules fallback); password reset request validated", async () => {
  const now = new Date(Date.now() - 1000);
  await assertFails(getDocs(collection(unauthNamedDb, "leads")));
  await assertFails(getDocs(collection(unauthNamedDb, "users")));
  await assertFails(getDocs(collection(unauthNamedDb, "admins")));
  await assertFails(getDocs(collection(unauthNamedDb, "branches")));
  await assertFails(getDocs(collection(unauthNamedDb, "login_ids")));
  await assertFails(getDocs(collection(unauthNamedDb, "admin_audit_logs")));
  await assertFails(getDocs(collection(unauthNamedDb, "AuditLog")));
  await assertFails(setDoc(doc(unauthNamedDb, "users", ALICE_UID), validProfile(ALICE_UID)));

  await assertSucceeds(
    setDoc(doc(unauthNamedDb, "password_reset_requests", "req_named_1"), {
      loginId: "alice.rm",
      employeeName: "Alice",
      contactNote: "Device reset",
      portal: "ANDROID",
      status: "PENDING",
      createdAt: now,
    })
  );
  await assertFails(
    setDoc(doc(unauthNamedDb, "password_reset_requests", "req_named_secret"), {
      loginId: "alice.rm",
      status: "PENDING",
      tempPassword: "leaked",
      createdAt: now,
    })
  );
});

test("3. Named DB enforces user profile protections, no password secrets, and role escalation blocks", async () => {
  await assertFails(
    setDoc(doc(aliceNamedDb, "users", ALICE_UID), {
      ...validProfile(ALICE_UID, "RM"),
      tempPassword: "ShouldNeverBeStored",
    })
  );
  await assertSucceeds(setDoc(doc(aliceNamedDb, "users", ALICE_UID), validProfile(ALICE_UID, "RM")));
  await assertFails(getDoc(doc(bobNamedDb, "users", ALICE_UID)));
  await assertFails(setDoc(doc(bobNamedDb, "users", BOB_UID), validProfile(BOB_UID, "ADMIN")));
  await assertFails(
    updateDoc(doc(aliceNamedDb, "users", ALICE_UID), {
      role: "ADMIN",
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("4. Named DB enforces 4-status Lead lifecycle and branch/role visibility", async () => {
  await setDoc(doc(adminNamedDb, "users", ALICE_UID), validProfile(ALICE_UID, "RM", "br_mumbai_west", "Mumbai West"));
  await setDoc(doc(adminNamedDb, "users", BOB_UID), validProfile(BOB_UID, "RM", "br_delhi_ncr", "Delhi NCR"));
  await setDoc(doc(adminNamedDb, "users", BM_WEST_UID), validProfile(BM_WEST_UID, "BM", "br_mumbai_west", "Mumbai West"));
  await setDoc(doc(adminNamedDb, "users", COO_UID), validProfile(COO_UID, "COO", "br_mumbai_west", "Mumbai West"));

  await assertFails(setDoc(doc(aliceNamedDb, "leads", "lead_legacy"), validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", "DISBURSED")));
  await assertSucceeds(setDoc(doc(aliceNamedDb, "leads", "lead_west"), validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", "OPEN")));
  await setDoc(doc(adminNamedDb, "leads", "lead_ncr"), validLead(BOB_UID, "br_delhi_ncr", "Delhi NCR", "PENDING"));

  await assertFails(getDoc(doc(bobNamedDb, "leads", "lead_west")));
  await assertSucceeds(getDocs(query(collection(bmWestNamedDb, "leads"), where("branchId", "==", "br_mumbai_west"))));
  await assertFails(getDoc(doc(bmWestNamedDb, "leads", "lead_ncr")));
  await assertSucceeds(getDocs(collection(cooNamedDb, "leads")));
});

test("5. Named DB protects /admins and primary owner from email spoofing and co-admin demotion", async () => {
  await seedOwnerAdminOnNamedDb();

  const spoofNamedDb = createNamedDbClient("spoof_named", {
    sub: "random_uid_99",
    user_id: "random_uid_99",
    email: "pawankeshari1999@gmail.com",
    email_verified: true,
  });
  await assertFails(getDocs(collection(spoofNamedDb, "leads")));

  await setDoc(doc(adminNamedDb, "users", CO_ADMIN_UID), validProfile(CO_ADMIN_UID, "RM"));
  const now = new Date(Date.now() - 1000);
  await assertSucceeds(
    setDoc(doc(ownerNamedDb, "admins", CO_ADMIN_UID), {
      uid: CO_ADMIN_UID,
      isOwner: false,
      grantedBy: OWNER_ADMIN_UID,
      createdAt: now,
    })
  );
  await assertFails(deleteDoc(doc(coAdminNamedDb, "admins", OWNER_ADMIN_UID)));
  await assertFails(updateDoc(doc(coAdminNamedDb, "users", OWNER_ADMIN_UID), { role: "RM", updatedAt: now }));
  await assertSucceeds(deleteDoc(doc(ownerNamedDb, "admins", CO_ADMIN_UID)));
});

test("6. Named DB enforces immutable audit logs, read-only attendance, kill-switch, and blocked-user isolation", async () => {
  await seedOwnerAdminOnNamedDb();
  await setDoc(doc(adminNamedDb, "users", ALICE_UID), validProfile(ALICE_UID, "RM"));
  await setDoc(doc(adminNamedDb, "users", COO_UID), validProfile(COO_UID, "COO"));
  await setDoc(doc(adminNamedDb, "attendance", "hist_named_1"), {
    userId: ALICE_UID,
    dateKey: "2026-11-27",
    status: "CHECKED_OUT",
  });
  await setDoc(doc(adminNamedDb, "permission_catalog", "leads.create"), {
    permKey: "leads.create",
    featureEnabled: false,
  });

  const now = new Date(Date.now() - 1000);
  await assertFails(setDoc(doc(aliceNamedDb, "leads", "lead_killed"), validLead(ALICE_UID)));
  await assertFails(deleteDoc(doc(ownerNamedDb, "attendance", "hist_named_1")));

  await assertSucceeds(
    setDoc(doc(aliceNamedDb, "AuditLog", "audit_named_1"), {
      userId: ALICE_UID,
      timestamp: now,
      actionDescription: "Captured KYC preview",
      portal: "ANDROID",
      category: "LEAD",
    })
  );
  await assertFails(updateDoc(doc(aliceNamedDb, "AuditLog", "audit_named_1"), { actionDescription: "Tampered" }));
  await assertFails(getDocs(collection(aliceNamedDb, "AuditLog")));
  await assertSucceeds(getDocs(collection(cooNamedDb, "AuditLog")));

  await assertSucceeds(
    updateDoc(doc(ownerNamedDb, "users", ALICE_UID), {
      status: "ARCHIVED",
      archived: true,
      updatedAt: new Date(Date.now() - 50),
    })
  );
  await assertFails(getDocs(query(collection(aliceNamedDb, "leads"), where("ownerId", "==", ALICE_UID))));
});

test("7. Named DB restricts media_retention policy writes to Owner/Admin only and blocks storage secrets", async () => {
  await seedOwnerAdminOnNamedDb();
  await setDoc(doc(adminNamedDb, "users", ALICE_UID), validProfile(ALICE_UID, "RM"));
  await setDoc(doc(adminNamedDb, "users", COO_UID), validProfile(COO_UID, "COO"));
  await setDoc(doc(adminNamedDb, "user_permissions", COO_UID), {
    overrides: {
      "settings.manage": { effect: "ALLOW", actions: { view: true, edit: true } }
    }
  });

  // Non-admin COO even with settings.manage CANNOT modify media_retention
  await assertFails(
    setDoc(doc(cooNamedDb, "system_settings", "media_retention"), {
      enabled: true,
      retentionDays: 30,
      excludeKyc: true
    })
  );

  // Storage credentials CANNOT be written into system_settings/media_retention even by Owner
  await assertFails(
    setDoc(doc(ownerNamedDb, "system_settings", "media_retention"), {
      enabled: false,
      retentionDays: 30,
      secretAccessKey: "LEAKED_KEY"
    })
  );

  // Owner/Admin CAN save valid media_retention policy without secrets
  await assertSucceeds(
    setDoc(doc(ownerNamedDb, "system_settings", "media_retention"), {
      enabled: false,
      retentionDays: 30,
      eligibleCategories: ["LIVE_PROFILE_PHOTO", "LIVE_BUSINESS_PHOTO"],
      excludeKyc: true,
      kycRetentionApproved: false
    })
  );

  // Clients cannot tamper with media_cleanup_runs
  await assertFails(
    setDoc(doc(ownerNamedDb, "media_cleanup_runs", "run_spoof"), {
      runId: "run_spoof",
      deletedObjects: 0
    })
  );
  await assertSucceeds(getDocs(collection(ownerNamedDb, "media_cleanup_runs")));
  await assertFails(getDocs(collection(aliceNamedDb, "media_cleanup_runs")));
});

test("8. Named DB enforces geo.manage, dsa.manage, master code lengths, and delegated audit logs", async () => {
  await seedOwnerAdminOnNamedDb();
  await setDoc(doc(adminNamedDb, "users", ALICE_UID), validProfile(ALICE_UID, "RM"));
  await setDoc(doc(adminNamedDb, "users", COO_UID), validProfile(COO_UID, "COO"));
  await setDoc(doc(adminNamedDb, "user_permissions", COO_UID), {
    overrides: {
      "geo.manage": { effect: "ALLOW", actions: { edit: true, delete: true } },
      "dsa.manage": { effect: "ALLOW", actions: { edit: true, delete: true } }
    }
  });

  const now = new Date(Date.now() - 1000);

  // Regular RM without geo.manage or dsa.manage is denied
  await assertFails(
    setDoc(doc(aliceNamedDb, "geo_countries", "country_in"), {
      name: "India",
      code: "IN",
      active: true,
      archived: false,
      createdAt: now,
    })
  );
  await assertFails(
    setDoc(doc(aliceNamedDb, "dsa_partners", "dsa_101"), {
      dsaCode: "DSA-101",
      name: "Apex FinServe",
      mobile: "9876543210",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      active: true,
      archived: false,
      createdAt: now,
    })
  );

  // Country code < 2 chars is rejected even for geo.manage
  await assertFails(
    setDoc(doc(cooNamedDb, "geo_countries", "country_x"), {
      name: "XLand",
      code: "X",
      active: true,
      archived: false,
      createdAt: now,
    })
  );

  // Delegated geo.manage COO can create country, state, district, and write admin_audit_logs
  await assertSucceeds(
    setDoc(doc(cooNamedDb, "geo_countries", "country_in"), {
      name: "India",
      code: "IN",
      active: true,
      archived: false,
      createdAt: now,
    })
  );
  await assertSucceeds(
    setDoc(doc(cooNamedDb, "geo_states", "state_rj"), {
      countryId: "country_in",
      name: "Rajasthan",
      code: "RJ",
      active: true,
      archived: false,
      createdAt: now,
    })
  );
  await assertSucceeds(
    setDoc(doc(cooNamedDb, "geo_districts", "dist_jaipur"), {
      stateId: "state_rj",
      stateName: "Rajasthan",
      name: "Jaipur",
      active: true,
      archived: false,
      createdAt: now,
    })
  );
  await assertSucceeds(
    setDoc(doc(cooNamedDb, "admin_audit_logs", "log_geo_1"), {
      actorUid: COO_UID,
      actorName: "Aarav Sharma",
      targetType: "GEO_COUNTRY",
      targetId: "country_in",
      action: "UPSERT",
      reason: "Created India geography master",
      createdAt: now,
    })
  );

  // DSA partner rejects secret-bearing payloads even for dsa.manage
  await assertFails(
    setDoc(doc(cooNamedDb, "dsa_partners", "dsa_bad"), {
      dsaCode: "DSA-BAD",
      name: "Bad Partner",
      mobile: "9876543210",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      active: true,
      tempPassword: "leaked",
    })
  );

  // Delegated dsa.manage COO can create and delete DSA partners
  await assertSucceeds(
    setDoc(doc(cooNamedDb, "dsa_partners", "dsa_201"), {
      dsaCode: "DSA-201",
      name: "Apex FinServe",
      mobile: "9876543210",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      commissionRatePercent: 1.5,
      active: true,
      archived: false,
      createdAt: now,
    })
  );
  await assertSucceeds(deleteDoc(doc(cooNamedDb, "dsa_partners", "dsa_201")));
  await assertSucceeds(deleteDoc(doc(cooNamedDb, "geo_districts", "dist_jaipur")));
});

