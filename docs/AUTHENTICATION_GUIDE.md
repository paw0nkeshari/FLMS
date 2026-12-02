# FLMS Enterprise Authentication & Session Security Guide

## 1. Identity Principles
- **Zero Public Sign-Up:** Access requires either an `ADMIN` user record or an Admin-issued `PENDING` invite in `/invites/inv_<email>`.
- **Single Unified UID:** Google Sign-In and Email/Password credentials bind to the **exact same Firebase UID** via `linkWithCredential(EmailAuthProvider.credential(email, password))`.
- **No Plaintext Passwords Anywhere:** Passwords exist strictly inside Firebase Authentication. Firestore stores only non-secret flags (`loginId`, `authLinkedPassword`, `lastLoginAt`, `passwordUpdatedAt`).

## 2. First-Time Verification & Login ID Linking Flow
1. Employee signs in for the first time using **Verify & Sign in with Google** (Credential Manager on Android; `signInWithPopup` / `signInWithRedirect` on Web).
2. Client detects `!hasPasswordProviderLinked()` on the signed-in Firebase user.
3. A modal prompts the user to pick a permanent **FLMS Login ID** (`[a-z0-9._-]{4,32}`) and a strong password (min 8 chars, uppercase, lowercase, digit, symbol).
4. Client verifies `/login_ids/{loginId}` uniqueness, executes `linkWithCredential(EmailAuthProvider)`, writes `/login_ids/{loginId}`, updates `/users/{uid}`, and stores a **non-secret device-local pairing** (`loginId -> workEmail`) in:
   - Web: `localStorage` (`flms_paired_login_map_v1`)
   - Android: Jetpack `DataStore` (`paired_login_map_json`)

> **Why Device-Local Pairing Instead of a Public Directory?** Exposing an unauthenticated `login_ids -> email` table allows anonymous enumeration of employee emails. Device-local pairing preserves zero-leakage security while enabling instant Login ID sign-in on every subsequent login on that device or browser.

## 3. Subsequent Sign-In, Password Reset & Updates
- **Login ID or Work Email + Password:** Staff enter their paired Login ID (e.g., `emp_rahul`) or corporate Work Email (`rahul@company.com`) and password.
- **Forgot Password:** Triggers `sendPasswordResetEmail(email)` via Firebase Authentication.
- **Change Password:** Requires current password reauthentication (`reauthenticateWithCredential` -> `updatePassword`) and updates `passwordUpdatedAt` on `/users/{uid}`.
- **Rate Limiting:** `auth/too-many-requests` maps to clear lockout guidance across all apps.

## 4. Hardware Biometrics & WebAuthn
- **Android (`AuthHelper.kt`):**
  - Inspects `BiometricManager` readiness (`StrongHardwareReady`, `DeviceCredentialReady`, or `Unavailable`).
  - Generates a hardware-backed `AndroidKeyStore` AES-GCM secret key (`flms_biometric_unlock_key_v1`) bound to `AUTH_BIOMETRIC_STRONG` and `setInvalidatedByBiometricEnrollment(true)`.
  - Prompts `BiometricPrompt.authenticate(CryptoObject(cipher), ...)`.
  - Handles `KeyPermanentlyInvalidatedException` when device biometrics change by purging the invalidated key and requiring Password/Google re-verification.
- **Web (`flms-auth.js`):**
  - Displays honest WebAuthn platform authenticator readiness (`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`).

## 5. 5-Minute Inactivity Timeout (All 3 Apps)
- **Timeout Policy:** `300,000 ms` (5 minutes) total idle limit.
- **Warning Threshold:** At `240,000 ms` (4 minutes), an interactive **60-second countdown modal** appears (`Stay Signed In` / `Sign Out Now`).
- **Real Interaction Only:** Background Firestore `onSnapshot` / Flow emissions **never** reset the idle clock. Only genuine user pointer/keyboard/touch events or explicit `Extend Session` taps reset the timer.
- **Resume / Unlock Check:** Both Web (`visibilitychange` + `focus`) and Android (`Lifecycle.Event.ON_RESUME`) immediately recompute elapsed wall-clock time on unlock/foreground and sign out cleanly if 5 minutes have passed.
- **Cross-Tab Sync (Web):** `BroadcastChannel('flms_session_sync_v1')` + `localStorage` storage events synchronize activity timestamps and sign-out broadcasts across Staff Web App and Admin Control Panel tabs.
