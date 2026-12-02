const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const PROJECT_ID = "demo-flms-local-test";
const [storageHost, storagePortStr] = (
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || "127.0.0.1:9199"
).split(":");
const storagePort = parseInt(storagePortStr, 10);

const ALICE_UID = "alice_rm_1";
const BOB_UID = "bob_rm_2";
const BM_UID = "bm_west_1";
const ADMIN_UID = "admin_1";

let testEnv;

function payloadBytes(sizeBytes, fill = 0x41) {
  return new Uint8Array(sizeBytes).fill(fill);
}

async function clearStoragePrefix(ref) {
  const res = await ref.listAll();
  await Promise.all(res.items.map((item) => item.delete()));
  await Promise.all(res.prefixes.map((prefix) => clearStoragePrefix(prefix)));
}

before(async () => {
  const rules = fs.readFileSync("./storage.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: {
      rules,
      host: storageHost,
      port: storagePort,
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
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await clearStoragePrefix(ctx.storage().ref());
    });
  }
});

test("1. Unauthenticated user upload is denied across KYC, profile, and unmatched paths", async () => {
  const unauthStorage = testEnv.unauthenticatedContext().storage();

  await assertFails(
    unauthStorage
      .ref("leads/lead_1/documents/pan.jpg")
      .put(payloadBytes(1024), {
        contentType: "image/jpeg",
        customMetadata: { ownerId: ALICE_UID },
      })
  );

  await assertFails(
    unauthStorage
      .ref(`users/${ALICE_UID}/avatar.jpg`)
      .put(payloadBytes(1024), { contentType: "image/jpeg" })
  );

  await assertFails(
    unauthStorage
      .ref("unmatched/public.txt")
      .put(payloadBytes(64), { contentType: "text/plain" })
  );
});

test("2. Unauthenticated user download/read is denied for KYC docs and profile photos", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await s.ref("leads/lead_1/documents/kyc.jpg").put(payloadBytes(512), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    });
    await s.ref(`users/${ALICE_UID}/avatar.jpg`).put(payloadBytes(512), {
      contentType: "image/jpeg",
    });
  });

  const unauthStorage = testEnv.unauthenticatedContext().storage();
  await assertFails(unauthStorage.ref("leads/lead_1/documents/kyc.jpg").getDownloadURL());
  await assertFails(unauthStorage.ref("leads/lead_1/documents/kyc.jpg").getMetadata());
  await assertFails(unauthStorage.ref(`users/${ALICE_UID}/avatar.jpg`).getDownloadURL());
  await assertFails(unauthStorage.ref(`users/${ALICE_UID}/avatar.jpg`).getMetadata());
});

test("3. Employee can upload their own permitted KYC documents (image & PDF) and profile photo", async () => {
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();

  const imgRef = aliceStorage.ref("leads/lead_101/documents/aadhaar_front.jpg");
  await assertSucceeds(
    imgRef.put(payloadBytes(2048), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    })
  );

  const pdfRef = aliceStorage.ref("leads/lead_101/documents/bank_statement.pdf");
  await assertSucceeds(
    pdfRef.put(payloadBytes(4096), {
      contentType: "application/pdf",
      customMetadata: { ownerId: ALICE_UID },
    })
  );

  const profileRef = aliceStorage.ref(`users/${ALICE_UID}/profile.png`);
  await assertSucceeds(
    profileRef.put(payloadBytes(1024), {
      contentType: "image/png",
    })
  );

  const meta = await assertSucceeds(imgRef.getMetadata());
  assert.strictEqual(meta.customMetadata.ownerId, ALICE_UID);
});

