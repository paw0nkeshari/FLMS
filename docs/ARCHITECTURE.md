# FLMS Ecosystem Architecture

## 1. Overview
The Field Lead Management System (**FLMS**) is an enterprise lending operations ecosystem composed of **three integrated client applications** operating against a **single shared Firebase backend** without duplicate databases or paid Blaze Cloud Functions:

1. **FLMS Android Application** (`/app`) — Kotlin + Jetpack Compose + Material 3 offline-first field client for Relationship Managers (RM), Loan Officers (LO), Branch Managers (BM), Credit Processing Assistants (CPA), Executives (COO/CEO), and Admins.
2. **FLMS Staff & Corporate Web Application** (`/index.html`, `/shared/flms-staff-app.js`, `/public/index.html`, `/docs/index.html`) — Responsive modular browser workspace sharing core CSS tokens and authentication/session modules.
3. **FLMS Admin Control Panel** (`/admin/index.html`, `/admin/assets/*.js`) — Dedicated corporate administration console separated from staff workflows with dedicated sidebar navigation, role/branch/user permission matrices, master option controls, and enterprise audit trails.

## 2. Shared Backend Coordinates
All three applications connect to the exact same backend:
- **Firebase Project ID:** `gen-lang-client-0724026716`
- **Custom Firestore Database ID:** `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`
- **Cloud Storage Bucket:** `gen-lang-client-0724026716.firebasestorage.app`
- **Firebase Hosting / Auth Domain:** `gen-lang-client-0724026716.firebaseapp.com`

## 3. Repository Structure
```text
.
├── app/                          # Android Kotlin/Compose application
│   └── src/main/java/com/example/
│       ├── auth/                 # AuthHelper (Credential Mgr, Password linking, KeyStore Biometrics), SessionTimeoutManager
│       ├── data/
│       │   ├── local/            # Room offline queue & pending draft entities
│       │   ├── model/            # FlmsModels & PermissionResolver
│       │   ├── preferences/      # DataStore user prefs & device-paired Login ID map
│       │   └── repository/       # FlmsRepository, FlmsFieldOpsRepository, FlmsAdminRepository
│       └── ui/                   # Screens, Navigation, ViewModels, Components, Theme
├── shared/                       # Shared Web ES Modules & CSS tokens
│   ├── flms-config.js            # Firebase coordinates, timeout policy, helpers, error mapper
│   ├── flms-theme.css            # Enterprise Indigo/Slate Light+Dark tokens & layout shells
│   ├── flms-session.js           # 5-min idle timeout controller + BroadcastChannel cross-tab sync
│   ├── flms-auth.js              # Firebase Web Auth, Email/Password + Google, Login ID linking, WebAuthn info
│   └── flms-staff-app.js         # Staff Web App runtime modules & views
├── admin/                        # Separate FLMS Admin Control Panel
│   ├── index.html
│   └── assets/
│       ├── permissions.js        # Effective permission resolver (global > user > branch > role)
│       ├── admin-config-modules.js # Branches, Areas, Loans, DSA, Master Options & Permission Matrix
│       ├── admin-modules.js      # Dashboard, Employees, Invites, Leads & Audits
│       └── admin-app.js          # Admin shell router, RBAC enforcement & live listeners
├── index.html                    # GitHub Pages root Staff Web App entrypoint
├── public/index.html             # Firebase Hosting mirror of Staff Web App
├── docs/                         # GitHub Pages /docs mirror + 11 developer markdown guides
├── firestore.rules               # Zero-trust Firestore security rules for custom DB
├── storage.rules                 # Lead-ownership & branch-authorized Storage rules
├── firestore.test.cjs            # 16 Firestore Emulator security rule assertions
└── .github/workflows/deploy-pages.yml # Automated staging & deployment to GitHub Pages
```

## 4. Real-Time Multi-Platform Synchronization
- Changes committed in the **Admin Control Panel** (e.g., archiving a branch, disabling a loan product, toggling a feature kill-switch, modifying branch/user permissions, or setting an employee `INACTIVE`/`ARCHIVED`) immediately stream via Firestore `onSnapshot` listeners to both the **Staff Web App** and **Android App** (`SnapshotListener` / `callbackFlow`).
- Offline leads and pending drafts on Android are queued safely in Room (`OfflineLeadDao`, `PendingFormDao`) and reconciled with Firestore whenever connectivity returns.
