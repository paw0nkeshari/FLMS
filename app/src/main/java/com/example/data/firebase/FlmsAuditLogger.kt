/*
 * File: FlmsAuditLogger.kt
 * Application: FLMS Android App
 * Module: Cross-App 'AuditLog' Firestore Collection Helper
 * Purpose: Records immutable critical business & security actions into the shared 'AuditLog'
 *          Firestore collection with userId, server timestamp, and actionDescription across
 *          Android, Staff Web App, and Admin Control Panel.
 */

package com.example.data.firebase

import android.util.Log
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await
import java.util.Locale

object FlmsAuditLogger {
    private const val TAG = "FlmsAuditLogger"
    const val COLLECTION_AUDIT_LOG = "AuditLog"

    /**
     * Pure JVM-testable builder creating a secret-free AuditLog payload matching firestore.rules.
     */
    fun buildAuditLogPayload(
        userId: String,
        actionDescription: String,
        actorName: String = "",
        portal: String = "ANDROID",
        category: String = "SYSTEM",
        action: String = "",
        targetType: String = "",
        targetId: String = ""
    ): Map<String, Any> {
        val cleanUid = userId.trim()
        require(cleanUid.isNotEmpty()) { "AuditLog requires a non-empty userId" }
        val cleanDesc = actionDescription.trim().let {
            if (it.length >= 3) it.take(500) else "System action recorded"
        }
        val payload = mutableMapOf<String, Any>(
            "userId" to cleanUid.take(128),
            "actionDescription" to cleanDesc,
            "portal" to portal.trim().ifBlank { "ANDROID" }.uppercase(Locale.US).take(32),
            "category" to category.trim().ifBlank { "SYSTEM" }.uppercase(Locale.US).take(40)
        )
        actorName.trim().take(120).takeIf { it.isNotEmpty() }?.let { payload["actorName"] = it }
        action.trim().take(80).takeIf { it.isNotEmpty() }?.let { payload["action"] = it }
        targetType.trim().take(64).takeIf { it.isNotEmpty() }?.let { payload["targetType"] = it }
        targetId.trim().take(128).takeIf { it.isNotEmpty() }?.let { payload["targetId"] = it }
        return payload
    }

    /**
     * Appends an immutable record to Firestore collection 'AuditLog' with serverTimestamp().
     * Never throws to callers so primary user operations stay resilient.
     */
    suspend fun recordAuditLog(
        db: FirebaseFirestore,
        userId: String,
        actionDescription: String,
        actorName: String = "",
        portal: String = "ANDROID",
        category: String = "SYSTEM",
        action: String = "",
        targetType: String = "",
        targetId: String = ""
    ) {
        if (userId.isBlank()) return
        runCatching {
            val payload = buildAuditLogPayload(
                userId = userId,
                actionDescription = actionDescription,
                actorName = actorName,
                portal = portal,
                category = category,
                action = action,
                targetType = targetType,
                targetId = targetId
            ).toMutableMap()
            payload["timestamp"] = FieldValue.serverTimestamp()
            db.collection(COLLECTION_AUDIT_LOG).document().set(payload).await()
        }.onFailure { err ->
            Log.w(TAG, "AuditLog write skipped: ${err.message}")
        }
    }
}
