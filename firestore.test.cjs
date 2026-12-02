const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-flms-audit";
const ALICE_UID = "alice_rm_1";
const BOB_UID = "bob_rm_2";
const BM_WEST_UID = "bm_west_1";
const BM_NCR_UID = "bm_ncr_1";
const COO_UID = "coo_global_1";
const OWNER_ADMIN_UID = "owner_admin_1";
const CO_ADMIN_UID = "co_admin_2";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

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

async function seedOwnerAdmin() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("admins").doc(OWNER_ADMIN_UID).set({
      uid: OWNER_ADMIN_UID,
      isOwner: true,
      email: "owner@flms.test",
      createdAt: new Date(Date.now() - 5000),
    });
    await db.collection("users").doc(OWNER_ADMIN_UID).set(
      validProfile(OWNER_ADMIN_UID, "ADMIN", "br_mumbai_west", "Mumbai West", "ACTIVE", {
        email: "owner@flms.test",
      })
    );
  });
}

function ownerAdminContext() {
  return testEnv.authenticatedContext(OWNER_ADMIN_UID, {
    email: "owner@flms.test",
    email_verified: true,
  });
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("1. Unauthenticated users cannot read or write collections; password reset request create-only validated", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const now = new Date(Date.now() - 1000);
  await assertFails(unauthDb.collection("leads").get());
  await assertFails(unauthDb.collection("tasks").get());
  await assertFails(unauthDb.collection("branches").get());
  await assertFails(unauthDb.collection("geo_countries").get());
  await assertFails(unauthDb.collection("geo_states").get());
  await assertFails(unauthDb.collection("geo_districts").get());
  await assertFails(unauthDb.collection("ui_field_configs").get());
  await assertFails(unauthDb.collection("password_reset_requests").get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID)));

  // Strictly validated password_reset_requests write works without granting read access or password secret storage
  await assertSucceeds(
    unauthDb.collection("password_reset_requests").doc("req_1").set({
      loginId: "alice.rm",
      employeeName: "Alice",
      contactNote: "Forgot password after device wipe",
      portal: "ANDROID",
      status: "PENDING",
      createdAt: now,
    })
  );
  await assertFails(
    unauthDb.collection("password_reset_requests").doc("req_bad").set({
      loginId: "alice.rm",
      status: "PENDING",
      tempPassword: "leaked",
      createdAt: now,
    })
  );
});

