# FLMS Local Admin CLI — Least-Privilege Operator IAM Setup Guide

This guide defines the **least-privilege Google Cloud & Firebase IAM configuration** required for authorized human administrators operating the FLMS Local Admin Provisioning CLI (`tools/flms-admin-cli`).

> **IMPORTANT:** Do not use static service account JSON key files (`*.iam.gserviceaccount.com`) and do not automate IAM changes. Human operators must authenticate via `gcloud auth application-default login --client-id-file="C:\FLMS-Secrets\flms-adc-oauth-client.json"` using a Desktop OAuth 2.0 Client ID, and the Project Owner must apply these IAM grants manually.

---

## 1. Target Environment Coordinates

- **Google Cloud / Firebase Project ID:** `gen-lang-client-0724026716`
- **Target Firestore Named Database ID:** `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`
- **Full Firestore Database Resource Name:**
  `projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`

---

## 2. Evaluation of Predefined Roles vs. Custom Least-Privilege Roles

| Predefined Role | Over-Privilege Risk | Recommendation |
| :--- | :--- | :--- |
| `roles/firebaseauth.admin` | Grants `firebaseauth.users.delete`, `firebaseauth.configs.update`, and `firebaseauth.configs.getSecret`, allowing permanent user deletion, Auth provider/domain modification, and signing-secret reads. | **Do not grant.** Use custom project-level Auth + Discovery role (`flmsProvisioningAuthOperator`). |
| `roles/datastore.user` | Grants `datastore.entities.delete` and unrestricted read/write access across **all** Firestore databases in the project unless narrowed by a database IAM condition. | **Do not grant unscoped.** Use custom Firestore role (`flmsProvisioningFirestoreOperator`) with the exact named-database CEL condition. |

---

## 3. Separated Permission Breakdown (Official Firebase Custom-Role Baseline)

Per Firebase & Google Cloud IAM documentation, custom roles used with the Firebase Admin SDK and user Application Default Credentials (`gcloud auth application-default login --client-id-file=...`) require project discovery and service-usage permissions in addition to product permissions.

Keep permissions separated into **four functional groups**:

### Group 1 — Firebase Project Discovery & Service Quota Usage (Project-Level, Unconditional)
Required so custom-role human operators can resolve Firebase/GCP project metadata and send quota-billed API requests to Identity Toolkit and Firestore using user ADC credentials:
- `resourcemanager.projects.get` — Read Google Cloud project metadata for `gen-lang-client-0724026716`.
- `firebase.projects.get` — Discover Firebase project metadata and configuration.
- `serviceusage.services.get` — Inspect enabled GCP/Firebase APIs.
- `serviceusage.services.use` — Required to invoke Firebase Auth & Cloud Firestore APIs with `gen-lang-client-0724026716` as the ADC quota project.

> **Why unconditional?** These permissions apply to Resource Manager, Firebase Management, and Service Usage resources. Putting them inside a role constrained by `resource.type == "firestore.googleapis.com/Database"` would cause project discovery and quota checks to fail.

### Group 2 — Authentication User Create / Get / Update (Project-Level, Unconditional)
- `firebaseauth.users.get` — Look up Auth users by UID or email (`getUser`, `getUserByEmail`) during preflight, duplicate detection, status inspection, and recovery.
- `firebaseauth.users.create` — Provision new employee Firebase Auth accounts (`createUser`).
- `firebaseauth.users.update` — Disable orphaned or failed Auth accounts (`updateUser(uid, { disabled: true })`) during rollback/recovery.

### Group 3 — Firestore Database Read / Write (Database-Level Conditional)
Scoped **strictly** by the IAM CEL condition to `projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`:
- `datastore.databases.get` — Verify metadata for the exact named database.
- `datastore.entities.get` — Read `/admins/{uid}`, `/branches/{branchId}`, `/users/{uid}`, and `/login_ids/{loginId}`.
- `datastore.entities.list` — Query `/admins` by operator email (`email`, `contactEmail`, `provisioningOperatorEmail`).
- `datastore.entities.create` — Create `/users/{uid}`, `/admins/{uid}` (when `OWNER`/`SUPER_ADMIN`), `/login_ids/{loginId}`, and `/admin_audit_logs/{id}`.
- `datastore.entities.update` — Update `/login_ids/{loginId}` reservation states (`PROVISIONING`, `ACTIVE`, `FAILED`, `RECOVERY_REQUIRED`, `DISABLED_ORPHAN`).

