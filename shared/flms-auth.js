/*
 * File: flms-auth.js
 * Application: FLMS Shared Web Core (Staff Web App & Admin Control Panel)
 * Module: Admin-Provisioned Login ID + Temporary Password Auth, Forced Reset & WebAuthn Audit
 * Purpose: Implements:
 *   1. Login ID + Password authentication (Google Sign-In and OTP completely removed).
 *   2. Cryptographically strong temporary password generation via window.crypto.getRandomValues.
 *   3. Admin employee account creation using an isolated secondary Firebase Auth app instance
 *      so Admin stays logged in while provisioning /users/{uid} and /login_ids/{loginId}
 *      (NEVER stores plaintext or hashed passwords in Firestore).
 *   4. First-login forced password change enforcement + expiration validation.
 *   5. Password reset request queue submission (/password_reset_requests) for Spark Plan,
 *      plus honest WebAuthn platform biometric readiness inspection (no fake bypasses).
 */

import {
  getAuth,
  EmailAuthProvider,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  serverTimestamp,
  Timestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  FLMS_CONFIG,
  normalizeLoginId,
  loginIdToSyntheticEmail,
  validatePasswordStrength,
  formatFirebaseError
} from "./flms-config.js";
import { recordAuditLog } from "./flms-audit.js";

const PAIRED_LOGINS_KEY = "flms_paired_login_ids_v1";

/** Records a verified (loginId -> authEmail) pairing locally on this browser only after successful auth. */
export function rememberPairedLoginId(loginId, authEmail) {
  const normId = normalizeLoginId(loginId);
  const normEmail = String(authEmail || "").trim().toLowerCase();
  if (!normId || !normEmail) return;
  try {
    const existing = JSON.parse(localStorage.getItem(PAIRED_LOGINS_KEY) || "{}");
    existing[normId] = normEmail;
    localStorage.setItem(PAIRED_LOGINS_KEY, JSON.stringify(existing));
  } catch (_) {}
}

/** Resolves Login ID strictly via local paired mapping (if legacy email) or deterministic synthetic Login ID email. */
export function resolveLoginAuthEmail(identifier) {
  const raw = String(identifier || "").trim().toLowerCase();
  if (!raw) return { ok: false, reason: "Enter your FLMS Login ID." };
  if (raw.includes("@")) {
    return { ok: true, authEmail: raw, loginId: normalizeLoginId(raw.split("@")[0]), isSynthetic: raw.endsWith("@auth.flms.internal") };
  }
  const normId = normalizeLoginId(raw);
  if (normId.length < 3) {
    return { ok: false, reason: "Login ID must be at least 3 characters." };
  }
  try {
    const map = JSON.parse(localStorage.getItem(PAIRED_LOGINS_KEY) || "{}");
    if (map[normId]) {
      return { ok: true, authEmail: map[normId], loginId: normId, isSynthetic: false };
    }
  } catch (_) {}
  return { ok: true, authEmail: loginIdToSyntheticEmail(normId), loginId: normId, isSynthetic: true };
}

/** Generates a cryptographically secure temporary password meeting FLMS complexity policy. */
export function generateSecureTempPassword(length = FLMS_CONFIG.tempPasswordPolicy.length) {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "@#$%&*!?";
  const all = upper + lower + digits + symbols;
  const cryptoObj = window.crypto || window.msCrypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("Secure random generator unavailable in this browser.");
  }
  const pick = (charset) => {
    const arr = new Uint32Array(1);
    cryptoObj.getRandomValues(arr);
    return charset[arr[0] % charset.length];
  };
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < Math.max(10, length)) {
    chars.push(pick(all));
  }
  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    cryptoObj.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/** Authenticates purely with FLMS Login ID (or legacy Work Email) + Password. Zero Google/OTP fallback. */
export async function signInWithLoginIdPassword({ auth, identifier, password }) {
  if (!identifier || !password) {
    throw new Error("Enter both your Login ID and Password.");
  }
  const res = resolveLoginAuthEmail(identifier);
  if (!res.ok) throw new Error(res.reason);

  try {
    const cred = await signInWithEmailAndPassword(auth, res.authEmail, password);
    rememberPairedLoginId(res.loginId, res.authEmail);
    return cred.user;
  } catch (err) {
    // If legacy browser cache pointed elsewhere, also try deterministic synthetic login email once
    const synthEmail = loginIdToSyntheticEmail(res.loginId);
    if (!res.isSynthetic && synthEmail && synthEmail !== res.authEmail) {
      try {
        const cred2 = await signInWithEmailAndPassword(auth, synthEmail, password);
        rememberPairedLoginId(res.loginId, synthEmail);
        return cred2.user;
      } catch (_) {}
    }
    throw new Error(formatFirebaseError(err, "Invalid Login ID or password."));
  }
}

/** Checks whether the authenticated user's temporary password requires mandatory rotation or has expired. */
export function evaluateForcedPasswordState(profile) {
  if (!profile) return { mustChange: false, expired: false };
  const mustChange = profile.mustChangePassword === true;
  if (!mustChange) return { mustChange: false, expired: false };
  const exp = profile.tempPasswordExpiresAt;
  const expMs = exp?.toMillis ? exp.toMillis() : exp?.seconds ? exp.seconds * 1000 : 0;
  const expired = expMs > 0 && Date.now() > expMs;
  return { mustChange: true, expired };
}

