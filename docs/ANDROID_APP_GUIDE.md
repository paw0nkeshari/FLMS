# FLMS Android Application Developer Guide

## 1. Architecture & Stack
- **Language:** Kotlin 2.x + Jetpack Compose (Material Design 3)
- **Local Offline Cache:** Room (`FlmsDatabase`, `OfflineLeadDao`, `PendingFormDao`)
- **Local Preferences:** Jetpack DataStore (`UserPreferencesRepository` — stores non-secret theme, biometric toggle, notifications, last work email, last Login ID, and device-paired Login ID -> Work Email lookup JSON)
- **Cloud Backend:** Firebase Auth + Credential Manager (`GetSignInWithGoogleOption`), Cloud Firestore (`ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270`), Firebase Storage, Firebase Messaging

## 2. Authentication & Hardware Security (`com.example.auth`)
- **`AuthHelper.kt`:**
  - `onGoogleSignInClicked`: Google Workspace verification via Jetpack `CredentialManager` (`default_web_client_id`).
  - `signInWithIdentifierAndPassword`: Authenticates using Work Email or locally paired FLMS Login ID via `Firebase.auth.signInWithEmailAndPassword`.
  - `linkLoginIdAndPassword`: Links `EmailAuthProvider` credential onto the verified Google UID (`user.linkWithCredential`), reserves `/login_ids/{loginId}`, updates `/users/{uid}`, and pairs `loginId -> email` in `UserPreferencesRepository`.
  - `sendPasswordReset` & `reauthenticateAndUpdatePassword`: Sends Firebase reset links and securely updates passwords after current-password reauthentication.
  - `promptBiometricUnlock`: Uses `AndroidKeyStore` AES-GCM secret key (`flms_biometric_unlock_key_v1`, `AUTH_BIOMETRIC_STRONG`, `setInvalidatedByBiometricEnrollment(true)`) bound to `BiometricPrompt.CryptoObject`, falling back cleanly to `BIOMETRIC_WEAK or DEVICE_CREDENTIAL` only if Strong hardware is absent and purging invalidated keys on `KeyPermanentlyInvalidatedException`.
- **`SessionTimeoutManager.kt`:**
  - Centralized 5-minute (`300,000 ms`) inactivity engine wired to `MainActivity.onUserInteraction()` and `Lifecycle.Event.ON_RESUME`.
  - Shows a 60-second warning `AlertDialog` (`Stay Signed In` / `Sign Out Now`) inside `FlmsAuthenticatedShell` at the 4-minute mark and ignores passive UI taps until explicit extension.

## 3. Permissions & Real-Time Admin Sync
- `FlmsRepository` filters out `archived == true` records across `branches`, `areas`, `loan_catalog`, and `dsa_partners`.
- `FlmsViewModel` observes `branch_permissions/{branchId}` alongside `permission_catalog`, `role_permissions`, and `user_permissions`, recomputing `EffectivePermissions` dynamically via `PermissionResolver.resolve(...)`.
- Employees marked `INACTIVE` or `ARCHIVED` (`!profile.isActive`) are immediately gated at `account_deactivated_screen`.

## 4. Build & Unit Tests
Run locally (never use `gradlew`):
```bash
gradle :app:compileDebugKotlin
gradle :app:testDebugUnitTest
```
