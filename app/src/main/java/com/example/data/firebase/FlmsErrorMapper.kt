package com.example.data.firebase

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthRecentLoginRequiredException
import com.google.firebase.firestore.FirebaseFirestoreException
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.Locale

/**
 * Maps technical Firebase Auth, Firestore, and network exceptions into clean,
 * actionable user-facing messages without leaking raw SDK codes, project paths,
 * or stack/JSON internals.
 */
object FlmsErrorMapper {

    fun toUserMessage(
        error: Throwable?,
        fallback: String = "Something went wrong. Please try again."
    ): String {
        if (error == null) return fallback
        val chain = generateSequence(error) { it.cause }.take(8).toList()

        chain.firstOrNull { it is FirebaseTooManyRequestsException }?.let {
            return "Too many attempts. Please wait a few minutes or contact an Administrator."
        }
        chain.firstOrNull { it is FirebaseAuthRecentLoginRequiredException }?.let {
            return "Security verification required. Re-enter your current password and try again."
        }
        chain.firstOrNull { it is FirebaseAuthInvalidCredentialsException }?.let {
            return "Invalid Login ID / Work Email or password. Check your credentials and try again."
        }
        chain.firstOrNull { it is FirebaseAuthException }?.let { authErr ->
            val code = (authErr as FirebaseAuthException).errorCode
            return mapCodeMessage(code = code, rawMessage = authErr.localizedMessage, fallback = fallback)
        }
        chain.firstOrNull { it is FirebaseFirestoreException }?.let { fsErr ->
            val codeName = (fsErr as FirebaseFirestoreException).code.name
            return mapCodeMessage(code = codeName, rawMessage = fsErr.localizedMessage, fallback = fallback)
        }
        chain.firstOrNull { it is FirebaseNetworkException }?.let {
            return "Network connection issue. Check your internet access and try again."
        }
        chain.firstOrNull {
            it is UnknownHostException || it is SocketTimeoutException || it is ConnectException
        }?.let {
            return "Unable to reach FLMS services. Check your internet connection and retry."
        }
        chain.firstOrNull { it is IOException }?.let { ioErr ->
            return mapCodeMessage(code = "UNAVAILABLE", rawMessage = ioErr.message, fallback = fallback)
        }
        chain.firstOrNull { it is IllegalArgumentException }?.let { argErr ->
            return sanitizeReadableMessage(argErr.message, fallback)
        }

        val root = chain.lastOrNull() ?: error
        return mapCodeMessage(
            code = null,
            rawMessage = root.localizedMessage ?: root.message ?: error.localizedMessage,
            fallback = fallback
        )
    }

    /**
     * Pure-Kotlin error code and raw message mapper (testable on JVM without Android/Firebase mocks).
     */
    fun mapCodeMessage(
        code: String?,
        rawMessage: String?,
        fallback: String = "Something went wrong. Please try again."
    ): String {
        val normCode = code?.trim()?.uppercase(Locale.US).orEmpty()
        val raw = rawMessage?.trim().orEmpty()
        val rawUpper = raw.uppercase(Locale.US)

        when (normCode) {
            "ERROR_INVALID_CREDENTIAL",
            "INVALID_LOGIN_CREDENTIALS",
            "ERROR_WRONG_PASSWORD",
            "ERROR_USER_NOT_FOUND",
            "ERROR_INVALID_EMAIL" ->
                return "Invalid Login ID / Work Email or password. Check your credentials and try again."

            "ERROR_USER_DISABLED" ->
                return "This account has been deactivated. Contact your FLMS Administrator."

            "ERROR_TOO_MANY_REQUESTS" ->
                return "Too many attempts. Please wait a few minutes and try again."

            "ERROR_REQUIRES_RECENT_LOGIN" ->
                return "Security verification required. Re-enter your current password and try again."

            "ERROR_OPERATION_NOT_ALLOWED" ->
                return "Sign-in method is disabled in system configuration. Contact an Administrator."

            "ERROR_EMAIL_ALREADY_IN_USE" ->
                return "An account with this Login ID or email already exists."

            "ERROR_WEAK_PASSWORD" ->
                return "Password does not meet security requirements (8+ characters with upper, lower, digit, and symbol)."

            "ERROR_NETWORK_REQUEST_FAILED" ->
                return "Network connection issue. Check your internet access and try again."

            "PERMISSION_DENIED" ->
                return "You do not have permission to perform this action, or your branch/role access does not cover this record."

            "UNAUTHENTICATED" ->
                return "Your session has expired. Please sign in again."

            "UNAVAILABLE", "DEADLINE_EXCEEDED" ->
                return "Service temporarily unavailable. Check your connection and try again."

            "ALREADY_EXISTS" ->
                return "This record already exists."

            "NOT_FOUND" ->
                return "The requested record or parent configuration could not be found."

            "FAILED_PRECONDITION" ->
                return "Action cannot be completed because required setup or prerequisite data is missing."

            "INVALID_ARGUMENT" ->
                return "Submitted details are invalid or incomplete. Review the form and try again."

            "RESOURCE_EXHAUSTED" ->
                return "Request limit reached temporarily. Please wait a moment and try again."

            "ABORTED" ->
                return "Update conflicted with another change. Please refresh and try again."
        }

        if (rawUpper.contains("INVALID_LOGIN_CREDENTIALS") ||
            rawUpper.contains("ERROR_INVALID_CREDENTIAL") ||
            rawUpper.contains("WRONG_PASSWORD") ||
            rawUpper.contains("USER_NOT_FOUND")
        ) {
            return "Invalid Login ID / Work Email or password. Check your credentials and try again."
        }
        if (rawUpper.contains("USER_DISABLED")) {
            return "This account has been deactivated. Contact your FLMS Administrator."
        }
        if (rawUpper.contains("TOO_MANY_REQUESTS") || rawUpper.contains("TOO MANY ATTEMPTS")) {
            return "Too many attempts. Please wait a few minutes and try again."
        }
        if (rawUpper.contains("PERMISSION_DENIED") || rawUpper.contains("INSUFFICIENT PERMISSIONS")) {
            return "You do not have permission to perform this action."
        }
        if (rawUpper.contains("UNAVAILABLE") ||
            rawUpper.contains("DEADLINE_EXCEEDED") ||
            rawUpper.contains("NETWORK_ERROR") ||
            rawUpper.contains("UNABLE TO RESOLVE HOST") ||
            rawUpper.contains("FAILED TO CONNECT") ||
            rawUpper.contains("TIMED OUT")
        ) {
            return "Network or service connection issue. Check your internet access and try again."
        }
        if (rawUpper.contains("FAILED_PRECONDITION")) {
            return "Action cannot be completed because required prerequisite configuration or index is missing."
        }

        return sanitizeReadableMessage(raw, fallback)
    }

    fun sanitizeReadableMessage(rawMessage: String?, fallback: String): String {
        val raw = rawMessage?.trim().orEmpty()
        if (raw.isBlank()) return fallback
        val technicalMarkers = listOf(
            "FirebaseFirestoreException",
            "FirebaseAuthException",
            "com.google.",
            "java.lang.",
            "java.net.",
            "projects/",
            "databases/",
            "\tat ",
            "{",
            "Status{code=",
            "PERMISSION_DENIED:"
        )
        if (technicalMarkers.any { raw.contains(it, ignoreCase = true) }) {
            return fallback
        }
        if (raw.length > 220) {
            return fallback
        }
        return raw
    }
}