/** Completes mandatory first-login password change and updates /users/{uid} flags (never stores password). */
export async function completeForcedPasswordChange({ auth, db, currentTempPassword, newPassword, confirmPassword }) {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error("Active authenticated session required.");
  if (!currentTempPassword) throw new Error("Re-enter the temporary password to confirm identity.");
  if (newPassword === currentTempPassword) {
    throw new Error("New password must be different from your temporary password.");
  }
  if (newPassword !== confirmPassword) {
    throw new Error("New passwords do not match.");
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) throw new Error(pwErr);

  const cred = EmailAuthProvider.credential(user.email, currentTempPassword);
  try {
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPassword);
    await updateDoc(doc(db, "users", user.uid), {
      mustChangePassword: false,
      tempPasswordUsed: true,
      passwordUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(collection(db, "auth_events")), {
      uid: user.uid,
      email: user.email,
      portal: "WEB",
      outcome: "FIRST_LOGIN_PASSWORD_CHANGED",
      details: "Temporary password rotated on mandatory first login",
      createdAt: serverTimestamp()
    }).catch(() => {});
    await recordAuditLog(db, {
      userId: user.uid,
      actionDescription: "Completed mandatory first-login temporary password rotation",
      portal: "WEB",
      category: "SECURITY",
      action: "FIRST_LOGIN_PASSWORD_CHANGED",
      targetType: "EMPLOYEE",
      targetId: user.uid
    }).catch(() => {});
  } catch (err) {
    throw new Error(formatFirebaseError(err, "Unable to complete forced password update."));
  }
}

/** Reauthenticates with current password and updates Firebase Auth password cleanly. */
export async function changePasswordWithReauth({ auth, db, currentPassword, newPassword, confirmPassword }) {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error("No active signed-in user.");
  if (newPassword !== confirmPassword) throw new Error("New passwords do not match.");
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) throw new Error(pwErr);

  const cred = EmailAuthProvider.credential(user.email, currentPassword);
  try {
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPassword);
    await updateDoc(doc(db, "users", user.uid), {
      mustChangePassword: false,
      tempPasswordUsed: true,
      passwordUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }).catch(() => {});
    await setDoc(doc(collection(db, "auth_events")), {
      uid: user.uid,
      email: user.email,
      portal: "WEB",
      outcome: "PASSWORD_CHANGED",
      details: "User updated password via reauthenticated security flow",
      createdAt: serverTimestamp()
    }).catch(() => {});
    await recordAuditLog(db, {
      userId: user.uid,
      actionDescription: "Updated account password via reauthenticated security flow",
      portal: "WEB",
      category: "SECURITY",
      action: "PASSWORD_CHANGED",
      targetType: "EMPLOYEE",
      targetId: user.uid
    }).catch(() => {});
  } catch (err) {
    throw new Error(formatFirebaseError(err, "Password update failed."));
  }
}

/**
 * Deprecated: Client-side employee provisioning has been migrated to Local Admin CLI.
 */
export async function adminCreateEmployeeAccount() {
  throw new Error("Client-side employee provisioning has been deprecated for security. Please use the Local Admin CLI (npx flms-admin provision).");
}

/** Submits a Forgot Password / Admin Reset Request cleanly (no public user enumeration). */
export async function submitPasswordResetRequest({ db, loginId, employeeName = "", contactNote = "", portal = "STAFF_WEB" }) {
  const cleanId = String(loginId || "").trim();
  if (cleanId.length < 2) {
    throw new Error("Enter your FLMS Login ID first.");
  }
  const ref = doc(collection(db, "password_reset_requests"));
  await setDoc(ref, {
    loginId: cleanId.slice(0, 120),
    employeeName: String(employeeName || "").trim().slice(0, 100),
    contactNote: String(contactNote || "Employee requested temporary password reset").trim().slice(0, 240),
    portal,
    status: "PENDING",
    createdAt: serverTimestamp()
  });
  return ref.id;
}

/** Checks honest browser WebAuthn platform authenticator capability (without faking verification). */
export async function getWebAuthnCapability() {
  if (!window.PublicKeyCredential || typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== "function") {
    return {
      supported: false,
      reason: "This browser environment does not expose WebAuthn platform authenticators (Passkey / Touch ID / Windows Hello)."
    };
  }
  try {
    const available = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return {
      supported: available,
      reason: available
        ? "Hardware platform authenticator detected on this browser. Real browser biometric authentication requires server-side WebAuthn challenge verification and passkey credential storage via Firebase Blaze Cloud Functions (or an external WebAuthn backend); Spark Plan cannot verify cryptographic WebAuthn assertions securely server-side."
        : "Browser supports WebAuthn API, but no local platform biometric authenticator is enrolled on this device."
    };
  } catch (_) {
    return { supported: false, reason: "Unable to query WebAuthn capability." };
  }
}