test("4. Employee cannot read, download, or overwrite another employee's KYC or profile files", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await s.ref("leads/lead_alice/documents/pan.jpg").put(payloadBytes(512), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    });
    await s.ref(`users/${ALICE_UID}/avatar.jpg`).put(payloadBytes(512), {
      contentType: "image/jpeg",
    });
  });

  const bobStorage = testEnv.authenticatedContext(BOB_UID, { role: "RM" }).storage();

  await assertFails(bobStorage.ref("leads/lead_alice/documents/pan.jpg").getDownloadURL());
  await assertFails(bobStorage.ref("leads/lead_alice/documents/pan.jpg").getMetadata());
  await assertFails(
    bobStorage.ref("leads/lead_alice/documents/pan.jpg").updateMetadata({
      customMetadata: { ownerId: BOB_UID },
    })
  );

  await assertFails(bobStorage.ref(`users/${ALICE_UID}/avatar.jpg`).getDownloadURL());
  await assertFails(
    bobStorage.ref(`users/${ALICE_UID}/avatar.jpg`).put(payloadBytes(512), {
      contentType: "image/jpeg",
    })
  );
});

test("5. Unauthorized file deletion is denied for non-owners and unauthenticated callers", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await s.ref("leads/lead_alice/documents/pan.jpg").put(payloadBytes(512), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    });
    await s.ref(`users/${ALICE_UID}/avatar.jpg`).put(payloadBytes(512), {
      contentType: "image/jpeg",
    });
  });

  const unauthStorage = testEnv.unauthenticatedContext().storage();
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();
  const bobStorage = testEnv.authenticatedContext(BOB_UID, { role: "RM" }).storage();

  await assertFails(unauthStorage.ref("leads/lead_alice/documents/pan.jpg").delete());
  await assertFails(bobStorage.ref("leads/lead_alice/documents/pan.jpg").delete());
  await assertFails(bobStorage.ref(`users/${ALICE_UID}/avatar.jpg`).delete());

  // Owner can delete their own KYC document, and Admin can delete either
  await assertSucceeds(aliceStorage.ref("leads/lead_alice/documents/pan.jpg").delete());
});

test("6. KYC document ownership enforces matching ownerId metadata on create and read/update", async () => {
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();

  // Missing ownerId metadata fails
  await assertFails(
    aliceStorage.ref("leads/lead_own/documents/no_owner.jpg").put(payloadBytes(512), {
      contentType: "image/jpeg",
    })
  );

  // Spoofed ownerId metadata fails
  await assertFails(
    aliceStorage.ref("leads/lead_own/documents/spoof.jpg").put(payloadBytes(512), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: BOB_UID },
    })
  );

  // Matching ownerId succeeds for create, read, and updateMetadata
  const ownRef = aliceStorage.ref("leads/lead_own/documents/valid.jpg");
  await assertSucceeds(
    ownRef.put(payloadBytes(512), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    })
  );
  await assertSucceeds(ownRef.getDownloadURL());
  await assertSucceeds(
    ownRef.updateMetadata({
      customMetadata: { ownerId: ALICE_UID, docTag: "verified_local" },
    })
  );
});

test("7. Profile image ownership restricts writes to the profile owner or ADMIN (not other RMs or non-ADMIN BMs)", async () => {
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();
  const bobStorage = testEnv.authenticatedContext(BOB_UID, { role: "RM" }).storage();
  const bmStorage = testEnv.authenticatedContext(BM_UID, { role: "BM" }).storage();

  await assertSucceeds(
    aliceStorage.ref(`users/${ALICE_UID}/photo.jpg`).put(payloadBytes(1024), {
      contentType: "image/jpeg",
    })
  );
  await assertSucceeds(aliceStorage.ref(`users/${ALICE_UID}/photo.jpg`).getDownloadURL());

  await assertFails(
    bobStorage.ref(`users/${ALICE_UID}/other.jpg`).put(payloadBytes(1024), {
      contentType: "image/jpeg",
    })
  );
  // Manager (BM) can read profile photo per isManagerOrAdmin(), but cannot write another user's photo
  await assertSucceeds(bmStorage.ref(`users/${ALICE_UID}/photo.jpg`).getDownloadURL());
  await assertFails(
    bmStorage.ref(`users/${ALICE_UID}/bm_overwrite.jpg`).put(payloadBytes(1024), {
      contentType: "image/jpeg",
    })
  );
});

