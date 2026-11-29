const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_rm_1";
const BOB_UID = "bob_rm_2";
const ADMIN_UID = "admin_1";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function validProfile(uid, role = "RM") {
  const now = new Date(Date.now() - 2000);
  return {
    userId: uid,
    employeeId: "EMP-0142",
    name: "Aarav Sharma",
    email: "aarav@flms.test",
    mobile: "9876543210",
    role,
    designation: "Relationship Manager",
    branchId: "br_mumbai_west",
    branchName: "Mumbai West",
    reportsTo: "Priya Nair",
    monthlyTarget: 20,
    monthlyVolumeTarget: 5000000,
    biometricEnabled: false,
    notificationsEnabled: true,
    darkThemeEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
}

function validLead(ownerId) {
  const now = new Date(Date.now() - 2000);
  return {
    leadNumber: "FLMS-000001",
    ownerId,
    ownerName: "Aarav Sharma",
    branchId: "br_mumbai_west",
    branchName: "Mumbai West",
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
    status: "NEW",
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

function adminContext() {
  return testEnv.authenticatedContext(ADMIN_UID, {
    email: "pawankeshari1999@gmail.com",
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

test("Unauthenticated users cannot read or write any collection", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("leads").get());
  await assertFails(unauthDb.collection("tasks").get());
  await assertFails(unauthDb.collection("branches").get());
  await assertFails(unauthDb.collection("dsa_partners").get());
  await assertFails(unauthDb.collection("alerts").get());
  await assertFails(unauthDb.collection("attendance").get());
  await assertFails(unauthDb.collection("site_visits").get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID)));
});

test("User profile: owner create/update works; role escalation and cross-user read fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();

  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).set(validProfile(ALICE_UID, "RM")));
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(bobDb.collection("users").doc(BOB_UID).set(validProfile(BOB_UID, "ADMIN")));

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      biometricEnabled: true,
      darkThemeEnabled: true,
      name: "Aarav K. Sharma",
      designation: "Senior Relationship Manager",
      mobile: "9988776655",
      monthlyVolumeTarget: 8000000,
      fcmToken: "fcm_sample_token_123",
      photoBase64: "ZmFrZV9qcGVnX2RhdGE=",
      photoLocalPath: "/data/user/0/app/files/profile_photos/avatar.jpg",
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

test("Lead creation, atomic sequence, filtered list, disbursement/payout, and rejection lock", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();

  await assertSucceeds(
    aliceDb.collection("counters").doc("lead_sequence").set({
      nextNumber: 1,
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertSucceeds(
    aliceDb.collection("counters").doc("lead_sequence").update({
      nextNumber: 2,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("counters").doc("lead_sequence").update({
      nextNumber: 99,
      updatedAt: new Date(Date.now() - 200),
    })
  );

  await assertSucceeds(aliceDb.collection("leads").doc("lead_1").set(validLead(ALICE_UID)));

  await assertFails(
    aliceDb.collection("leads").doc("lead_bad").set({
      ...validLead(ALICE_UID),
      id: "lead_bad",
    })
  );

  await assertSucceeds(aliceDb.collection("leads").where("ownerId", "==", ALICE_UID).get());
  await assertFails(aliceDb.collection("leads").get());

  await assertFails(bobDb.collection("leads").doc("lead_1").get());
  await assertFails(
    bobDb.collection("leads").doc("lead_1").update({
      status: "APPROVED",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Record sanction, disbursement, and DSA payout
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").update({
      status: "DISBURSED",
      sanctionedAmount: 950000,
      disbursedAmount: 900000,
      disbursedAt: new Date(Date.now() - 200),
      dsaCommissionPercent: 1.5,
      dsaCommissionAmount: 13500,
      dsaPayoutStatus: "PENDING",
      lastRemark: "Disbursed via NEFT",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Payout update allowed even after DISBURSED; reverting status to NEW after REJECTED fails
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").update({
      dsaPayoutStatus: "PAID",
      updatedAt: new Date(Date.now() - 100),
    })
  );

  await assertSucceeds(aliceDb.collection("leads").doc("lead_2").set(validLead(ALICE_UID)));
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_2").update({
      status: "REJECTED",
      lastRemark: "Low FOIR",
      updatedAt: new Date(Date.now() - 50),
    })
  );
  await assertFails(
    aliceDb.collection("leads").doc("lead_2").update({
      status: "NEW",
      updatedAt: new Date(Date.now() - 10),
    })
  );
});

test("Admin/Manager Portal: list all leads, reassign owner, review/reject KYC, and manage DSAs", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const admDb = adminContext().firestore();
  const now = new Date(Date.now() - 1000);

  await assertSucceeds(aliceDb.collection("leads").doc("lead_1").set(validLead(ALICE_UID)));
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").collection("documents").doc("d1").set({
      ownerId: ALICE_UID,
      docType: "PAN_CARD",
      fileName: "pan.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 50000,
      localPath: "/tmp/pan.jpg",
      storagePath: "leads/lead_1/documents/PAN_CARD",
      checksumSha256: "abcdef1234567890abcdef1234567890",
      previewBase64: "ZmFrZV9wcmV2aWV3",
      verificationStatus: "PENDING",
      consentVerified: true,
      captureSource: "DOCUMENT_PICKER",
      createdAt: now,
    })
  );

  // Admin lists all leads and reassigns lead_1 to Bob
  await assertSucceeds(admDb.collection("leads").get());
  await assertSucceeds(
    admDb.collection("leads").doc("lead_1").update({
      ownerId: BOB_UID,
      ownerName: "Bob Verma",
      status: "APPROVED",
      lastRemark: "Approved & reassigned by Admin",
      updatedAt: new Date(Date.now() - 300),
    })
  );

  // Admin reviews KYC doc (rejected for blur)
  await assertSucceeds(
    admDb.collection("leads").doc("lead_1").collection("documents").doc("d1").update({
      verificationStatus: "REJECTED",
      rejectionReason: "PAN text blurry, please re-upload",
      reviewedBy: "Admin",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Non-admin cannot modify DSA partner
  await assertSucceeds(
    admDb.collection("dsa_partners").doc("dsa_1").set({
      dsaCode: "DSA-104",
      name: "FinEdge Associates",
      mobile: "9876500001",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      commissionRatePercent: 1.5,
      active: true,
      createdAt: now,
    })
  );
  await assertFails(aliceDb.collection("dsa_partners").doc("dsa_1").update({ active: false }));
});

test("Lead subcollections: owner KYC re-upload and expanded history types succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const now = new Date(Date.now() - 1000);

  await assertSucceeds(aliceDb.collection("leads").doc("lead_1").set(validLead(ALICE_UID)));

  // Call log history entry
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").collection("history").doc("h_call").set({
      ownerId: ALICE_UID,
      type: "CALL_LOG",
      status: "NEW",
      remark: "Connected 2m 10s - customer will send bank statement",
      followUpDateLabel: "Tomorrow, 11:00 AM",
      followUpType: "CALL",
      actorName: "Aarav Sharma",
      actorId: ALICE_UID,
      createdAt: now,
    })
  );

  // Owner uploads and re-uploads KYC document
  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").collection("documents").doc("d_pan").set({
      ownerId: ALICE_UID,
      docType: "PAN_CARD",
      fileName: "pan_v1.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 40000,
      localPath: "/tmp/pan_v1.jpg",
      storagePath: "leads/lead_1/documents/PAN_CARD",
      checksumSha256: "abcdef1234567890abcdef1234567890",
      verificationStatus: "PENDING",
      consentVerified: true,
      captureSource: "DOCUMENT_PICKER",
      createdAt: now,
    })
  );

  await assertSucceeds(
    aliceDb.collection("leads").doc("lead_1").collection("documents").doc("d_pan").update({
      fileName: "pan_v2.jpg",
      sizeBytes: 45000,
      localPath: "/tmp/pan_v2.jpg",
      checksumSha256: "1234567890abcdef1234567890abcdef",
      previewBase64: "bmV3X3ByZXZpZXc=",
      verificationStatus: "PENDING",
      rejectionReason: "",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Live photo still requires CAMERA_ONLY
  await assertFails(
    aliceDb.collection("leads").doc("lead_1").collection("documents").doc("d_live").set({
      ownerId: ALICE_UID,
      docType: "LIVE_PROFILE_PHOTO",
      fileName: "gallery.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 102400,
      localPath: "/tmp/gallery.jpg",
      storagePath: "leads/lead_1/documents/LIVE_PROFILE_PHOTO",
      checksumSha256: "abcdef1234567890abcdef1234567890",
      consentVerified: true,
      captureSource: "DOCUMENT_PICKER",
      createdAt: now,
    })
  );
});

test("Alerts, Attendance, Site Visits, and Tasks isolate users properly", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const now = new Date(Date.now() - 1000);

  // Alerts
  await assertSucceeds(
    aliceDb.collection("alerts").doc("a1").set({
      recipientId: ALICE_UID,
      leadId: "lead_1",
      leadNumber: "FLMS-000001",
      title: "Overdue follow-up",
      message: "Call Apex Traders is overdue",
      alertType: "TASK_OVERDUE",
      read: false,
      actorName: "System",
      createdAt: now,
    })
  );
  await assertSucceeds(aliceDb.collection("alerts").where("recipientId", "==", ALICE_UID).get());
  await assertFails(bobDb.collection("alerts").doc("a1").get());
  await assertSucceeds(aliceDb.collection("alerts").doc("a1").update({ read: true }));

  // Attendance
  const attId = `${ALICE_UID}_2026-11-27`;
  await assertSucceeds(
    aliceDb.collection("attendance").doc(attId).set({
      userId: ALICE_UID,
      employeeName: "Aarav Sharma",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      dateKey: "2026-11-27",
      status: "CHECKED_IN",
      checkInAt: now,
      checkInLat: 19.1136,
      checkInLng: 72.8697,
      checkInAccuracyMeters: 10.0,
      checkInAddress: "19.1136, 72.8697",
      visitCount: 0,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertFails(bobDb.collection("attendance").doc(attId).get());
  await assertSucceeds(
    aliceDb.collection("attendance").doc(attId).update({
      status: "CHECKED_OUT",
      checkOutAt: new Date(Date.now() - 200),
      checkOutLat: 19.114,
      checkOutLng: 72.87,
      visitCount: 2,
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Site visit
  await assertSucceeds(
    aliceDb.collection("site_visits").doc("sv1").set({
      ownerId: ALICE_UID,
      ownerName: "Aarav Sharma",
      leadId: "lead_1",
      leadNumber: "FLMS-000001",
      customerName: "Apex Traders",
      branchName: "Mumbai West",
      latitude: 19.1136,
      longitude: 72.8697,
      accuracyMeters: 8.5,
      distanceFromLeadMeters: 15,
      notes: "Verified shop premises & stock",
      checkedInAt: now,
    })
  );
  await assertFails(bobDb.collection("site_visits").doc("sv1").get());
});

test("Email spoofing protection: unverified email matching admin fails", async () => {
  const spoofedDb = testEnv
    .authenticatedContext("spoof_uid", {
      email: "pawankeshari1999@gmail.com",
      email_verified: false,
    })
    .firestore();
  await assertFails(spoofedDb.collection("leads").get());
});
