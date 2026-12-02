# FLMS Secure Local Admin Provisioning CLI — Windows Workstation Guide

The **FLMS Local Admin Provisioning CLI** provisions FLMS employee accounts and single-use temporary passwords from an authorized administrator's Windows workstation without embedding service account JSON keys or client-side account creation.

- **Firebase Project ID:** `gen-lang-client-0724026716`
- **Named Firestore Database ID:** `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`

---

## 1. Install Prerequisites (Windows PowerShell)

1. **Node.js v22 LTS (or newer supported LTS):**
   ```powershell
   winget install OpenJS.NodeJS.LTS
   # Restart PowerShell, then verify:
   node -v
   npm -v
   ```
2. **Firebase CLI** (used for local emulator testing and project verification; never run `firebase deploy` unless explicitly authorized):
   ```powershell
   npm install -g firebase-tools
   firebase --version
   ```
3. **Google Cloud CLI (`gcloud`):**
   ```powershell
   winget install Google.CloudSDK
   # Restart PowerShell, then verify:
   gcloud --version
   ```
4. **Install pinned CLI dependencies:**
   ```powershell
   cd tools\flms-admin-cli
   npm ci
   ```

---

## 2. Create & Secure Desktop OAuth 2.0 Client ID (Required for Firebase Auth ADC)

Firebase Authentication Admin APIs (`firebaseauth.users.*` / `identitytoolkit.googleapis.com`) reject default `gcloud` OAuth client credentials from `gcloud auth application-default login`. You **must** authenticate Application Default Credentials (ADC) using your project's own **Desktop app** OAuth 2.0 Client ID:

1. Open **Google Cloud Console** → select project **`gen-lang-client-0724026716`**.
2. Go to **APIs & Services → Credentials → + Create Credentials → OAuth client ID**.
   *(If prompted to configure the OAuth consent screen first, set **Internal** or add your admin Google email as a **Test user** under External.)*
3. Choose **Application type:** `Desktop app`, name it `FLMS Local Admin CLI Desktop`, and click **Create**.
4. Click **Download JSON**.
5. Store the downloaded file **outside** the Git repository at:
   `C:\FLMS-Secrets\flms-adc-oauth-client.json`
   > **CRITICAL:** Never copy `flms-adc-oauth-client.json` into the repository folder, never commit it to Git, and never print its `client_secret` or OAuth tokens in terminal logs.
6. **Lock down Windows NTFS file permissions** so only your Windows user account can read the secret directory and JSON file:
   ```powershell
   New-Item -ItemType Directory -Path "C:\FLMS-Secrets" -Force | Out-Null
   # Move your downloaded file to C:\FLMS-Secrets\flms-adc-oauth-client.json, then restrict ACLs:
   icacls "C:\FLMS-Secrets" /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F"
   icacls "C:\FLMS-Secrets\flms-adc-oauth-client.json" /inheritance:r /grant:r "$($env:USERNAME):F"
   ```

---

## 3. Authenticate Human Operator ADC & Set Quota Project

Sign in with your **human** Google administrator account (never use a service account JSON key or `GOOGLE_APPLICATION_CREDENTIALS`):

```powershell
# Ensure no static service account key or emulator overrides leak into this shell
Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS -ErrorAction SilentlyContinue
Remove-Item Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
Remove-Item Env:FIREBASE_AUTH_EMULATOR_HOST -ErrorAction SilentlyContinue

# 1. Authenticate gcloud CLI and select the FLMS project
gcloud auth login
gcloud config set project gen-lang-client-0724026716

# 2. Authenticate ADC using the Desktop OAuth 2.0 Client ID file
gcloud auth application-default login --client-id-file="C:\FLMS-Secrets\flms-adc-oauth-client.json"

# 3. Bind the ADC quota project explicitly to gen-lang-client-0724026716
gcloud auth application-default set-quota-project gen-lang-client-0724026716
```

**How the CLI verifies Firebase Auth ADC compatibility:**
- Initializes `firebase-admin/app` with `applicationDefault()` and explicit `projectId: "gen-lang-client-0724026716"`.
- Verifies via OAuth `tokeninfo` that the authenticated caller is a verified **human** Google account (`email_verified: true`) and rejects service accounts (`*.iam.gserviceaccount.com`) or spoofed email arguments.
- Verifies Firebase Auth read access (`getUserByEmail`) without creating, updating, or deleting any Auth account, and never prints OAuth client secrets or access tokens.

---

## 4. Manual IAM & `/admins` Setup (Project Owner Action Required)

Before running production commands, the **Project Owner** must manually assign the two least-privilege custom IAM roles documented in [`IAM_SETUP.md`](./IAM_SETUP.md):

1. **`flmsProvisioningAuthOperator`** (unconditional project-level):
   `resourcemanager.projects.get`, `firebase.projects.get`, `serviceusage.services.get`, `serviceusage.services.use`, `firebaseauth.users.get`, `firebaseauth.users.create`, `firebaseauth.users.update`.
2. **`flmsProvisioningFirestoreOperator`** (with named-database CEL condition on `projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`):
   `datastore.databases.get`, `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update`.
3. Ensure your human Google email exists in the `/admins` collection of database `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270` with `status: "active"`, `archived: false`, and `role: "OWNER"` | `"SUPER_ADMIN"` | `"ADMIN"`.