test("8. Maximum permitted file size limits (5MB KYC, 2MB profile, >0 bytes) are enforced", async () => {
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();

  // 0-byte rejected
  await assertFails(
    aliceStorage.ref("leads/lead_size/documents/empty.jpg").put(payloadBytes(0), {
      contentType: "image/jpeg",
      customMetadata: { ownerId: ALICE_UID },
    })
  );
  await assertFails(
    aliceStorage.ref(`users/${ALICE_UID}/empty.jpg`).put(payloadBytes(0), {
      contentType: "image/jpeg",
    })
  );

  // Exactly 5 MiB allowed for KYC; 5 MiB + 1 byte rejected
  await assertSucceeds(
    aliceStorage.ref("leads/lead_size/documents/max_5mb.pdf").put(payloadBytes(5 * 1024 * 1024), {
      contentType: "application/pdf",
      customMetadata: { ownerId: ALICE_UID },
    })
  );
  await assertFails(
    aliceStorage
      .ref("leads/lead_size/documents/over_5mb.pdf")
      .put(payloadBytes(5 * 1024 * 1024 + 1), {
        contentType: "application/pdf",
        customMetadata: { ownerId: ALICE_UID },
      })
  );

  // Exactly 2 MiB allowed for profile; 2 MiB + 1 byte rejected
  await assertSucceeds(
    aliceStorage.ref(`users/${ALICE_UID}/max_2mb.jpg`).put(payloadBytes(2 * 1024 * 1024), {
      contentType: "image/jpeg",
    })
  );
  await assertFails(
    aliceStorage.ref(`users/${ALICE_UID}/over_2mb.jpg`).put(payloadBytes(2 * 1024 * 1024 + 1), {
      contentType: "image/jpeg",
    })
  );
});

test("9. Invalid file content types are rejected per path rules", async () => {
  const aliceStorage = testEnv.authenticatedContext(ALICE_UID, { role: "RM" }).storage();

  // KYC path rejects text/plain, application/zip, application/javascript
  for (const [ext, contentType] of [
    ["notes.txt", "text/plain"],
    ["archive.zip", "application/zip"],
    ["script.js", "application/javascript"],
  ]) {
    await assertFails(
      aliceStorage.ref(`leads/lead_types/documents/${ext}`).put(payloadBytes(256), {
        contentType,
        customMetadata: { ownerId: ALICE_UID },
      })
    );
  }

  // Profile photo path only permits image/* (rejects PDF and text/plain)
  await assertFails(
    aliceStorage.ref(`users/${ALICE_UID}/doc.pdf`).put(payloadBytes(256), {
      contentType: "application/pdf",
    })
  );
  await assertFails(
    aliceStorage.ref(`users/${ALICE_UID}/bio.txt`).put(payloadBytes(256), {
      contentType: "text/plain",
    })
  );
});

test("10. Admin/Manager access and default-deny unmatched paths match actual storage.rules", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.storage().ref("leads/lead_mgr/documents/kyc.pdf").put(payloadBytes(512), {
      contentType: "application/pdf",
      customMetadata: { ownerId: ALICE_UID },
    });
  });

  const bmStorage = testEnv.authenticatedContext(BM_UID, { role: "BM" }).storage();
  const adminStorage = testEnv.authenticatedContext(ADMIN_UID, { role: "ADMIN" }).storage();

  // Manager (BM) can read & update employee KYC document
  await assertSucceeds(bmStorage.ref("leads/lead_mgr/documents/kyc.pdf").getDownloadURL());
  await assertSucceeds(
    bmStorage.ref("leads/lead_mgr/documents/kyc.pdf").updateMetadata({
      customMetadata: { ownerId: ALICE_UID, reviewedBy: BM_UID },
    })
  );

  // Admin can read, delete KYC document, and write/read user profile photo
  await assertSucceeds(
    adminStorage.ref(`users/${ALICE_UID}/admin_set.jpg`).put(payloadBytes(512), {
      contentType: "image/jpeg",
    })
  );
  await assertSucceeds(adminStorage.ref(`users/${ALICE_UID}/admin_set.jpg`).getDownloadURL());
  await assertSucceeds(adminStorage.ref("leads/lead_mgr/documents/kyc.pdf").delete());

  // Unmatched paths are denied even for ADMIN
  await assertFails(
    adminStorage.ref("exports/secret.csv").put(payloadBytes(128), {
      contentType: "text/csv",
    })
  );
});
