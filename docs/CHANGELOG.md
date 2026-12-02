# FLMS Enterprise Ecosystem Changelog

## 2026-11-29 — Enterprise Control, Web UI/UX, Auth, Security & Documentation Upgrade

### Security & Backend Governance (`firestore.rules`, `firestore.test.cjs`)
- Added `'ARCHIVED'` account lifecycle status and `archived` soft-archive enforcement in `isActiveUser()`.
- Added security rules for `/login_ids/{loginId}`, `/branch_permissions/{branchId}`, and `/master_options/{optionId}`.
- Enforced strict absence of plaintext passwords/PINs in Firestore documents; only UID-bound flags (`loginId`, `authLinkedPassword`, `lastLoginAt`, `passwordUpdatedAt`) are permitted.
- Verified with 16/16 automated Firestore Emulator tests and deployed live to `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`.

### Shared Web Architecture & UI/UX (`/shared/`, `/index.html`, `/public/`, `/docs/`)
- Unified design tokens (`flms-theme.css`), centralized configuration/helpers (`flms-config.js`), session timeout engine (`flms-session.js`), auth controller (`flms-auth.js`), and Staff Web module (`flms-staff-app.js`).
- Upgraded Staff Web App with collapsible enterprise sidebar, Login ID/Email + Password + Reset + Google linking flows, 5-min cross-tab idle timeout + 60s countdown modal, live master options & branch permission sync, dynamic New Lead form, and KYC rejection reason modals (removing native `prompt()`).

### FLMS Admin Control Panel (`/admin/`)
- Separated and upgraded Admin Portal modules (`permissions.js`, `admin-config-modules.js`, `admin-modules.js`, `admin-app.js`).
- Added soft-archive + full CRUD for Employees, Branches, Areas, Loan Catalog, DSA Partners, and 8 `master_options` categories.
- Added 4-layer permission management (Global kill-switches, Role defaults, Branch overrides, Individual User overrides) with live effective preview and audit logging.

### FLMS Android App (`/app/`)
- Added `SessionTimeoutManager` (`300s` idle timeout + `60s` warning dialog, `onUserInteraction()` hook, `ON_RESUME` elapsed wall-clock check).
- Upgraded `AuthHelper` with Login ID / Email + Password sign-in, first-time UID credential linking (`linkWithCredential`), `sendPasswordReset`, reauthenticated password updates, and hardware-backed `AndroidKeyStore` AES-GCM `BiometricPrompt.CryptoObject` with invalidation recovery.
- Wired `branch_permissions` and `!it.archived` filtering across `FlmsModels`, `FlmsRepository`, `FlmsViewModel`, `UserPreferencesRepository`, `LoginScreen`, `ProfileScreen`, `MainActivity`, and `FlmsNavGraph`.
- Added unit tests for `AuthValidation`, `SessionTimeoutPolicy`/`SessionTimeoutManager`, `ARCHIVED` exclusion, and branch permission override precedence (`16/16` unit tests passing).

### Developer Documentation (`/docs/`)
- Authored 11 technical reference guides covering architecture, schema, authentication, permissions, admin panel, staff web, Android, security, configuration, deployment, and changelog.