### Group 4 — Read-Only Preflight (`doctor --read-only`) Minimum Subset
If validating a workstation with read-only permissions before granting write privileges, only this read-only subset is exercised at runtime:
- **Project-level (unconditional):** `resourcemanager.projects.get`, `firebase.projects.get`, `serviceusage.services.get`, `serviceusage.services.use`, `firebaseauth.users.get`
- **Database-level (CEL-conditioned):** `datastore.databases.get`, `datastore.entities.get`, `datastore.entities.list`

---

## 4. Custom Role Definitions (Two Separated Roles)

### Role A — `flmsProvisioningAuthOperator` (Project Discovery, Quota Usage & Auth Create/Get/Update)
Bind **without** a database condition (Firebase Authentication and project discovery are project-scoped):

```yaml
# flms-auth-operator-role.yaml
title: "FLMS Provisioning Auth Operator"
description: "Least-privilege Firebase project discovery, service usage, and Auth user get/create/update role (no delete or config changes)"
stage: "GA"
includedPermissions:
  - resourcemanager.projects.get
  - firebase.projects.get
  - serviceusage.services.get
  - serviceusage.services.use
  - firebaseauth.users.get
  - firebaseauth.users.create
  - firebaseauth.users.update
```

### Role B — `flmsProvisioningFirestoreOperator` (Named Firestore Database Read/Write, No Delete)
Bind **with** the exact named-database IAM CEL condition in Section 5:

```yaml
# flms-firestore-operator-role.yaml
title: "FLMS Provisioning Named-DB Operator"
description: "Least-privilege Firestore create/get/list/update role for FLMS Local Admin CLI (no delete)"
stage: "GA"
includedPermissions:
  - datastore.databases.get
  - datastore.entities.get
  - datastore.entities.list
  - datastore.entities.create
  - datastore.entities.update
```

### Explicitly Excluded Permissions (Do NOT Grant)
- **Auth deletion:** `firebaseauth.users.delete`
- **Firebase/Auth configuration & secrets:** `firebaseauth.configs.update`, `firebaseauth.configs.getSecret`, `firebase.clients.update`, `firebase.projects.update`
- **Firestore deletion:** `datastore.entities.delete`, `datastore.databases.delete`
- **Billing modification:** `billing.*`
- **Deployment & IAM administration:** `firebasehosting.*`, `firebaserules.*`, `resourcemanager.projects.setIamPolicy`

---

## 5. Exact Named Database IAM Condition & Security Boundary

Apply this CEL condition **only** to Role B (`flmsProvisioningFirestoreOperator`):

```cel
resource.type == "firestore.googleapis.com/Database" && resource.name == "projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"
```

> **CRITICAL LIMITATION — DATABASE vs. COLLECTION SCOPE:**
> Google Cloud IAM conditions for Firestore operate at the **database resource level** (`firestore.googleapis.com/Database`). **IAM does NOT enforce collection-level or document-level restrictions.** Because server-side `@google-cloud/firestore` admin clients bypass `firestore.rules`, database-conditioned IAM access **must be verified through actual API/client-library calls** (using `doctor --read-only` against `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270` and a negative check against `(default)`), while collection governance relies on authorized human operators, active `/admins` verification, and dual local + Firestore audit trails.

*(Note: Project-level `cloudresourcemanager:testIamPermissions` evaluates bindings against the Project resource rather than the Firestore Database resource, so database-conditioned `datastore.*` permissions do not appear as granted in project-level `testIamPermissions`. Actual access to `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270` is therefore verified directly via the live read probe in `doctor --read-only`.)*

---

## 6. Manual Setup by Project Owner (Console or `gcloud`)