test("2. User profile: no-password-secrets enforced; owner create/update works; role escalation blocked", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();

  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).set({
      ...validProfile(ALICE_UID, "RM"),
      tempPassword: "NeverStorePasswords",
    })
  );

  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM")));
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(bobDb.collection("users").doc(BOB_UID).set(validProfile(BOB_UID, "ADMIN")));

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      biometricEnabled: true,
      mustChangePassword: false,
      tempPasswordUsed: true,
      name: "Aarav K. Sharma",
      mobile: "9988776655",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      role: "ADMIN",
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("3. 4-status Lead lifecycle: OPEN, PENDING, APPROVED, REJECTED accepted; legacy statuses rejected on write", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();

  // Legacy statuses must fail new creation
  for (const legacyStatus of ["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "DISBURSED"]) {
    await assertFails(aliceDb.collection("leads").doc(`lead_bad_${legacyStatus}`).set(validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", legacyStatus)));
  }

  // Valid 4-status creation (OPEN)
  await assertSucceeds(aliceDb.collection("leads").doc("lead_1").set(validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", "OPEN")));
  await assertSucceeds(aliceDb.collection("leads").doc("lead_1").update({ status: "PENDING", updatedAt: new Date(Date.now() - 400) }));

  // Bob cannot read or update Alice's lead
  await assertFails(bobDb.collection("leads").doc("lead_1").get());

  // Transition to APPROVED with independent disbursement figures
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").update({
      status: "APPROVED",
      sanctionedAmount: 950000,
      disbursedAmount: 900000,
      disbursedAt: new Date(Date.now() - 200),
      dsaCommissionPercent: 1.5,
      dsaCommissionAmount: 13500,
      dsaPayoutStatus: "PENDING",
      lastRemark: "Approved & disbursed via NEFT",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Reject lead locks non-admin updates
  await assertSucceeds(aliceDb.collection("leads").doc("lead_2").set(validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", "OPEN")));
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_2").update({
      status: "REJECTED",
      lastRemark: "Low FOIR",
      updatedAt: new Date(Date.now() - 50),
    })
  );
  await assertFails(
    aliceDb.collection("leads").doc("lead_2").update({
      status: "OPEN",
      updatedAt: new Date(Date.now() - 10),
    })
  );
});

test("4. Admin Privilege & Primary Owner Protection: no hardcoded email bypass; owner cannot be demoted/deleted", async () => {
  await seedOwnerAdmin();

  // Hardcoded email without /admins doc or active role MUST NOT grant admin access anymore!
  const spoofEmailDb = testEnv.authenticatedContext("random_uid", {
    email: "pawankeshari1999@gmail.com",
    email_verified: true,
  }).firestore();
  await assertFails(spoofEmailDb.collection("leads").get());

  // Seed a co-admin
  const ownerDb = ownerAdminContext().firestore();
  const now = new Date(Date.now() - 1000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("users").doc(CO_ADMIN_UID).set(validProfile(CO_ADMIN_UID, "RM"));
  });

  await assertSucceeds(
    ownerDb.collection("admins").doc(CO_ADMIN_UID).set({
      uid: CO_ADMIN_UID,
      isOwner: false,
      grantedBy: OWNER_ADMIN_UID,
      createdAt: now,
    })
  );
  await assertSucceeds(ownerDb.collection("users").doc(CO_ADMIN_UID).update({ role: "ADMIN", updatedAt: now }));

  const coAdminDb = testEnv.authenticatedContext(CO_ADMIN_UID).firestore();
  await assertSucceeds(coAdminDb.collection("leads").get());

  // Co-admin CANNOT delete or demote primary owner!
  await assertFails(coAdminDb.collection("admins").doc(OWNER_ADMIN_UID).delete());
  await assertFails(coAdminDb.collection("users").doc(OWNER_ADMIN_UID).update({ status: "INACTIVE", updatedAt: now }));
  await assertFails(coAdminDb.collection("users").doc(OWNER_ADMIN_UID).update({ role: "RM", updatedAt: now }));
  await assertFails(coAdminDb.collection("users").doc(OWNER_ADMIN_UID).delete());

  // Owner CAN revoke co-admin cleanly
  await assertSucceeds(ownerDb.collection("admins").doc(CO_ADMIN_UID).delete());
  await assertSucceeds(ownerDb.collection("users").doc(CO_ADMIN_UID).update({ role: "BM", updatedAt: now }));
});

test("5. Attendance archived strictly read-only: new writes & deletes rejected even by Admin", async () => {
  await seedOwnerAdmin();
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ownerDb = ownerAdminContext().firestore();
  const now = new Date(Date.now() - 1000);

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("attendance").doc("hist_1").set({
      userId: ALICE_UID,
      employeeName: "Aarav Sharma",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      dateKey: "2026-11-27",
      status: "CHECKED_OUT",
    });
  });

  // Historical archive preserved read-only
  await assertSucceeds(aliceDb.collection("attendance").doc("hist_1").get());
  await assertSucceeds(ownerDb.collection("attendance").doc("hist_1").get());

  // New writes / updates / deletes blocked across all users
  await assertFails(aliceDb.collection("attendance").doc("new_att").set({ userId: ALICE_UID, dateKey: "2026-12-01", createdAt: now }));
  await assertFails(ownerDb.collection("attendance").doc("hist_1").update({ status: "MODIFIED" }));
  await assertFails(ownerDb.collection("attendance").doc("hist_1").delete());
});

