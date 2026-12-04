package com.example.data.repository

import android.content.Context
import android.util.Log
import com.example.R
import com.example.data.firebase.FlmsAuditLogger
import com.example.data.firebase.OperationType
import com.example.data.firebase.handleFirestoreError
import com.example.data.model.AdminAuditLogEntry
import com.example.data.model.AuditLogEntry
import com.example.data.model.AuthEventEntry
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DynamicFieldDefinition
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadMigrationPreview
import com.example.data.model.LeadStatus
import com.example.data.model.MasterDataValidator
import com.example.data.model.MasterOption
import com.example.data.model.MediaRetentionPolicyHelper
import com.example.data.model.PasswordResetRequest
import com.example.data.model.PermissionActionEntry
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldRule
import com.example.data.model.buildLeadMigrationPreview
import com.google.firebase.Firebase
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

data class AnalyticsDateRange(
    val startDateKey: String,
    val endDateKey: String,
    val presetDays: Int? = null
) {
    fun toTimestampBounds(timeZone: TimeZone = TimeZone.getDefault()): Pair<Timestamp, Timestamp> {
        val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            isLenient = false
            this.timeZone = timeZone
        }
        val startCal = Calendar.getInstance(timeZone).apply {
            time = sdf.parse(startDateKey) ?: Date()
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val endCal = Calendar.getInstance(timeZone).apply {
            time = sdf.parse(endDateKey) ?: Date()
            set(Calendar.HOUR_OF_DAY, 23)
            set(Calendar.MINUTE, 59)
            set(Calendar.SECOND, 59)
            set(Calendar.MILLISECOND, 999)
        }
        return Timestamp(startCal.time) to Timestamp(endCal.time)
    }

    companion object {
        fun lastDays(
            days: Int,
            nowMillis: Long = System.currentTimeMillis(),
            timeZone: TimeZone = TimeZone.getDefault()
        ): AnalyticsDateRange {
            val safeDays = days.coerceAtLeast(1)
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                this.timeZone = timeZone
            }
            val endCal = Calendar.getInstance(timeZone).apply { timeInMillis = nowMillis }
            val startCal = Calendar.getInstance(timeZone).apply {
                timeInMillis = nowMillis
                add(Calendar.DAY_OF_YEAR, -(safeDays - 1))
            }
            return AnalyticsDateRange(
                startDateKey = sdf.format(startCal.time),
                endDateKey = sdf.format(endCal.time),
                presetDays = safeDays
            )
        }

        fun fromPickerUtcMillis(startUtcMillis: Long, endUtcMillis: Long): AnalyticsDateRange {
            val utc = TimeZone.getTimeZone("UTC")
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                this.timeZone = utc
            }
            val minMillis = minOf(startUtcMillis, endUtcMillis)
            val maxMillis = maxOf(startUtcMillis, endUtcMillis)
            return AnalyticsDateRange(
                startDateKey = sdf.format(Date(minMillis)),
                endDateKey = sdf.format(Date(maxMillis)),
                presetDays = null
            )
        }
    }
}

data class KpiGrowthMetric(
    val currentValue: Long,
    val previousValue: Long,
    val growthPercent: Double
)

data class DashboardKpiComparison(
    val dayCount: Int,
    val previousStartDateKey: String,
    val previousEndDateKey: String,
    val totalLeads: KpiGrowthMetric,
    val disbursedVolume: KpiGrowthMetric
)

fun computeKpiGrowthPercent(current: Long, previous: Long): Double {
    if (previous <= 0L) {
        return if (current > 0L) 100.0 else 0.0
    }
    return ((current - previous).toDouble() / previous.toDouble()) * 100.0
}

fun computeDashboardKpiComparison(
    leads: List<Lead>,
    range: AnalyticsDateRange,
    timeZone: TimeZone = TimeZone.getDefault()
): DashboardKpiComparison {
    val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
        isLenient = false
        this.timeZone = timeZone
    }
    val startParsed = sdf.parse(range.startDateKey) ?: Date()
    val endParsed = sdf.parse(range.endDateKey) ?: Date()

    val startCal = Calendar.getInstance(timeZone).apply {
        time = startParsed
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    val endCal = Calendar.getInstance(timeZone).apply {
        time = endParsed
        set(Calendar.HOUR_OF_DAY, 23)
        set(Calendar.MINUTE, 59)
        set(Calendar.SECOND, 59)
        set(Calendar.MILLISECOND, 999)
    }

    val dayCount = (((endCal.timeInMillis - startCal.timeInMillis) / 86_400_000L).toInt() + 1).coerceAtLeast(1)

    val prevEndCal = Calendar.getInstance(timeZone).apply {
        time = startParsed
        add(Calendar.DAY_OF_YEAR, -1)
        set(Calendar.HOUR_OF_DAY, 23)
        set(Calendar.MINUTE, 59)
        set(Calendar.SECOND, 59)
        set(Calendar.MILLISECOND, 999)
    }
    val prevStartCal = Calendar.getInstance(timeZone).apply {
        time = startParsed
        add(Calendar.DAY_OF_YEAR, -dayCount)
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }

    val startMs = startCal.timeInMillis
    val endMs = endCal.timeInMillis
    val prevStartMs = prevStartCal.timeInMillis
    val prevEndMs = prevEndCal.timeInMillis

    var currLeads = 0L
    var prevLeads = 0L
    var currVol = 0L
    var prevVol = 0L

    for (lead in leads) {
        val leadTs = lead.createdAt ?: lead.updatedAt
        if (leadTs != null) {
            val ms = leadTs.toDate().time
            if (ms in startMs..endMs) currLeads++
            else if (ms in prevStartMs..prevEndMs) prevLeads++
        }

        val disbursed = lead.disbursedAmount ?: 0L
        if (disbursed > 0L) {
            val disbTs = lead.disbursedAt ?: lead.updatedAt ?: lead.createdAt
            if (disbTs != null) {
                val dms = disbTs.toDate().time
                if (dms in startMs..endMs) currVol += disbursed
                else if (dms in prevStartMs..prevEndMs) prevVol += disbursed
            }
        }
    }

    return DashboardKpiComparison(
        dayCount = dayCount,
        previousStartDateKey = sdf.format(prevStartCal.time),
        previousEndDateKey = sdf.format(prevEndCal.time),
        totalLeads = KpiGrowthMetric(
            currentValue = currLeads,
            previousValue = prevLeads,
            growthPercent = computeKpiGrowthPercent(currLeads, prevLeads)
        ),
        disbursedVolume = KpiGrowthMetric(
            currentValue = currVol,
            previousValue = prevVol,
            growthPercent = computeKpiGrowthPercent(currVol, prevVol)
        )
    )
}