### Option A — Google Cloud Console
1. Sign in to **Google Cloud Console** as Project Owner and select **`gen-lang-client-0724026716`**.
2. Go to **IAM & Admin → Roles → Create Role** and create:
   - **`flmsProvisioningAuthOperator`** (`FLMS Provisioning Auth Operator`, stage `GA`) with:
     `resourcemanager.projects.get`, `firebase.projects.get`, `serviceusage.services.get`, `serviceusage.services.use`, `firebaseauth.users.get`, `firebaseauth.users.create`, `firebaseauth.users.update`.
   - **`flmsProvisioningFirestoreOperator`** (`FLMS Provisioning Named-DB Operator`, stage `GA`) with:
     `datastore.databases.get`, `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update`.
3. Go to **IAM & Admin → IAM → Grant Access** for the human operator's Google email (`user:OPERATOR_EMAIL`):
   - Assign **`FLMS Provisioning Auth Operator`** (no condition).
   - Assign **`FLMS Provisioning Named-DB Operator`** and click **Add IAM Condition**:
     - Title: `flms_named_db_only`
     - Condition Editor (CEL):
       ```cel
       resource.type == "firestore.googleapis.com/Database" && resource.name == "projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"
       ```
4. Ensure the operator also has an active `OWNER`, `SUPER_ADMIN`, or `ADMIN` record (`status: "active"`, `archived: false`) in `/admins` inside database `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`.

### Option B — Manual `gcloud` CLI Commands (Owner PowerShell)
```powershell
# 1. Target the production project
gcloud config set project gen-lang-client-0724026716

# 2. Create Role A (Project Discovery, Service Usage & Auth Get/Create/Update)
gcloud iam roles create flmsProvisioningAuthOperator `
  --project=gen-lang-client-0724026716 `
  --title="FLMS Provisioning Auth Operator" `
  --description="Least-privilege Firebase project discovery, service usage, and Auth get/create/update role" `
  --stage=GA `
  --permissions="resourcemanager.projects.get,firebase.projects.get,serviceusage.services.get,serviceusage.services.use,firebaseauth.users.get,firebaseauth.users.create,firebaseauth.users.update"

# 3. Create Role B (Named-Database Firestore Read/Write, No Delete)
gcloud iam roles create flmsProvisioningFirestoreOperator `
  --project=gen-lang-client-0724026716 `
  --title="FLMS Provisioning Named-DB Operator" `
  --description="Least-privilege Firestore read/create/update role scoped to named FLMS database" `
  --stage=GA `
  --permissions="datastore.databases.get,datastore.entities.get,datastore.entities.list,datastore.entities.create,datastore.entities.update"

# 4. Bind Role A to the human operator (replace OPERATOR_EMAIL)
gcloud projects add-iam-policy-binding gen-lang-client-0724026716 `
  --member="user:OPERATOR_EMAIL" `
  --role="projects/gen-lang-client-0724026716/roles/flmsProvisioningAuthOperator"

# 5. Bind Role B with the exact Named Database CEL Condition
gcloud projects add-iam-policy-binding gen-lang-client-0724026716 `
  --member="user:OPERATOR_EMAIL" `
  --role="projects/gen-lang-client-0724026716/roles/flmsProvisioningFirestoreOperator" `
  --condition='expression=resource.type == "firestore.googleapis.com/Database" && resource.name == "projects/gen-lang-client-0724026716/databases/ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270",title=flms_named_db_only,description=Restrict Firestore CLI access to FLMS named database only'
```

---

## 7. Verify Assigned Permissions & Client Access

1. **Inspect custom role definitions:**
   ```powershell
   gcloud iam roles describe flmsProvisioningAuthOperator --project=gen-lang-client-0724026716
   gcloud iam roles describe flmsProvisioningFirestoreOperator --project=gen-lang-client-0724026716
   ```
2. **Inspect operator IAM bindings and condition:**
   ```powershell
   gcloud projects get-iam-policy gen-lang-client-0724026716 `
     --flatten="bindings[].members" `
     --format="table(bindings.role,bindings.members,bindings.condition.expression)" `
     --filter="bindings.members:user:OPERATOR_EMAIL"
   ```
3. **Verify live API/client-library access with zero writes (`doctor --read-only`):**
   ```powershell
   cd tools\flms-admin-cli
   $env:FLMS_PROJECT_ID = "gen-lang-client-0724026716"
   $env:FLMS_DATABASE_ID = "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"
   $env:GOOGLE_CLOUD_PROJECT = "gen-lang-client-0724026716"
   npm start -- doctor --read-only
   ```