test("6. Task Management: create, priority, status OPEN/IN_PROGRESS/COMPLETED, manager assignment & reassignment, audit history", async () => {
  await seedOwnerAdmin();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM", "br_mumbai_west", "Mumbai West"));
    await db.collection("users").doc(BOB_UID).set(validProfile(BOB_UID, "RM", "br_mumbai_west", "Mumbai West"));
    await db.collection("users").doc(BM_WEST_UID).set(validProfile(BM_WEST_UID, "BM", "br_mumbai_west", "Mumbai West"));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const bmDb = testEnv.authenticatedContext(BM_WEST_UID).firestore();
  const now = new Date(Date.now() - 1000);

  // Self task creation succeeds
  await assertSucceeds(
    aliceDb.collection("tasks").doc("task_1").set({
      ownerId: ALICE_UID,
      ownerName: "Aarav Sharma",
      assignedByUid: ALICE_UID,
      assignedByName: "Aarav Sharma",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      title: "Verify GST returns for Apex Traders",
      description: "Collect FY25-26 GSTR-3B returns",
      taskType: "DOCS",
      priority: "HIGH",
      status: "OPEN",
      dueAt: new Date(Date.now() + 86400000),
      dueLabel: "Tomorrow, 5:00 PM",
      completed: false,
      createdAt: now,
      updatedAt: now,
    })
  );

  // Alice updates progress to IN_PROGRESS and logs immutable task history
  await assertSucceeds(
    aliceDb.collection("tasks").doc("task_1").update({
      status: "IN_PROGRESS",
      updatedAt: new Date(Date.now() - 200),
    })
  );
  await assertSucceeds(
    aliceDb.collection("tasks").doc("task_1").collection("history").doc("th_1").set({
      actorId: ALICE_UID,
      actorName: "Aarav Sharma",
      action: "STATUS_UPDATED",
      status: "IN_PROGRESS",
      remark: "Started document check",
      createdAt: now,
    })
  );
  await assertFails(aliceDb.collection("tasks").doc("task_1").collection("history").doc("th_1").delete());

  // RM cannot reassign own task to Bob if permission missing; BM of same branch CAN reassign
  await assertFails(
    aliceDb.collection("tasks").doc("task_1").update({
      ownerId: BOB_UID,
      updatedAt: new Date(Date.now() - 100),
    })
  );
  await assertSucceeds(
    bmDb.collection("tasks").doc("task_1").update({
      ownerId: BOB_UID,
      ownerName: "Bob Verma",
      status: "OPEN",
      updatedAt: new Date(Date.now() - 100),
    })
  );
  await assertSucceeds(bobDb.collection("tasks").doc("task_1").update({ status: "COMPLETED", completed: true, updatedAt: new Date(Date.now() - 50) }));
});

