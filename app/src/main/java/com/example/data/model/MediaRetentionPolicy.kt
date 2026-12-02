package com.example.data.model

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date
import java.util.UUID

@Keep
@IgnoreExtraProperties
data class MediaRetentionSettings(
    @DocumentId val id: String = "media_retention",
    val enabled: Boolean = false,
    val retentionDays: Int = 30,
    val eligibleCategories: List<String> = listOf("LIVE_PROFILE_PHOTO", "LIVE_BUSINESS_PHOTO"),
    val excludeKyc: Boolean = true,
    val kycRetentionApproved: Boolean = false,
    val complianceOfficerName: String = "",
    val complianceApprovalNote: String = "",
    val legalHoldOverrideAllowed: Boolean = false,
    val storageProvider: String = "S3_COMPATIBLE",
    val updatedBy: String = "",
    val updatedByUid: String = "",
    @ServerTimestamp val updatedAt: Timestamp? = null
)

data class LeadStatusRetentionTransition(
    val transitionType: String,
    val fields: Map<String, Any?>,
    val operationId: String? = null,
    val cancelledOperationId: String? = null
)

object MediaRetentionPolicyHelper {
    const val DEFAULT_RETENTION_DAYS = 30
    const val DAY_MILLIS = 86_400_000L

    val ELIGIBLE_PHOTO_TYPES = listOf("LIVE_PROFILE_PHOTO", "LIVE_BUSINESS_PHOTO")
    val KYC_DOC_TYPES = setOf("PAN_CARD", "AADHAAR_FRONT", "AADHAAR_BACK", "ADDRESS_PROOF")

    fun generateOperationId(nowMillis: Long = System.currentTimeMillis()): String {
        val shortHex = UUID.randomUUID().toString().replace("-", "").take(12).uppercase()
        return "RET-$nowMillis-$shortHex"
    }

    fun buildRejectionRetentionFields(
        reason: String,
        actorUid: String,
        actorName: String,
        retentionDays: Int = DEFAULT_RETENTION_DAYS,
        nowMillis: Long = System.currentTimeMillis(),
        operationId: String = generateOperationId(nowMillis)
    ): Map<String, Any> {
        val safeDays = retentionDays.coerceIn(1, 3650)
        val rejectedDate = Date(nowMillis)
        val deleteAfterDate = Date(nowMillis + safeDays.toLong() * DAY_MILLIS)
        val cleanReason = reason.trim().ifBlank { "Rejected in review" }.take(400)
        val actorLabel = if (actorName.isNotBlank()) {
            "${actorName.trim()} (${actorUid.ifBlank { "unknown" }})"
        } else {
            actorUid.ifBlank { "SYSTEM" }
        }.take(160)

        return mapOf(
            "rejectedAt" to Timestamp(rejectedDate),
            "mediaRetentionStatus" to "PENDING_DELETION",
            "mediaDeleteAfter" to Timestamp(deleteAfterDate),
            "rejectedBy" to actorLabel,
            "rejectedByUid" to actorUid.take(128),
            "rejectedByName" to actorName.trim().take(100),
            "rejectionReason" to cleanReason,
            "operationId" to operationId
        )
    }

    fun buildReopenedCancellationFields(
        previousOperationId: String?,
        actorUid: String,
        actorName: String,
        nowMillis: Long = System.currentTimeMillis()
    ): Map<String, Any?> {
        val actorLabel = if (actorName.isNotBlank()) {
            "${actorName.trim()} (${actorUid.ifBlank { "unknown" }})"
        } else {
            actorUid.ifBlank { "SYSTEM" }
        }.take(160)

        return mapOf(
            "mediaRetentionStatus" to "CANCELLED",
            "operationId" to null,
            "cancelledOperationId" to previousOperationId?.takeIf { it.isNotBlank() },
            "mediaDeleteAfter" to null,
            "mediaDeletionCancelledAt" to Timestamp(Date(nowMillis)),
            "mediaDeletionCancelledBy" to actorLabel,
            "appealActive" to false
        )
    }

    fun computeLeadStatusRetentionUpdates(
        previousLead: Lead,
        nextStatus: LeadStatus,
        reason: String,
        actorUid: String,
        actorName: String,
        retentionDays: Int = DEFAULT_RETENTION_DAYS,
        nowMillis: Long = System.currentTimeMillis()
    ): LeadStatusRetentionTransition {
        val prevStatus = previousLead.standardizedStatus
        if (nextStatus == LeadStatus.REJECTED) {
            if (prevStatus == LeadStatus.REJECTED &&
                previousLead.rejectedAt != null &&
                previousLead.operationId.isNotBlank() &&
                previousLead.mediaRetentionStatus == "PENDING_DELETION"
            ) {
                return LeadStatusRetentionTransition(
                    transitionType = "STAYED_REJECTED",
                    fields = mapOf("rejectionReason" to reason.trim().ifBlank { previousLead.rejectionReason }.take(400)),
                    operationId = previousLead.operationId
                )
            }
            val opId = generateOperationId(nowMillis)
            return LeadStatusRetentionTransition(
                transitionType = "REJECTED",
                fields = buildRejectionRetentionFields(
                    reason = reason,
                    actorUid = actorUid,
                    actorName = actorName,
                    retentionDays = retentionDays,
                    nowMillis = nowMillis,
                    operationId = opId
                ),
                operationId = opId
            )
        }

        if (prevStatus == LeadStatus.REJECTED && nextStatus != LeadStatus.REJECTED) {
            val prevOpId = previousLead.operationId.takeIf { it.isNotBlank() }
            return LeadStatusRetentionTransition(
                transitionType = "REOPENED_FROM_REJECTED",
                fields = buildReopenedCancellationFields(
                    previousOperationId = prevOpId,
                    actorUid = actorUid,
                    actorName = actorName,
                    nowMillis = nowMillis
                ),
                cancelledOperationId = prevOpId
            )
        }

        return LeadStatusRetentionTransition(
            transitionType = "NO_RETENTION_CHANGE",
            fields = emptyMap()
        )
    }
}
