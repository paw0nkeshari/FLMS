/*
 * File: AuthHelper.kt
 * Application: FLMS Android App
 * Module: Authentication, Password Rotation, Admin Account Provisioning & AndroidKeyStore Biometrics
 * Purpose:
 *   1. Deterministic @auth.flms.internal resolution for Admin-created Login IDs + direct email sign-in.
 *   2. Forced First-Login Temporary Password Rotation + Temp Password Expiry enforcement.
 *   3. Password Reset Request queue (/password_reset_requests) for Spark-tier Admin reset workflow.
 *   4. Admin Employee Provisioning via temporary isolated secondary FirebaseApp + SecureRandom temp password.
 *   5. Hardware-backed BiometricPrompt bound to AndroidKeyStore AES-GCM Cipher (CryptoObject).
 */

package com.example.auth

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.example.R
import com.example.data.firebase.FlmsAuditLogger
import com.example.data.preferences.UserPreferencesRepository
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.Timestamp
import com.google.firebase.auth.EmailAuthProvider
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthRecentLoginRequiredException
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Date
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object AuthValidation {
    const val INTERNAL_AUTH_DOMAIN = "auth.flms.internal"

    fun normalizeLoginId(raw: String): String =
        raw.trim().lowercase(Locale.US).replace(Regex("[^a-z0-9._-]"), "")

    fun isValidLoginId(raw: String): Boolean {
        val norm = normalizeLoginId(raw)
        return norm.length in 4..32 && norm == raw.trim().lowercase(Locale.US)
    }

    fun syntheticEmailForLoginId(loginId: String): String {
        val norm = normalizeLoginId(loginId)
        return "$norm@$INTERNAL_AUTH_DOMAIN"
    }

    data class PasswordRequirements(
        val minLength: Boolean,
        val hasUppercase: Boolean,
        val hasLowercase: Boolean,
        val hasDigit: Boolean,
        val hasSpecial: Boolean
    ) {
        val allMet: Boolean
            get() = minLength && hasUppercase && hasLowercase && hasDigit && hasSpecial
    }

    fun evaluatePasswordRequirements(password: String): PasswordRequirements =
        PasswordRequirements(
            minLength = password.length >= 8,
            hasUppercase = password.any { it.isUpperCase() },
            hasLowercase = password.any { it.isLowerCase() },
            hasDigit = password.any { it.isDigit() },
            hasSpecial = password.any { !it.isLetterOrDigit() }
        )

    fun validatePasswordStrength(password: String): String? {
        val reqs = evaluatePasswordRequirements(password)
        if (!reqs.minLength) return "Password must be at least 8 characters long."
        if (!reqs.hasUppercase) return "Password must include at least one uppercase letter."
        if (!reqs.hasLowercase) return "Password must include at least one lowercase letter."
        if (!reqs.hasDigit) return "Password must include at least one digit."
        if (!reqs.hasSpecial) return "Password must include at least one special character."
        return null
    }

    fun generateStrongTempPassword(length: Int = 14): String {
        val upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
        val lower = "abcdefghijkmnopqrstuvwxyz"
        val digits = "23456789"
        val symbols = "@#$%!&*"
        val all = upper + lower + digits + symbols
        val rng = SecureRandom()
        val chars = mutableListOf(
            upper[rng.nextInt(upper.length)],
            lower[rng.nextInt(lower.length)],
            digits[rng.nextInt(digits.length)],
            symbols[rng.nextInt(symbols.length)]
        )
        while (chars.size < length) {
            chars += all[rng.nextInt(all.length)]
        }
        chars.shuffle(rng)
        return chars.joinToString("")
    }
}

sealed interface BiometricReadiness {
    data object StrongHardwareReady : BiometricReadiness
    data object DeviceCredentialReady : BiometricReadiness
    data class Unavailable(val reason: String) : BiometricReadiness
}

data class AdminProvisionResult(
    val uid: String,
    val loginId: String,
    val authEmail: String,
    val tempPassword: String
)