test("7. Geography Hierarchy & A-to-Z UI Field Configs: Admin CRUD allowed; non-Admin read-only", async () => {
  await seedOwnerAdmin();
  const ownerDb = ownerAdminContext().firestore();
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const now = new Date(Date.now() - 1000);

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM"));
  });

  await assertSucceeds(
    ownerDb.collection("geo_countries").doc("country_in").set({
      name: "India",
      code: "IN",
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    ownerDb.collection("geo_states").doc("state_mh").set({
      countryId: "country_in",
      countryName: "India",
      name: "Maharashtra",
      code: "MH",
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    ownerDb.collection("geo_districts").doc("dist_mum").set({
      countryId: "country_in",
      stateId: "state_mh",
      stateName: "Maharashtra",
      name: "Mumbai Suburban",
      code: "MUM_SUB",
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
  );

  await assertSucceeds(aliceDb.collection("geo_states").get());
  await assertFails(aliceDb.collection("geo_countries").doc("country_in").update({ active: false }));
  await assertFails(aliceDb.collection("geo_districts").doc("dist_mum").delete());

  await assertSucceeds(
    ownerDb.collection("ui_field_configs").doc("ROLE_RM").set({
      targetType: "ROLE",
      targetId: "RM",
      fields: {
        panNumber: { visible: true, required: false, editable: true },
        dsaId: { visible: true, required: false, editable: true },
      },
      updatedAt: now,
    })
  );
  await assertSucceeds(aliceDb.collection("ui_field_configs").get());
  await assertFails(aliceDb.collection("ui_field_configs").doc("ROLE_RM").delete());
});

test("8. Inactive/Archived employee isolation, Kill-Switch & Branch scoping remain intact", async () => {
  await seedOwnerAdmin();
  const ownerDb = ownerAdminContext().firestore();
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bmWestDb = testEnv.authenticatedContext(BM_WEST_UID).firestore();
  const bmNcrDb = testEnv.authenticatedContext(BM_NCR_UID).firestore();
  const cooDb = testEnv.authenticatedContext(COO_UID).firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM", "br_mumbai_west", "Mumbai West"));
    await db.collection("users").doc(BM_WEST_UID).set(validProfile(BM_WEST_UID, "BM", "br_mumbai_west", "Mumbai West"));
    await db.collection("users").doc(BM_NCR_UID).set(validProfile(BM_NCR_UID, "CPA", "br_delhi_ncr", "Delhi NCR"));
    await db.collection("users").doc(COO_UID).set(validProfile(COO_UID, "COO", "br_mumbai_west", "Mumbai West"));
    await db.collection("leads").doc("lead_west").set(validLead(ALICE_UID, "br_mumbai_west", "Mumbai West", "OPEN"));
    await db.collection("leads").doc("lead_ncr").set(validLead(BOB_UID, "br_delhi_ncr", "Delhi NCR", "PENDING"));
    await db.collection("permission_catalog").doc("leads.create").set({ permKey: "leads.create", featureEnabled: false });
  });

  // Kill-switch blocks RM from creating lead
  await assertFails(aliceDb.collection("leads").doc("lead_killed").set(validLead(ALICE_UID)));

  // Re-enable feature
  await assertSucceeds(ownerDb.collection("permission_catalog").doc("leads.create").update({ featureEnabled: true }));
  await assertSucceeds(aliceDb.collection("leads").doc("lead_ok").set(validLead(ALICE_UID)));

  // Branch manager scoping
  await assertSucceeds(bmWestDb.collection("leads").where("branchId", "==", "br_mumbai_west").get());
  await assertFails(bmWestDb.collection("leads").doc("lead_ncr").get());
  await assertSucceeds(bmNcrDb.collection("leads").where("branchId", "==", "br_delhi_ncr").get());
  await assertSucceeds(cooDb.collection("leads").get());

  // Archiving blocks user immediately
  await assertSucceeds(ownerDb.collection("users").doc(ALICE_UID).update({ status: "ARCHIVED", archived: true, updatedAt: new Date(Date.now() - 100) }));
  await assertFails(aliceDb.collection("leads").where("ownerId", "==", ALICE_UID).get());
});

test("9. Cross-app AuditLog collection enforces userId binding, immutability, no-secrets, and read access", async () => {
  await seedOwnerAdmin();
  const ownerDb = ownerAdminContext().firestore();
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const cooDb = testEnv.authenticatedContext(COO_UID).firestore();
  const now = new Date(Date.now() - 1000);

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM"));
    await db.collection("users").doc(COO_UID).set(validProfile(COO_UID, "COO"));
  });

  // Active employee can append own AuditLog entry
  await assertSucceeds(
    aliceDb.collection("AuditLog").doc("log_1").set({
      userId: ALICE_UID,
      timestamp: now,
      actionDescription: "Created lead FLMS-2026-0099 via Staff Web",
      portal: "STAFF_WEB",
      category: "LEAD",
    })
  );

  // Admin can append AuditLog entry
  await assertSucceeds(
    ownerDb.collection("AuditLog").doc("log_2").set({
      userId: OWNER_ADMIN_UID,
      timestamp: now,
      actionDescription: "Provisioned employee priya.rm (RM)",
      portal: "ADMIN_PANEL",
      category: "EMPLOYEE",
    })
  );

  // Cannot spoof another userId or attach password secrets
  await assertFails(
    aliceDb.collection("AuditLog").doc("log_spoof").set({
      userId: BOB_UID,
      timestamp: now,
      actionDescription: "Spoofed action",
    })
  );
  await assertFails(
    ownerDb.collection("AuditLog").doc("log_secret").set({
      userId: OWNER_ADMIN_UID,
      timestamp: now,
      actionDescription: "Employee created",
      password: "LeakyPassword!1",
    })
  );

  // Update & delete strictly blocked (immutable)
  await assertFails(aliceDb.collection("AuditLog").doc("log_1").update({ actionDescription: "Tampered" }));
  await assertFails(ownerDb.collection("AuditLog").doc("log_1").delete());

  // RM cannot read global AuditLog; COO with audit.view & Admin CAN read
  await assertFails(aliceDb.collection("AuditLog").get());
  await assertSucceeds(cooDb.collection("AuditLog").get());
  await assertSucceeds(ownerDb.collection("AuditLog").get());
});

