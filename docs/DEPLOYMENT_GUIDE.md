# FLMS Multi-Platform Deployment & Operations Guide

## 1. Shared Firebase Coordinates (Do Not Duplicate)
- **Project ID:** `gen-lang-client-0724026716`
- **Firestore Database ID:** `ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`
- **Storage Bucket:** `gen-lang-client-0724026716.firebasestorage.app`
- **GitHub Repository:** `paw0nkeshari/FLMS_Web_App`

## 2. Firebase Deployment Steps
### A. Firestore Rules (Named Custom Database)
Ensure `firebase.json` targets `"database": "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270"` and deploy:
```bash
firebase deploy --only firestore:rules --project gen-lang-client-0724026716
```
### B. Storage Rules
```bash
firebase deploy --only storage --project gen-lang-client-0724026716
```
### C. Firebase Authentication Console Checklist (Manual One-Time)
1. **Sign-in Providers:** Enable **Google** and **Email/Password** in Firebase Console > Authentication > Sign-in method.
2. **Authorized Domains:** Ensure `paw0nkeshari.github.io`, `gen-lang-client-0724026716.firebaseapp.com`, and `localhost` are listed under Authentication > Settings > Authorized domains.

## 3. GitHub Pages Automated Deployment (`.github/workflows/deploy-pages.yml`)
Pushing to `main` triggers the workflow, which stages `_site/` cleanly:
- `_site/index.html`, `_site/404.html`, `_site/.nojekyll`
- `_site/admin/` (FLMS Admin Control Panel)
- `_site/shared/` (Shared theme, config, auth, session, and staff JS modules)
- `_site/public/` and `_site/docs/` mirrors

Ensure **Repository Settings > Pages > Source** is set to **GitHub Actions**. Live endpoints after pushing `main`:
- **Staff Web App:** `https://paw0nkeshari.github.io/FLMS_Web_App/`
- **Admin Control Panel:** `https://paw0nkeshari.github.io/FLMS_Web_App/admin/`

## 4. Android App Release Build
```bash
gradle :app:assembleRelease
```
Keystore & signing configs (`debug.keystore`, `build.gradle.kts`) must remain untouched so SHA-1/SHA-256 fingerprints stay matched with Firebase & Google Credential Manager.