object AuthHelper {
    private const val TAG = "Auth"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val BIOMETRIC_KEY_ALIAS = "flms_biometric_unlock_key_v1"
    private const val AES_GCM_TRANSFORMATION =
        "${KeyProperties.KEY_ALGORITHM_AES}/${KeyProperties.BLOCK_MODE_GCM}/${KeyProperties.ENCRYPTION_PADDING_NONE}"

    private fun db(context: Context): FirebaseFirestore =
        FirebaseFirestore.getInstance(context.applicationContext.getString(R.string.firestore_database_id))

    fun hasPasswordProviderLinked(): Boolean {
        val user = Firebase.auth.currentUser ?: return false
        return user.providerData.any { it.providerId == EmailAuthProvider.PROVIDER_ID }
    }

    fun formatAuthError(err: Throwable, fallback: String = "Authentication failed"): String {
        return when (err) {
            is FirebaseTooManyRequestsException ->
                "Too many failed attempts. Firebase temporarily locked sign-in; wait a few minutes or contact an Administrator."
            is FirebaseAuthRecentLoginRequiredException ->
                "Security check: reauthenticate with your current password before updating credentials."
            is FirebaseAuthInvalidCredentialsException ->
                "Invalid Login ID / Work Email or password. Check your credentials and try again."
            is FirebaseAuthException -> when (err.errorCode) {
                "ERROR_OPERATION_NOT_ALLOWED" ->
                    "Email/Password provider is not enabled yet in Firebase Console > Authentication > Sign-in method."
                "ERROR_EMAIL_ALREADY_IN_USE" ->
                    "An authentication account with this Login ID / email already exists."
                else -> err.localizedMessage ?: fallback
            }
            else -> err.localizedMessage ?: fallback
        }
    }