class FlmsAdminRepository(
    private val db: FirebaseFirestore,
    private val auth: FirebaseAuth = Firebase.auth
) {
    constructor(context: Context) : this(
        db = FirebaseFirestore.getInstance(
            context.applicationContext.getString(R.string.firestore_database_id)
        )
    )

    private fun requireUserId(): String {
        return auth.currentUser?.uid
            ?: throw IllegalStateException("User must be signed in before accessing Firestore.")
    }

    fun observeAllTeamLeads(branchIdFilter: String? = null): Flow<List<Lead>> = flow {
        requireUserId()
        val ref = if (!branchIdFilter.isNullOrBlank()) {
            db.collection("leads").whereEqualTo("branchId", branchIdFilter)
        } else {
            db.collection("leads")
        }
        emitAll(
            ref.snapshots()
                .map { snap ->
                    snap.toObjects(
                        Lead::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "leads/admin")
                    throw error
                }
        )
    }

    fun observeAllUsers(branchIdFilter: String? = null): Flow<List<EmployeeProfile>> = flow {
        requireUserId()
        val ref = if (!branchIdFilter.isNullOrBlank()) {
            db.collection("users").whereEqualTo("branchId", branchIdFilter)
        } else {
            db.collection("users")
        }
        emitAll(
            ref.snapshots()
                .map { snap ->
                    snap.toObjects(
                        EmployeeProfile::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "users/admin")
                    throw error
                }
        )
    }

    fun observeAllSiteVisits(
        range: AnalyticsDateRange = AnalyticsDateRange.lastDays(30),
        branchNameFilter: String? = null
    ): Flow<List<SiteVisitLog>> = flow {
        requireUserId()
        val (startTs, endTs) = range.toTimestampBounds()
        val baseQuery = if (!branchNameFilter.isNullOrBlank()) {
            db.collection("site_visits").whereEqualTo("branchName", branchNameFilter)
        } else {
            db.collection("site_visits")
        }
        emitAll(
            baseQuery
                .whereGreaterThanOrEqualTo("checkedInAt", startTs)
                .whereLessThanOrEqualTo("checkedInAt", endTs)
                .orderBy("checkedInAt", Query.Direction.DESCENDING)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        SiteVisitLog::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.checkedInAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "site_visits/admin")
                    throw error
                }
        )
    }

    fun observeAllTeamTasks(branchIdFilter: String? = null): Flow<List<FieldTask>> = flow {
        requireUserId()
        val ref = if (!branchIdFilter.isNullOrBlank()) {
            db.collection("tasks").whereEqualTo("branchId", branchIdFilter)
        } else {
            db.collection("tasks")
        }
        emitAll(
            ref.snapshots()
                .map { snap ->
                    snap.toObjects(
                        FieldTask::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedBy { it.dueAt ?: Timestamp(Long.MAX_VALUE / 1000, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "tasks/admin")
                    throw error
                }
        )
    }

    fun observePasswordResetRequests(): Flow<List<PasswordResetRequest>> = flow {
        requireUserId()
        emitAll(
            db.collection("password_reset_requests")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        PasswordResetRequest::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "password_reset_requests")
                    emit(emptyList())
                }
        )
    }

    fun observeAuditLogs(limitCount: Long = 100L): Flow<List<AdminAuditLogEntry>> = flow {
        requireUserId()
        emitAll(
            db.collection("admin_audit_logs")
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(limitCount)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AdminAuditLogEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "admin_audit_logs")
                    emit(emptyList())
                }
        )
    }

    fun observeEnterpriseAuditLogs(limitCount: Long = 100L): Flow<List<AuditLogEntry>> = flow {
        requireUserId()
        emitAll(
            db.collection(FlmsAuditLogger.COLLECTION_AUDIT_LOG)
                .orderBy("timestamp", Query.Direction.DESCENDING)
                .limit(limitCount)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AuditLogEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, FlmsAuditLogger.COLLECTION_AUDIT_LOG)
                    emit(emptyList())
                }
        )
    }

    fun observeAuthEvents(limitCount: Long = 100L): Flow<List<AuthEventEntry>> = flow {
        requireUserId()
        emitAll(
            db.collection("auth_events")
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(limitCount)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AuthEventEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "auth_events")
                    emit(emptyList())
                }
        )
    }

    fun observeLeadDocumentsAdmin(leadId: String): Flow<List<LeadDocumentMeta>> = flow {
        if (leadId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        requireUserId()
        val path = "leads/$leadId/documents"
        emitAll(
            db.collection("leads").document(leadId).collection("documents")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        LeadDocumentMeta::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, path)
                    throw error
                }
        )
    }

    fun observeLeadHistoryAdmin(leadId: String): Flow<List<LeadHistoryEntry>> = flow {
        if (leadId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        requireUserId()
        val path = "leads/$leadId/history"
        emitAll(
            db.collection("leads").document(leadId).collection("history")
                .orderBy("createdAt", Query.Direction.ASCENDING)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        LeadHistoryEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedBy { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, path)
                    throw error
                }
        )
    }

    suspend fun reviewLeadDocument(
        lead: Lead,
        doc: LeadDocumentMeta,
        reviewerName: String,
        status: DocVerificationStatus,
        reason: String
    ): Result<Unit> {
        val path = "leads/${lead.id}/documents/${doc.id}"
        return try {
            val uid = requireUserId()
            val cleanReason = reason.trim().take(300)
            db.collection("leads").document(lead.id)
                .collection("documents").document(doc.id)
                .update(
                    mapOf(
                        "verificationStatus" to status.code,
                        "rejectionReason" to cleanReason,
                        "reviewedBy" to reviewerName.ifBlank { "Branch Manager" }.take(100),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()

            val docLabel = DocType.fromCode(doc.docType).label
            val historyRemark = buildString {
                append("$docLabel marked ${status.label}")
                if (cleanReason.isNotBlank()) append(" — $cleanReason")
            }.take(400)

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to lead.ownerId,
                    "type" to "KYC_REVIEW",
                    "status" to lead.standardizedStatus.code,
                    "remark" to historyRemark,
                    "actorName" to reviewerName.ifBlank { "Branch Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            if (status == DocVerificationStatus.REJECTED) {
                db.collection("alerts").document().set(
                    mapOf(
                        "recipientId" to lead.ownerId,
                        "leadId" to lead.id,
                        "leadNumber" to lead.leadNumber,
                        "title" to "KYC rejected: $docLabel (${lead.customerName})".take(140),
                        "message" to (cleanReason.ifBlank { "Please inspect and re-upload a clear $docLabel." }).take(400),
                        "alertType" to "KYC_REJECTED",
                        "read" to false,
                        "actorName" to reviewerName.ifBlank { "Branch Manager" }.take(100),
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "KYC ${docLabel} for ${lead.leadNumber} marked ${status.label}${if (cleanReason.isNotBlank()) " — $cleanReason" else ""}",
                actorName = reviewerName.ifBlank { "Branch Manager" },
                portal = "ANDROID",
                category = "KYC",
                action = "KYC_${status.code}",
                targetType = "LEAD_DOCUMENT",
                targetId = "${lead.id}/${doc.id}"
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun adminUpdateAndReassignLead(
        lead: Lead,
        actorName: String,
        newStatus: LeadStatus,
        newOwner: EmployeeProfile?,
        sanctionedAmount: Long?,
        markDisbursed: Boolean = false,
        remark: String
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            val targetOwnerId = newOwner?.userId?.takeIf { it.isNotBlank() } ?: lead.ownerId
            val targetOwnerName = newOwner?.name?.takeIf { it.isNotBlank() } ?: lead.ownerName
            val reassigned = targetOwnerId != lead.ownerId
            val cleanRemark = remark.trim().ifBlank {
                if (reassigned) "Reassigned to $targetOwnerName · Status: ${newStatus.label}"
                else "Manager updated status to ${newStatus.label}"
            }.take(400)

            val retentionDays = runCatching {
                db.collection("system_settings").document("media_retention").get().await()
                    .getLong("retentionDays")?.toInt()
            }.getOrNull() ?: MediaRetentionPolicyHelper.DEFAULT_RETENTION_DAYS

            val transition = MediaRetentionPolicyHelper.computeLeadStatusRetentionUpdates(
                previousLead = lead,
                nextStatus = newStatus,
                reason = cleanRemark,
                actorUid = uid,
                actorName = actorName,
                retentionDays = retentionDays
            )

            val updates = mutableMapOf<String, Any?>(
                "status" to newStatus.code,
                "lastRemark" to cleanRemark,
                "ownerId" to targetOwnerId,
                "ownerName" to targetOwnerName.take(100),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            updates.putAll(transition.fields)
            if (newOwner != null && newOwner.branchId.isNotBlank()) {
                updates["branchId"] = newOwner.branchId
                updates["branchName"] = newOwner.branchName
            }
            if (sanctionedAmount != null && sanctionedAmount >= 0L) {
                updates["sanctionedAmount"] = sanctionedAmount.coerceIn(0L, 500_000_000L)
            }
            if (markDisbursed && newStatus == LeadStatus.APPROVED && lead.disbursedAt == null) {
                updates["disbursedAt"] = FieldValue.serverTimestamp()
                if ((lead.disbursedAmount ?: 0L) == 0L) {
                    updates["disbursedAmount"] = sanctionedAmount ?: lead.loanAmount
                }
            }

            db.collection("leads").document(lead.id).update(updates).await()

            val opSuffix = if (transition.transitionType == "REJECTED" && !transition.operationId.isNullOrBlank()) {
                " [Retention op: ${transition.operationId}]"
            } else {
                ""
            }
            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to targetOwnerId,
                    "type" to (if (reassigned) "REASSIGNED" else "STATUS_CHANGE"),
                    "status" to newStatus.code,
                    "remark" to (cleanRemark + opSuffix).take(400),
                    "actorName" to actorName.ifBlank { "Branch Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            if (transition.transitionType == "REOPENED_FROM_REJECTED") {
                runCatching {
                    db.collection("leads").document(lead.id).collection("history").document().set(
                        mapOf(
                            "ownerId" to targetOwnerId,
                            "type" to "MEDIA_RETENTION_CANCELLED",
                            "status" to newStatus.code,
                            "remark" to "Pending media deletion cancelled (${transition.cancelledOperationId ?: "no prior opId"}) due to lead reopening.".take(400),
                            "actorName" to actorName.ifBlank { "Branch Manager" }.take(100),
                            "actorId" to uid,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }

            db.collection("alerts").document().set(
                mapOf(
                    "recipientId" to targetOwnerId,
                    "leadId" to lead.id,
                    "leadNumber" to lead.leadNumber,
                    "title" to (if (reassigned) "Lead assigned: ${lead.customerName}" else "${lead.leadNumber} → ${newStatus.label}").take(140),
                    "message" to cleanRemark,
                    "alertType" to (if (reassigned) "LEAD_ASSIGNED" else "STATUS_UPDATE"),
                    "read" to false,
                    "actorName" to actorName.ifBlank { "Branch Manager" }.take(100),
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "${if (reassigned) "Reassigned ${lead.leadNumber} to $targetOwnerName · " else "Updated ${lead.leadNumber} to ${newStatus.label} · "}$cleanRemark",
                actorName = actorName.ifBlank { "Branch Manager" },
                portal = "ANDROID",
                category = "LEAD",
                action = when {
                    transition.transitionType == "REOPENED_FROM_REJECTED" -> "LEAD_REOPENED_RETENTION_CANCELLED"
                    reassigned -> "LEAD_REASSIGNED"
                    else -> "LEAD_STATUS_UPDATED"
                },
                targetType = "LEAD",
                targetId = lead.id
            )

            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun createOrAssignTeamTask(
        assignee: EmployeeProfile,
        assignerName: String,
        title: String,
        description: String,
        taskType: TaskType,
        priority: TaskPriority,
        dueTimestamp: Timestamp,
        dueLabel: String,
        lead: Lead? = null
    ): Result<String> {
        return try {
            val uid = requireUserId()
            val cleanTitle = title.trim().take(160)
            require(cleanTitle.length >= 2) { "Task title must be at least 2 characters" }
            val taskRef = db.collection("tasks").document()
            val payload = mutableMapOf<String, Any>(
                "ownerId" to assignee.userId,
                "ownerName" to assignee.name.ifBlank { "Field Officer" }.take(100),
                "branchId" to assignee.branchId,
                "branchName" to assignee.branchName,
                "assignedByUid" to uid,
                "assignedByName" to assignerName.ifBlank { "Manager" }.take(100),
                "title" to cleanTitle,
                "description" to description.trim().take(400),
                "taskType" to taskType.code,
                "priority" to priority.code,
                "status" to TaskProgressStatus.OPEN.code,
                "dueAt" to dueTimestamp,
                "dueLabel" to dueLabel.take(80),
                "completed" to false,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (lead != null) {
                payload["leadId"] = lead.id
                payload["leadNumber"] = lead.leadNumber
                payload["customerName"] = lead.customerName
            }
            taskRef.set(payload).await()
            runCatching {
                taskRef.collection("history").document().set(
                    mapOf(
                        "actorId" to uid,
                        "actorName" to assignerName.ifBlank { "Manager" }.take(100),
                        "action" to "ASSIGNED",
                        "note" to "Assigned to ${assignee.name} (${priority.label})".take(240),
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            if (assignee.userId != uid) {
                runCatching {
                    db.collection("alerts").document().set(
                        mapOf(
                            "recipientId" to assignee.userId,
                            "leadId" to (lead?.id ?: ""),
                            "leadNumber" to (lead?.leadNumber ?: ""),
                            "title" to "New Task: $cleanTitle".take(140),
                            "message" to "Due $dueLabel · Priority ${priority.label}".take(400),
                            "alertType" to "TASK_ASSIGNED",
                            "read" to false,
                            "actorName" to assignerName.ifBlank { "Manager" }.take(100),
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Assigned task \"$cleanTitle\" to ${assignee.name} (${priority.label})",
                actorName = assignerName.ifBlank { "Manager" },
                portal = "ANDROID",
                category = "TASK",
                action = "TASK_CREATED",
                targetType = "TASK",
                targetId = taskRef.id
            )
            Result.success(taskRef.id)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, "tasks")
            Result.failure(e)
        }
    }

    suspend fun updateTeamTask(
        task: FieldTask,
        actorName: String,
        newStatus: TaskProgressStatus,
        newPriority: TaskPriority,
        newAssignee: EmployeeProfile?
    ): Result<Unit> {
        val path = "tasks/${task.id}"
        return try {
            val uid = requireUserId()
            val targetUid = newAssignee?.userId?.takeIf { it.isNotBlank() } ?: task.ownerId
            val targetName = newAssignee?.name?.takeIf { it.isNotBlank() } ?: task.ownerName
            val completed = newStatus == TaskProgressStatus.COMPLETED
            val updates = mutableMapOf<String, Any>(
                "ownerId" to targetUid,
                "ownerName" to targetName,
                "status" to newStatus.code,
                "priority" to newPriority.code,
                "completed" to completed,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (newAssignee != null && newAssignee.branchId.isNotBlank()) {
                updates["branchId"] = newAssignee.branchId
                updates["branchName"] = newAssignee.branchName
            }
            if (completed) {
                updates["completedAt"] = FieldValue.serverTimestamp()
            } else {
                updates["completedAt"] = FieldValue.delete()
            }
            db.collection("tasks").document(task.id).update(updates).await()
            runCatching {
                db.collection("tasks").document(task.id).collection("history").document().set(
                    mapOf(
                        "actorId" to uid,
                        "actorName" to actorName.ifBlank { "Manager" }.take(100),
                        "action" to "UPDATED",
                        "note" to "Status ${newStatus.label} · Priority ${newPriority.label} · Assignee $targetName".take(240),
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Updated task \"${task.title}\" (${newStatus.label} · ${newPriority.label} · $targetName)",
                actorName = actorName.ifBlank { "Manager" },
                portal = "ANDROID",
                category = "TASK",
                action = "TASK_UPDATED",
                targetType = "TASK",
                targetId = task.id
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun resolvePasswordResetRequest(
        req: PasswordResetRequest,
        actorName: String,
        newStatus: String,
        resolutionNote: String
    ): Result<Unit> {
        val path = "password_reset_requests/${req.id}"
        return try {
            val uid = requireUserId()
            val safeStatus = newStatus.uppercase(Locale.US).takeIf { it in setOf("RESOLVED", "REJECTED") } ?: "RESOLVED"
            db.collection("password_reset_requests").document(req.id).update(
                mapOf(
                    "status" to safeStatus,
                    "resolvedByUid" to uid,
                    "resolvedByName" to actorName.ifBlank { "Administrator" }.take(100),
                    "resolutionNote" to resolutionNote.trim().take(240),
                    "resolvedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            writeAuditLog(actorName, "PASSWORD_RESET_REQUEST", req.id, safeStatus, resolutionNote.ifBlank { "Marked $safeStatus for ${req.loginId}" })
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun toggleEmployeeStatus(
        user: EmployeeProfile,
        newStatus: String,
        actorName: String,
        reason: String
    ): Result<Unit> {
        val path = "users/${user.userId}"
        return try {
            requireUserId()
            val cleanStatus = newStatus.uppercase(Locale.US).takeIf { it in setOf("ACTIVE", "INACTIVE", "ARCHIVED") } ?: "INACTIVE"
            db.collection("users").document(user.userId).update(
                mapOf(
                    "status" to cleanStatus,
                    "archived" to (cleanStatus == "ARCHIVED"),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            writeAuditLog(actorName, "EMPLOYEE", user.userId, "STATUS_$cleanStatus", reason.ifBlank { "Status changed to $cleanStatus for ${user.name}" })
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun grantOrRevokeAdminPrivilege(
        user: EmployeeProfile,
        makeAdmin: Boolean,
        actorName: String,
        reason: String
    ): Result<Unit> {
        val uid = requireUserId()
        if (user.userId == uid && !makeAdmin) {
            return Result.failure(IllegalStateException("You cannot revoke your own Admin privileges."))
        }
        return try {
            val adminRef = db.collection("admins").document(user.userId)
            val snap = runCatching { adminRef.get().await() }.getOrNull()
            if (snap != null && snap.exists() && snap.getBoolean("isOwner") == true && !makeAdmin) {
                return Result.failure(IllegalStateException("Primary Owner Admin account is locked and cannot be revoked."))
            }
            if (makeAdmin) {
                adminRef.set(
                    mapOf(
                        "uid" to user.userId,
                        "role" to "ADMIN",
                        "isOwner" to false,
                        "createdBy" to uid,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp()
                    ),
                    SetOptions.merge()
                ).await()
                db.collection("users").document(user.userId).update(
                    mapOf("role" to "ADMIN", "designation" to "System Admin", "updatedAt" to FieldValue.serverTimestamp())
                ).await()
                writeAuditLog(actorName, "ADMIN_ACCESS", user.userId, "ADMIN_PRIVILEGE_GRANTED", reason.ifBlank { "Granted Admin access to ${user.name}" })
            } else {
                if (snap != null && snap.exists()) {
                    adminRef.delete().await()
                }
                db.collection("users").document(user.userId).update(
                    mapOf("role" to "BM", "designation" to "Branch Manager", "updatedAt" to FieldValue.serverTimestamp())
                ).await()
                writeAuditLog(actorName, "ADMIN_ACCESS", user.userId, "ADMIN_PRIVILEGE_REVOKED", reason.ifBlank { "Revoked Admin access for ${user.name}" })
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "admins/${user.userId}")
            Result.failure(e)
        }
    }

    suspend fun upsertGeoCountry(countryId: String?, name: String, code: String, active: Boolean = true): Result<Unit> {
        val cleanName = name.trim().take(100)
        val cleanCode = code.trim().uppercase(Locale.US).take(16)
        MasterDataValidator.validateGeoCountry(cleanName, cleanCode)?.let {
            return Result.failure(IllegalArgumentException(it))
        }
        val docId = countryId?.takeIf { it.isNotBlank() } ?: "country_${cleanCode.lowercase(Locale.US)}"
        return try {
            requireUserId()
            val ref = db.collection("geo_countries").document(docId)
            val existingSnap = ref.get().await()
            if (countryId.isNullOrBlank()) {
                val dup = db.collection("geo_countries")
                    .whereEqualTo("code", cleanCode)
                    .limit(5)
                    .get()
                    .await()
                    .documents
                    .any { it.getBoolean("archived") != true && it.id != docId }
                if (existingSnap.exists() && existingSnap.getBoolean("archived") != true || dup) {
                    return Result.failure(IllegalArgumentException("Country code '$cleanCode' already exists."))
                }
            }
            val fields = mapOf(
                "name" to cleanName,
                "code" to cleanCode,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (existingSnap.exists()) ref.update(fields).await()
            else ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            runCatching {
                writeAuditLog("Admin", "GEO_COUNTRY", docId, "UPSERT", "Saved country $cleanName ($cleanCode)")
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "geo_countries/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertGeoState(stateId: String?, countryId: String, name: String, code: String, active: Boolean = true): Result<Unit> {
        val cleanCountryId = countryId.trim().ifBlank { "country_in" }.take(80)
        val cleanName = name.trim().take(100)
        val cleanCode = code.trim().uppercase(Locale.US).take(20)
        MasterDataValidator.validateGeoState(cleanCountryId, cleanName, cleanCode)?.let {
            return Result.failure(IllegalArgumentException(it))
        }
        val slug = MasterDataValidator.normalizeSlug(cleanName).ifBlank { "state" }.take(28)
        val docId = stateId?.takeIf { it.isNotBlank() } ?: "state_$slug"
        return try {
            requireUserId()
            val countrySnap = db.collection("geo_countries").document(cleanCountryId).get().await()
            if (!countrySnap.exists() || countrySnap.getBoolean("archived") == true || countrySnap.getBoolean("active") == false) {
                return Result.failure(IllegalArgumentException("Selected parent Country is inactive or does not exist."))
            }
            val ref = db.collection("geo_states").document(docId)
            val existingSnap = ref.get().await()
            if (stateId.isNullOrBlank() && existingSnap.exists() && existingSnap.getBoolean("archived") != true) {
                return Result.failure(IllegalArgumentException("State '$cleanName' already exists."))
            }
            val fields = mapOf(
                "countryId" to cleanCountryId,
                "name" to cleanName,
                "code" to cleanCode,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (existingSnap.exists()) ref.update(fields).await()
            else ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            runCatching {
                writeAuditLog("Admin", "GEO_STATE", docId, "UPSERT", "Saved state $cleanName ($cleanCode)")
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "geo_states/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertGeoDistrict(districtId: String?, stateId: String, stateName: String, name: String, active: Boolean = true): Result<Unit> {
        val cleanStateId = stateId.trim().take(80)
        val cleanName = name.trim().take(100)
        MasterDataValidator.validateGeoDistrict(cleanStateId, cleanName)?.let {
            return Result.failure(IllegalArgumentException(it))
        }
        val slug = MasterDataValidator.normalizeSlug(cleanName).ifBlank { "dist" }.take(24)
        val docId = districtId?.takeIf { it.isNotBlank() } ?: "dist_${cleanStateId}_$slug"
        return try {
            requireUserId()
            val stateSnap = db.collection("geo_states").document(cleanStateId).get().await()
            if (!stateSnap.exists() || stateSnap.getBoolean("archived") == true || stateSnap.getBoolean("active") == false) {
                return Result.failure(IllegalArgumentException("Selected parent State is inactive or does not exist."))
            }
            val resolvedStateName = stateSnap.getString("name")?.takeIf { it.isNotBlank() } ?: stateName.trim()
            val ref = db.collection("geo_districts").document(docId)
            val existingSnap = ref.get().await()
            if (districtId.isNullOrBlank() && existingSnap.exists() && existingSnap.getBoolean("archived") != true) {
                return Result.failure(IllegalArgumentException("District '$cleanName' already exists under $resolvedStateName."))
            }
            val fields = mapOf(
                "stateId" to cleanStateId,
                "stateName" to resolvedStateName.take(100),
                "name" to cleanName,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (existingSnap.exists()) ref.update(fields).await()
            else ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            runCatching {
                writeAuditLog("Admin", "GEO_DISTRICT", docId, "UPSERT", "Saved district $cleanName in $resolvedStateName")
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "geo_districts/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertMasterOption(
        optionId: String?,
        optionType: String,
        code: String,
        label: String,
        sortOrder: Long = 0L,
        active: Boolean = true
    ): Result<Unit> {
        val docId = optionId?.takeIf { it.isNotBlank() }
            ?: "opt_${optionType.lowercase(Locale.US)}_${UUID.randomUUID().toString().replace("-", "").take(6)}"
        return try {
            requireUserId()
            val ref = db.collection("master_options").document(docId)
            val fields = mapOf(
                "optionType" to optionType.trim().uppercase(Locale.US).take(40),
                "code" to code.trim().uppercase(Locale.US).take(60),
                "label" to label.trim().take(140),
                "sortOrder" to sortOrder,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (ref.get().await().exists()) ref.update(fields).await()
            else ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "master_options/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertUiFieldConfig(
        targetType: String,
        targetId: String,
        fieldsMap: Map<String, UiFieldRule>
    ): Result<Unit> {
        val normType = targetType.trim().uppercase(Locale.US)
        val normId = if (normType == "ROLE") targetId.trim().uppercase(Locale.US) else targetId.trim()
        val docId = "${normType}_${normId}"
        return try {
            val uid = requireUserId()
            db.collection("ui_field_configs").document(docId).set(
                mapOf(
                    "targetType" to normType,
                    "targetId" to normId,
                    "fields" to fieldsMap.mapValues { (_, rule) ->
                        mapOf("visible" to rule.visible, "required" to rule.required, "editable" to rule.editable)
                    },
                    "updatedAt" to FieldValue.serverTimestamp()
                ),
                SetOptions.merge()
            ).await()
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Updated UI field configuration $docId (${fieldsMap.size} field rule(s))",
                portal = "ANDROID",
                category = "PERMISSION",
                action = "UI_FIELD_CONFIG_UPDATED",
                targetType = "UI_FIELD_CONFIG",
                targetId = docId
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "ui_field_configs/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertFormSchema(
        fields: List<DynamicFieldDefinition>,
        schemaVersion: Int,
        actorName: String
    ): Result<Unit> {
        return try {
            val uid = requireUserId()
            val serializedFields = fields.mapIndexed { index, f ->
                mapOf(
                    "key" to f.key.trim(),
                    "label" to f.label.trim(),
                    "fieldType" to f.fieldType.trim().uppercase(Locale.US),
                    "section" to f.section.trim().uppercase(Locale.US),
                    "order" to (if (f.order > 0) f.order else (index + 1) * 10),
                    "visible" to f.visible,
                    "required" to f.required,
                    "editable" to f.editable,
                    "placeholder" to f.placeholder,
                    "helpText" to f.helpText,
                    "defaultValue" to f.defaultValue,
                    "minLength" to f.minLength,
                    "maxLength" to f.maxLength,
                    "minNumber" to f.minNumber,
                    "maxNumber" to f.maxNumber,
                    "regexPattern" to f.regexPattern,
                    "options" to f.options,
                    "dependsOnField" to f.dependsOnField,
                    "equalsValue" to f.equalsValue,
                    "androidVisible" to f.androidVisible,
                    "webVisible" to f.webVisible,
                    "applicableRoles" to f.applicableRoles,
                    "active" to f.active
                )
            }
            db.collection("ui_field_configs").document("FORM_SCHEMA").set(
                mapOf(
                    "targetType" to "SCHEMA",
                    "targetId" to "FORM_SCHEMA",
                    "schemaVersion" to schemaVersion,
                    "fields" to serializedFields,
                    "updatedBy" to uid,
                    "updatedAt" to FieldValue.serverTimestamp()
                ),
                SetOptions.merge()
            ).await()
            writeAuditLog(
                actorName = actorName,
                targetType = "FORM_SCHEMA",
                targetId = "FORM_SCHEMA",
                action = "FORM_SCHEMA_UPDATED",
                reason = "Updated dynamic form schema v$schemaVersion (${fields.size} fields)"
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "ui_field_configs/FORM_SCHEMA")
            Result.failure(e)
        }
    }

    suspend fun setFeatureKillSwitch(permKey: String, featureEnabled: Boolean, actorName: String): Result<Unit> {
        return try {
            requireUserId()
            db.collection("permission_catalog").document(permKey).set(
                mapOf(
                    "permKey" to permKey,
                    "featureEnabled" to featureEnabled,
                    "updatedAt" to FieldValue.serverTimestamp()
                ),
                SetOptions.merge()
            ).await()
            writeAuditLog(
                actorName,
                "PERMISSION_KILL_SWITCH",
                permKey,
                if (featureEnabled) "ENABLED" else "DISABLED",
                "Global feature toggle set to $featureEnabled for $permKey"
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "permission_catalog/$permKey")
            Result.failure(e)
        }
    }

    suspend fun setRolePermission(
        roleCode: String,
        permKey: String,
        allow: Boolean,
        actorName: String
    ): Result<Unit> {
        val cleanRole = roleCode.trim().uppercase(Locale.US)
        return try {
            requireUserId()
            db.collection("role_permissions").document(cleanRole).set(
                mapOf(
                    "roleCode" to cleanRole,
                    "permissions" to mapOf(
                        permKey to mapOf(
                            "effect" to (if (allow) "ALLOW" else "DENY"),
                            "scope" to (if (cleanRole in setOf("COO", "CEO", "ADMIN")) "ALL" else "OWN"),
                            "actions" to mapOf("view" to allow, "create" to allow, "edit" to allow, "approve" to allow, "export" to allow),
                            "reason" to "Updated via Android Admin Control"
                        )
                    ),
                    "updatedAt" to FieldValue.serverTimestamp()
                ),
                SetOptions.merge()
            ).await()
            writeAuditLog(actorName, "ROLE_PERMISSION", cleanRole, if (allow) "ALLOW" else "DENY", "$permKey set to ${if (allow) "ALLOW" else "DENY"}")
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "role_permissions/$cleanRole")
            Result.failure(e)
        }
    }

    suspend fun runSafeLegacyLeadStatusMigration(
        leads: List<Lead>,
        actorName: String
    ): Result<Int> {
        val preview: LeadMigrationPreview = buildLeadMigrationPreview(leads)
        if (preview.legacyCount == 0) return Result.success(0)
        return try {
            val uid = requireUserId()
            var count = 0
            preview.candidates.chunked(200).forEach { chunk ->
                val batch = db.batch()
                chunk.forEach { cand ->
                    val ref = db.collection("leads").document(cand.leadId)
                    batch.update(
                        ref,
                        mapOf(
                            "status" to cand.targetStatus.code,
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    )
                    count++
                }
                batch.commit().await()
            }
            db.collection("admin_audit_logs").document().set(
                mapOf(
                    "actorUid" to uid,
                    "actorName" to actorName.ifBlank { "Administrator" }.take(100),
                    "targetType" to "LEAD_MIGRATION",
                    "targetId" to "leads_batch",
                    "action" to "NORMALIZED_STATUSES",
                    "reason" to "Migrated $count legacy lead statuses to 4 canonical statuses (OPEN, PENDING, APPROVED, REJECTED)".take(400),
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Migrated $count legacy lead status(es) to canonical 4-status model",
                actorName = actorName.ifBlank { "Administrator" },
                portal = "ANDROID",
                category = "LEAD",
                action = "NORMALIZED_STATUSES",
                targetType = "LEAD_MIGRATION",
                targetId = "leads_batch"
            )
            Result.success(count)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "leads/migration")
            Result.failure(e)
        }
    }

    suspend fun writeAuditLog(
        actorName: String,
        targetType: String,
        targetId: String,
        action: String,
        reason: String
    ) {
        val uid = auth.currentUser?.uid ?: return
        runCatching {
            db.collection("admin_audit_logs").document().set(
                mapOf(
                    "actorUid" to uid,
                    "actorName" to actorName.ifBlank { "Administrator" }.take(100),
                    "targetType" to targetType.take(60),
                    "targetId" to targetId.take(128),
                    "action" to action.take(80),
                    "reason" to reason.trim().ifBlank { action }.take(400),
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
        }
        FlmsAuditLogger.recordAuditLog(
            db = db,
            userId = uid,
            actionDescription = "[$targetType:$targetId] $action — ${reason.trim().ifBlank { action }}",
            actorName = actorName.ifBlank { "Administrator" },
            portal = "ANDROID",
            category = targetType,
            action = action,
            targetType = targetType,
            targetId = targetId
        )
    }

    suspend fun upsertBranch(
        branchId: String?,
        name: String,
        code: String,
        city: String,
        state: String,
        active: Boolean = true
    ): Result<Unit> {
        val cleanName = name.trim().take(120)
        val cleanCode = code.trim().uppercase(Locale.US).take(24)
        val cleanCity = city.trim().take(80)
        val cleanState = state.trim().take(80)
        MasterDataValidator.validateBranch(cleanName, cleanCode, cleanCity, cleanState)?.let {
            return Result.failure(IllegalArgumentException(it))
        }
        val slug = MasterDataValidator.normalizeSlug(cleanCode).ifBlank { "branch" }.take(24)
        val docId = branchId?.takeIf { it.isNotBlank() }
            ?: "br_${slug}_${UUID.randomUUID().toString().take(4)}"
        return try {
            requireUserId()
            val ref = db.collection("branches").document(docId)
            val exists = ref.get().await().exists()
            val fields = mapOf(
                "name" to cleanName,
                "code" to cleanCode,
                "city" to cleanCity,
                "state" to cleanState,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (exists) {
                ref.update(fields).await()
            } else {
                ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "branches/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertArea(
        branchId: String,
        areaId: String?,
        name: String,
        pinCode: String,
        active: Boolean = true
    ): Result<Unit> {
        val cleanName = name.trim().take(100)
        val cleanPin = pinCode.filter { it.isDigit() }.take(12)
        if (branchId.isBlank()) return Result.failure(IllegalArgumentException("Select an active branch."))
        if (cleanName.length < 2) return Result.failure(IllegalArgumentException("Area name must be at least 2 characters."))
        if (cleanPin.length < 4) return Result.failure(IllegalArgumentException("PIN code must be at least 4 digits."))
        val docId = areaId?.takeIf { it.isNotBlank() }
            ?: "${branchId}_area_${UUID.randomUUID().toString().replace("-", "").take(8)}"
        return try {
            requireUserId()
            val ref = db.collection("branches").document(branchId).collection("areas").document(docId)
            val exists = ref.get().await().exists()
            if (exists) {
                ref.update(
                    mapOf(
                        "name" to cleanName,
                        "pinCode" to cleanPin,
                        "active" to active,
                        "archived" to false,
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            } else {
                ref.set(
                    mapOf(
                        "branchId" to branchId,
                        "name" to cleanName,
                        "pinCode" to cleanPin,
                        "active" to active,
                        "archived" to false,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "branches/$branchId/areas/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertLoanCatalogItem(
        itemId: String?,
        productType: String,
        productCategory: String,
        product: String,
        productCode: String,
        purpose: String,
        subPurpose: String,
        active: Boolean = true,
        scheme: String = "",
        minLoanAmount: Long = 10_000L,
        maxLoanAmount: Long = 500_000_000L,
        minInterestRate: Double = 6.0,
        maxInterestRate: Double = 36.0,
        minTenureMonths: Int = 6,
        maxTenureMonths: Int = 360,
        displayOrder: Int = 0,
        applicableRoles: List<String> = emptyList(),
        applicableBranches: List<String> = emptyList()
    ): Result<Unit> {
        val docId = itemId?.takeIf { it.isNotBlank() }
            ?: "cat_${productCode.lowercase(Locale.US).take(6)}_${UUID.randomUUID().toString().replace("-", "").take(6)}"
        return try {
            requireUserId()
            val ref = db.collection("loan_catalog").document(docId)
            val exists = ref.get().await().exists()
            val safeMinAmt = minLoanAmount.coerceIn(10_000L, 500_000_000L)
            val safeMaxAmt = maxLoanAmount.coerceIn(safeMinAmt, 500_000_000L)
            val fields = mapOf(
                "productType" to productType.trim().take(80),
                "productCategory" to productCategory.trim().take(80),
                "product" to product.trim().take(100),
                "scheme" to scheme.trim().take(120),
                "productCode" to productCode.trim().uppercase(Locale.US).take(16),
                "purpose" to purpose.trim().take(100),
                "subPurpose" to subPurpose.trim().take(100),
                "minLoanAmount" to safeMinAmt,
                "maxLoanAmount" to safeMaxAmt,
                "minInterestRate" to minInterestRate.coerceIn(0.0, 60.0),
                "maxInterestRate" to maxInterestRate.coerceIn(minInterestRate.coerceIn(0.0, 60.0), 60.0),
                "minTenureMonths" to minTenureMonths.coerceIn(1, 480),
                "maxTenureMonths" to maxTenureMonths.coerceIn(minTenureMonths.coerceIn(1, 480), 480),
                "displayOrder" to displayOrder.coerceAtLeast(0),
                "applicableRoles" to applicableRoles,
                "applicableBranches" to applicableBranches,
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (exists) {
                ref.update(fields).await()
            } else {
                ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "loan_catalog/$docId")
            Result.failure(e)
        }
    }

    suspend fun upsertDsaPartner(
        dsaId: String?,
        dsaCode: String,
        name: String,
        mobile: String,
        branchId: String,
        branchName: String,
        commissionRatePercent: Double,
        active: Boolean = true
    ): Result<Unit> {
        val cleanCode = dsaCode.trim().uppercase(Locale.US).take(32)
        val cleanName = name.trim().take(120)
        val cleanMobile = mobile.filter { it.isDigit() }.take(15)
        val cleanBranchId = branchId.trim().take(80)
        MasterDataValidator.validateDsaPartner(cleanCode, cleanName, cleanMobile, cleanBranchId, commissionRatePercent)?.let {
            return Result.failure(IllegalArgumentException(it))
        }
        val slug = MasterDataValidator.normalizeSlug(cleanCode).ifBlank { UUID.randomUUID().toString().replace("-", "").take(8) }.take(28)
        val docId = dsaId?.takeIf { it.isNotBlank() } ?: "dsa_$slug"
        return try {
            requireUserId()
            val branchSnap = db.collection("branches").document(cleanBranchId).get().await()
            if (!branchSnap.exists() || branchSnap.getBoolean("archived") == true || branchSnap.getBoolean("active") == false) {
                return Result.failure(IllegalArgumentException("Selected branch is inactive or does not exist."))
            }
            val resolvedBranchName = branchSnap.getString("name")?.takeIf { it.isNotBlank() }
                ?: branchName.trim().ifBlank { cleanBranchId }

            val ref = db.collection("dsa_partners").document(docId)
            val existingSnap = ref.get().await()
            if (dsaId.isNullOrBlank()) {
                val dupCode = db.collection("dsa_partners")
                    .whereEqualTo("dsaCode", cleanCode)
                    .limit(5)
                    .get()
                    .await()
                    .documents
                    .any { it.getBoolean("archived") != true && it.id != docId }
                if ((existingSnap.exists() && existingSnap.getBoolean("archived") != true) || dupCode) {
                    return Result.failure(IllegalArgumentException("DSA code '$cleanCode' already exists."))
                }
            }

            val fields = mapOf(
                "dsaCode" to cleanCode,
                "name" to cleanName,
                "mobile" to cleanMobile,
                "branchId" to cleanBranchId,
                "branchName" to resolvedBranchName.take(120),
                "commissionRatePercent" to commissionRatePercent.coerceIn(0.0, 20.0),
                "active" to active,
                "archived" to false,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (existingSnap.exists()) {
                ref.update(fields).await()
            } else {
                ref.set(fields + ("createdAt" to FieldValue.serverTimestamp())).await()
            }
            runCatching {
                writeAuditLog("Admin", "DSA_PARTNER", docId, "UPSERT", "Saved DSA $cleanCode ($cleanName) for $resolvedBranchName")
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "dsa_partners/$docId")
            Result.failure(e)
        }
    }

    suspend fun updateUserRoleAndTarget(
        user: EmployeeProfile,
        newRole: String,
        newMonthlyTarget: Long,
        newVolumeTarget: Long
    ): Result<Unit> {
        val path = "users/${user.userId}"
        return try {
            val uid = requireUserId()
            val safeRole = newRole.uppercase().takeIf {
                it in listOf("RM", "LO", "BM", "CPA", "COO", "CEO", "ADMIN")
            } ?: "RM"
            val designation = when (safeRole) {
                "ADMIN" -> "System Admin"
                "CEO" -> "Chief Executive Officer"
                "COO" -> "Chief Operating Officer"
                "CPA" -> "Credit & Processing Analyst"
                "BM" -> "Branch Manager"
                "LO" -> "Loan Officer"
                else -> "Relationship Manager"
            }
            db.collection("users").document(user.userId).update(
                mapOf(
                    "role" to safeRole,
                    "designation" to designation,
                    "monthlyTarget" to newMonthlyTarget.coerceIn(0L, 5000L),
                    "monthlyVolumeTarget" to newVolumeTarget.coerceIn(0L, 5_000_000_000L),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Updated role/targets for ${user.name} (${user.role} -> $safeRole, target $newMonthlyTarget)",
                portal = "ANDROID",
                category = "EMPLOYEE",
                action = "EMPLOYEE_ROLE_TARGET_UPDATED",
                targetType = "EMPLOYEE",
                targetId = user.userId
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    private fun unwrapAndLog(error: Throwable, operationType: OperationType, path: String) {
        val firestoreError = generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()
        if (firestoreError == null && error is CancellationException) return
        val exceptionToLog = firestoreError ?: (error as? Exception)
        if (exceptionToLog != null) {
            handleFirestoreError(exceptionToLog, operationType, path)
        } else {
            Log.w("FlmsAdminRepo", "Stream error on $path", error)
        }
    }
}