*(See [`IAM_SETUP.md`](./IAM_SETUP.md) for full Console steps and `gcloud` commands. IAM changes are never executed automatically by the CLI.)*

---

## 5. Configure Target Named Database & Run Read-Only Production Preflight

Set the exact production Project ID and named Firestore Database ID explicitly in PowerShell, then run **`doctor --read-only`** (performs **zero writes**, rejects `--execute`, and never falls back to emulators or mismatched targets):

```powershell
cd tools\flms-admin-cli

$env:FLMS_PROJECT_ID = "gen-lang-client-0724026716"
$env:FLMS_DATABASE_ID = "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"
$env:GOOGLE_CLOUD_PROJECT = "gen-lang-client-0724026716"

npm start -- doctor --read-only
```

*(You can also pass explicit flags: `npm start -- doctor --read-only --project=gen-lang-client-0724026716 --database=ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`.)*

Expected preflight checks (`Overall Status: READY`, `Write Operations: 0`):
- `[PASS] 0.` Environment & Target Project/Database IDs verified
- `[PASS] 1.` Actual human Google ADC identity verified
- `[PASS] 2.` Named Firestore database (`ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`) read succeeded
- `[PASS] 3.` Active `/admins` mapping & employee-provisioning permission verified
- `[PASS] 4.` Firebase Auth API read access verified without mutations
- `[PASS] 5.` Project-level IAM permissions verified (with database-conditioned note for `datastore.*`)

---

## 6. Daily Commands (After Preflight Passes)

### Safety Default: Dry-Run Provisioning
Runs validation only (operator ADC identity, `/admins` role, branch master data, and Login ID availability) with **zero Firebase writes**:
```powershell
npm start -- provision
```

### Execute Employee Provisioning
Creates the Firebase Auth account and named-database employee profile. Production requires typing `gen-lang-client-0724026716` to confirm:
```powershell
npm start -- provision --execute
```

### Check Provisioning Status (`status`)
```powershell
npm start -- status <loginId>
```

### Recover / Disable Orphan Auth Account (`recover`)
```powershell
npm start -- recover <loginId>
npm start -- recover <loginId> <operationId> --disable-orphan
```

---

## 7. Local Emulator Testing (Disposable Project Only)

Run unit tests and emulator tests against `demo-flms-local-test` (`127.0.0.1:8085` Firestore, `127.0.0.1:9099` Auth):

```powershell
# CLI unit tests
npm test

# Interactive doctor / provision against running emulators
$env:FLMS_OPERATOR_EMAIL = "admin_super@flms.internal"
npm start -- doctor --read-only --emulator
npm start -- provision --emulator

# Automated emulator integration suite (from repo root)
firebase emulators:exec --project demo-flms-local-test --only auth,firestore "node --test tools/flms-admin-cli/test/emulator.integration.test.js"
```

---

## 8. Troubleshooting Common Permission & ADC Errors

| Error Symptom | Root Cause | Exact Fix |
| :--- | :--- | :--- |
| `OAuth tokeninfo check failed` / `Failed to resolve human operator identity` | ADC not logged in, expired, or wrong OAuth client | Run `gcloud auth application-default login --client-id-file="C:\FLMS-Secrets\flms-adc-oauth-client.json"`. |
| `Access Denied: ADC resolved a service account` or `GOOGLE_APPLICATION_CREDENTIALS is set` | Static service account key active in environment | Run `Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS -ErrorAction SilentlyContinue` and log in with human ADC. |
| `Caller does not have required permission to use project` / `USER_PROJECT_DENIED` | Quota project unset or operator lacks `serviceusage.services.use` | Grant `serviceusage.services.use` via `flmsProvisioningAuthOperator` and run `gcloud auth application-default set-quota-project gen-lang-client-0724026716`. |
| Firebase Auth error (`invalid_grant`, `Your application has authenticated using end user credentials from the Google Cloud SDK...`) | Logged in to ADC without `--client-id-file` | Re-authenticate ADC with `--client-id-file="C:\FLMS-Secrets\flms-adc-oauth-client.json"` (Desktop OAuth 2.0 Client ID). |
| `auth/insufficient-permission` or `403` on Auth lookup | Missing `firebaseauth.users.get` / `firebase.projects.get` | Assign `flmsProvisioningAuthOperator` (see `IAM_SETUP.md`). |
| `7 PERMISSION_DENIED` on Firestore read | Missing `datastore.*` or CEL database condition resource mismatch | Verify `flmsProvisioningFirestoreOperator` CEL matches `projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270` and `FLMS_DATABASE_ID` matches. |
| `Production preflight requires explicit project configuration` or `Project/Database ID mismatch` | `FLMS_PROJECT_ID` / `FLMS_DATABASE_ID` unset or pointing to wrong project/DB | Explicitly set `$env:FLMS_PROJECT_ID="gen-lang-client-0724026716"` and `$env:FLMS_DATABASE_ID="ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"`. |
| `Emulator environment variables ... are set without --emulator` | Stale `FIRESTORE_EMULATOR_HOST` / `FIREBASE_AUTH_EMULATOR_HOST` in shell | Clear both env vars with `Remove-Item Env:FIRESTORE_EMULATOR_HOST, Env:FIREBASE_AUTH_EMULATOR_HOST`. |
| `Operator "..." is not an active authorized Admin` | Missing or inactive `/admins` document | Ensure active `/admins` doc exists in `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270` matching `email`, `contactEmail`, or `provisioningOperatorEmail`. |