    suspend fun logAuthEvent(
        context: Context,
        uid: String,
        outcome: String,
        loginId: String = "",
        email: String = "",
        detail: String = ""
    ) {
        if (uid.isBlank() || outcome.isBlank()) return
        runCatching {
            db(context).collection("auth_events").document().set(
                mapOf(
                    "uid" to uid,
                    "email" to email.take(160),
                    "loginId" to loginId.take(64),
                    "portal" to "ANDROID",
                    "outcome" to outcome,
                    "detail" to detail.take(200),
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
        }.onFailure { e ->
            Log.w(TAG, "Auth event logging skipped: ${e.message}")
        }
    }

    /**
     * Authenticates using Work Email OR Admin-provisioned Login ID + Password.
     * Supports:
     * 1) Full email directly (`name@company.com` or `loginid@auth.flms.internal`)
     * 2) Device-paired legacy email lookup in DataStore (`rememberPairedLogin`)
     * 3) Deterministic synthetic auth email `<loginId>@auth.flms.internal`
     */
    suspend fun signInWithIdentifierAndPassword(
        context: Context,
        identifier: String,
        password: String,
        preferences: UserPreferencesRepository
    ): Result<String> {
        val cleanId = identifier.trim().lowercase(Locale.US)
        if (cleanId.isBlank() || password.isBlank()) {
            return Result.failure(IllegalArgumentException("Enter both your Login ID (or Work Email) and password."))
        }
        val candidates = if (cleanId.contains("@")) {
            listOf(cleanId)
        } else {
            val normId = AuthValidation.normalizeLoginId(cleanId)
            if (normId.length < 3) {
                return Result.failure(IllegalArgumentException("Enter a valid Login ID (at least 3 characters) or Work Email."))
            }
            val paired = preferences.resolvePairedEmailForLoginId(normId)
            val synthetic = AuthValidation.syntheticEmailForLoginId(normId)
            listOfNotNull(paired, synthetic).distinct()
        }

        var lastError: Exception? = null
        for (emailCandidate in candidates) {
            try {
                val res = Firebase.auth.signInWithEmailAndPassword(emailCandidate, password).await()
                val signedUid = res.user?.uid.orEmpty()
                preferences.setLastWorkEmail(emailCandidate)
                if (!cleanId.contains("@")) {
                    preferences.rememberPairedLogin(AuthValidation.normalizeLoginId(cleanId), emailCandidate)
                }
                logAuthEvent(
                    context = context,
                    uid = signedUid,
                    outcome = "SUCCESS",
                    loginId = if (cleanId.contains("@")) "" else AuthValidation.normalizeLoginId(cleanId),
                    email = emailCandidate,
                    detail = "Password sign-in succeeded"
                )
                return Result.success(emailCandidate)
            } catch (e: Exception) {
                lastError = e
            }
        }
        return Result.failure(IllegalStateException(formatAuthError(lastError ?: IllegalStateException("Sign-in failed"))))
    }

    /**
     * Queues a Password Reset Request to `/password_reset_requests` (Spark-compatible admin workflow).
     * Admins resolve this from the Admin Panel and issue a new temporary password.
     */
    suspend fun submitPasswordResetRequest(
        context: Context,
        loginIdOrEmail: String,
        employeeName: String,
        contactNote: String
    ): Result<Unit> {
        val cleanId = loginIdOrEmail.trim().lowercase(Locale.US)
        if (cleanId.length < 2) {
            return Result.failure(IllegalArgumentException("Enter your Login ID or Work Email (min 2 characters)."))
        }
        return try {
            val payload = mutableMapOf<String, Any>(
                "loginId" to cleanId.take(120),
                "status" to "PENDING",
                "portal" to "ANDROID",
                "createdAt" to FieldValue.serverTimestamp()
            )
            employeeName.trim().take(100).takeIf { it.isNotEmpty() }?.let { payload["employeeName"] = it }
            contactNote.trim().take(240).takeIf { it.isNotEmpty() }?.let { payload["contactNote"] = it }
            db(context).collection("password_reset_requests").document().set(payload).await()
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(IllegalStateException(formatAuthError(e, "Failed to submit reset request")))
        }
    }

    /**
     * Completes forced temporary password rotation on first login.
     * Clears `mustChangePassword` and `tempPasswordExpiresAt` in `/users/{uid}` and logs audit event.
     */
    suspend fun completeForcedPasswordChange(
        context: Context,
        preferences: UserPreferencesRepository,
        newPassword: String,
        confirmPassword: String,
        currentPasswordForReauth: String = ""
    ): Result<Unit> {
        val user = Firebase.auth.currentUser
            ?: return Result.failure(IllegalStateException("No signed-in user."))
        val email = user.email
            ?: return Result.failure(IllegalStateException("Authentication email missing on account."))
        if (newPassword != confirmPassword) {
            return Result.failure(IllegalArgumentException("Passwords do not match."))
        }
        AuthValidation.validatePasswordStrength(newPassword)?.let {
            return Result.failure(IllegalArgumentException(it))
        }

        return try {
            if (currentPasswordForReauth.isNotBlank()) {
                val cred = EmailAuthProvider.getCredential(email, currentPasswordForReauth)
                user.reauthenticate(cred).await()
            }
            user.updatePassword(newPassword).await()
            db(context).collection("users").document(user.uid).update(
                mapOf(
                    "authLinkedPassword" to true,
                    "mustChangePassword" to false,
                    "tempPasswordUsed" to true,
                    "tempPasswordExpiresAt" to FieldValue.delete(),
                    "passwordUpdatedAt" to FieldValue.serverTimestamp(),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            preferences.clearBiometricEnvelope()
            preferences.setBiometricUnlock(false)
            logAuthEvent(
                context = context,
                uid = user.uid,
                outcome = "FIRST_LOGIN_PASSWORD_CHANGED",
                email = email,
                detail = "Completed mandatory first-login password rotation"
            )
            FlmsAuditLogger.recordAuditLog(
                db = db(context),
                userId = user.uid,
                actionDescription = "Completed mandatory first-login temporary password rotation",
                portal = "ANDROID",
                category = "SECURITY",
                action = "FIRST_LOGIN_PASSWORD_CHANGED",
                targetType = "EMPLOYEE",
                targetId = user.uid
            )
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(IllegalStateException(formatAuthError(e, "Failed to set new password")))
        }
    }

    /** Reauthenticates with current password and updates Firebase Auth password cleanly. */
    suspend fun reauthenticateAndUpdatePassword(
        context: Context,
        preferences: UserPreferencesRepository,
        currentPassword: String,
        newPassword: String,
        confirmPassword: String
    ): Result<Unit> {
        val user = Firebase.auth.currentUser
            ?: return Result.failure(IllegalStateException("No signed-in user."))
        val email = user.email
            ?: return Result.failure(IllegalStateException("Email missing on signed-in account."))
        if (currentPassword.isBlank()) {
            return Result.failure(IllegalArgumentException("Enter your current password."))
        }
        if (newPassword != confirmPassword) {
            return Result.failure(IllegalArgumentException("New passwords do not match."))
        }
        AuthValidation.validatePasswordStrength(newPassword)?.let {
            return Result.failure(IllegalArgumentException(it))
        }

        return try {
            val cred = EmailAuthProvider.getCredential(email, currentPassword)
            user.reauthenticate(cred).await()
            user.updatePassword(newPassword).await()
            runCatching {
                db(context).collection("users").document(user.uid).update(
                    mapOf(
                        "authLinkedPassword" to true,
                        "mustChangePassword" to false,
                        "tempPasswordUsed" to true,
                        "tempPasswordExpiresAt" to FieldValue.delete(),
                        "passwordUpdatedAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            preferences.clearBiometricEnvelope()
            preferences.setBiometricUnlock(false)
            logAuthEvent(
                context = context,
                uid = user.uid,
                outcome = "PASSWORD_CHANGED",
                email = email,
                detail = "Self-service password updated"
            )
            FlmsAuditLogger.recordAuditLog(
                db = db(context),
                userId = user.uid,
                actionDescription = "Updated password via reauthenticated security flow",
                portal = "ANDROID",
                category = "SECURITY",
                action = "PASSWORD_CHANGED",
                targetType = "EMPLOYEE",
                targetId = user.uid
            )
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(IllegalStateException(formatAuthError(e, "Password update failed")))
        }
    }

    /**
     * Spark-tier Admin Employee Provisioning using a temporary isolated secondary FirebaseApp
     * so the Admin session on the primary app stays uninterrupted.
     * NEVER stores the temporary password in Firestore — returns it in-memory once for Admin sharing.
     */
    suspend fun adminProvisionEmployeeAccount(
        context: Context,
        adminUid: String,
        adminName: String,
        loginIdInput: String,
        name: String,
        mobile: String,
        contactEmail: String,
        role: String,
        designation: String,
        department: String,
        branchId: String,
        branchName: String,
        reportsTo: String,
        monthlyTarget: Long,
        temporaryPasswordInput: String = "",
        tempPasswordExpiryHours: Long = 24L
    ): Result<AdminProvisionResult> {
        return Result.failure(IllegalStateException("Client-side employee provisioning has been deprecated for security. Please use the secure Local Admin CLI (npx flms-admin provision)."))
    }

    fun signOut(
        scope: CoroutineScope,
        onSignOutComplete: () -> Unit = {}
    ) {
        scope.launch {
            withContext(NonCancellable) {
                runCatching { Firebase.auth.signOut() }
                onSignOutComplete()
            }
        }
    }

    fun inspectBiometricReadiness(context: Context): BiometricReadiness {
        val manager = BiometricManager.from(context)
        return when (manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)) {
            BiometricManager.BIOMETRIC_SUCCESS -> BiometricReadiness.StrongHardwareReady
            else -> when (
                val weakOrPin = manager.canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
            ) {
                BiometricManager.BIOMETRIC_SUCCESS -> BiometricReadiness.DeviceCredentialReady
                BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE ->
                    BiometricReadiness.Unavailable("No biometric hardware available on this device.")
                BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE ->
                    BiometricReadiness.Unavailable("Biometric sensor temporarily unavailable.")
                BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ->
                    BiometricReadiness.Unavailable("No fingerprint, face, or screen lock enrolled in Android Settings.")
                BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED ->
                    BiometricReadiness.Unavailable("Biometric sensor requires a system security update.")
                else -> BiometricReadiness.Unavailable("Biometric authentication unavailable (code $weakOrPin).")
            }
        }
    }

    fun canUseBiometrics(context: Context): Boolean =
        inspectBiometricReadiness(context) !is BiometricReadiness.Unavailable

    private fun getOrGenerateSecretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        if (!keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
            generateBiometricKey()
        }
        return keyStore.getKey(BIOMETRIC_KEY_ALIAS, null) as SecretKey
    }

    private fun getEncryptCipher(): Cipher {
        val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrGenerateSecretKey())
        return cipher
    }

    private fun getDecryptCipher(ivBytes: ByteArray): Cipher {
        val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrGenerateSecretKey(), GCMParameterSpec(128, ivBytes))
        return cipher
    }

    private fun generateBiometricKey() {
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val builder = KeyGenParameterSpec.Builder(
            BIOMETRIC_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            builder.setInvalidatedByBiometricEnrollment(true)
        }
        keyGen.init(builder.build())
        keyGen.generateKey()
    }

    private fun deleteBiometricKey() {
        runCatching {
            val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            if (keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
                keyStore.deleteEntry(BIOMETRIC_KEY_ALIAS)
            }
        }
    }

    fun enrollBiometricPasswordLogin(
        context: Context,
        currentPassword: String,
        preferences: UserPreferencesRepository,
        scope: CoroutineScope,
        onResult: (Result<Unit>) -> Unit
    ) {
        val activity = context as? FragmentActivity
        if (activity == null) {
            onResult(Result.failure(IllegalStateException("Biometric enrollment requires a FragmentActivity.")))
            return
        }
        val user = Firebase.auth.currentUser
        val email = user?.email
        if (user == null || email.isNullOrBlank()) {
            onResult(Result.failure(IllegalStateException("Sign in first before enrolling biometric login.")))
            return
        }
        if (inspectBiometricReadiness(context) !is BiometricReadiness.StrongHardwareReady) {
            onResult(Result.failure(IllegalStateException("Strong hardware biometrics (Fingerprint/Class-3 Face) required for encrypted credential sealing.")))
            return
        }
        if (currentPassword.isBlank()) {
            onResult(Result.failure(IllegalArgumentException("Enter your current FLMS password to bind biometric login.")))
            return
        }

        scope.launch {
            try {
                val cred = EmailAuthProvider.getCredential(email, currentPassword)
                user.reauthenticate(cred).await()

                val encryptCipher = try {
                    getEncryptCipher()
                } catch (_: KeyPermanentlyInvalidatedException) {
                    deleteBiometricKey()
                    getEncryptCipher()
                }

                val executor = ContextCompat.getMainExecutor(activity)
                val promptInfo = BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Enable Biometric Login")
                    .setSubtitle("Verify fingerprint or face to seal hardware-encrypted login")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText("Cancel")
                    .build()

                val prompt = BiometricPrompt(
                    activity,
                    executor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            val unlockedCipher = result.cryptoObject?.cipher
                            if (unlockedCipher == null) {
                                onResult(Result.failure(IllegalStateException("Hardware cipher missing after biometric verification.")))
                                return
                            }
                            scope.launch {
                                runCatching {
                                    val payload = "$email\n$currentPassword".toByteArray(StandardCharsets.UTF_8)
                                    val ciphertext = unlockedCipher.doFinal(payload)
                                    payload.fill(0)
                                    val iv = unlockedCipher.iv
                                    preferences.saveEncryptedBiometricEnvelope(
                                        ciphertextB64 = Base64.encodeToString(ciphertext, Base64.NO_WRAP),
                                        ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
                                    )
                                }.onSuccess {
                                    onResult(Result.success(Unit))
                                }.onFailure { err ->
                                    onResult(Result.failure(err))
                                }
                            }
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            onResult(Result.failure(IllegalStateException(errString.toString())))
                        }

                        override fun onAuthenticationFailed() {
                            // Prompt remains open for retry.
                        }
                    }
                )
                prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(encryptCipher))
            } catch (e: Exception) {
                onResult(Result.failure(IllegalStateException(formatAuthError(e, "Password verification failed"))))
            }
        }
    }

    fun authenticateWithBiometrics(
        context: Context,
        preferences: UserPreferencesRepository,
        scope: CoroutineScope,
        title: String = "Biometric Login · FLMS",
        subtitle: String = "Verify fingerprint or face to unlock FLMS",
        onPasswordSignInSucceeded: (email: String) -> Unit,
        onError: (String) -> Unit
    ) {
        val activity = context as? FragmentActivity
        if (activity == null) {
            onError("Biometric prompt requires FragmentActivity host.")
            return
        }
        val readiness = inspectBiometricReadiness(context)
        if (readiness is BiometricReadiness.Unavailable) {
            onError(readiness.reason)
            return
        }

        scope.launch {
            val envelope = preferences.getEncryptedBiometricEnvelope()
            if (readiness !is BiometricReadiness.StrongHardwareReady || envelope == null) {
                onError("Enable hardware Biometric Login from your Profile after signing in with your password.")
                return@launch
            }

            val (cipherB64, ivB64) = envelope
            val decryptCipher = try {
                getDecryptCipher(Base64.decode(ivB64, Base64.NO_WRAP))
            } catch (e: KeyPermanentlyInvalidatedException) {
                Log.w(TAG, "Biometric KeyStore key invalidated by enrollment change", e)
                deleteBiometricKey()
                preferences.clearBiometricEnvelope()
                onError("Device biometrics changed. Sign in with Password to re-enable biometric login.")
                return@launch
            } catch (e: Exception) {
                Log.w(TAG, "Unable to initialize decrypt cipher: ${e.message}")
                onError("Biometric keystore locked. Sign in with your Login ID and password.")
                return@launch
            }

            val executor = ContextCompat.getMainExecutor(activity)
            val promptInfo = BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButtonText("Use Password")
                .setConfirmationRequired(false)
                .build()

            val prompt = BiometricPrompt(
                activity,
                executor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val unlocked = result.cryptoObject?.cipher
                        if (unlocked == null) {
                            onError("Hardware biometric cipher missing.")
                            return
                        }
                        scope.launch {
                            val decrypted = runCatching {
                                val plainBytes = unlocked.doFinal(Base64.decode(cipherB64, Base64.NO_WRAP))
                                val text = String(plainBytes, StandardCharsets.UTF_8)
                                plainBytes.fill(0)
                                text
                            }.getOrElse { err ->
                                onError(err.localizedMessage ?: "Failed to unseal biometric credentials.")
                                return@launch
                            }
                            val split = decrypted.split("\n", limit = 2)
                            if (split.size != 2) {
                                preferences.clearBiometricEnvelope()
                                onError("Stored biometric envelope corrupted; sign in with password.")
                                return@launch
                            }
                            val (email, pw) = split
                            val signInRes = signInWithIdentifierAndPassword(context, email, pw, preferences)
                            signInRes.onSuccess { resolved ->
                                onPasswordSignInSucceeded(resolved)
                            }.onFailure { err ->
                                onError(err.localizedMessage ?: "Biometric credential sign-in failed.")
                            }
                        }
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                            errorCode != BiometricPrompt.ERROR_USER_CANCELED
                        ) {
                            onError(errString.toString())
                        } else {
                            onError("Biometric unlock cancelled")
                        }
                    }

                    override fun onAuthenticationFailed() {
                        onError("Biometric not recognized. Try again or use Password.")
                    }
                }
            )
            prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(decryptCipher))
        }
    }
}
