package com.example.data.repository

import android.content.Context
import android.util.Log
import com.example.R
import com.example.data.firebase.OperationType
import com.example.data.firebase.handleFirestoreError
import com.example.data.model.AttendanceRecord
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.data.model.SiteVisitLog
import com.google.firebase.Firebase
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Query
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

data class AttendanceDateRange(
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
        ): AttendanceDateRange {
            val safeDays = days.coerceAtLeast(1)
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                this.timeZone = timeZone
            }
            val endCal = Calendar.getInstance(timeZone).apply { timeInMillis = nowMillis }
            val startCal = Calendar.getInstance(timeZone).apply {
                timeInMillis = nowMillis
                add(Calendar.DAY_OF_YEAR, -(safeDays - 1))
            }
            return AttendanceDateRange(
                startDateKey = sdf.format(startCal.time),
                endDateKey = sdf.format(endCal.time),
                presetDays = safeDays
            )
        }

        fun fromPickerUtcMillis(startUtcMillis: Long, endUtcMillis: Long): AttendanceDateRange {
            val utc = TimeZone.getTimeZone("UTC")
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                this.timeZone = utc
            }
            val minMillis = minOf(startUtcMillis, endUtcMillis)
            val maxMillis = maxOf(startUtcMillis, endUtcMillis)
            return AttendanceDateRange(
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
    range: AttendanceDateRange,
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

    fun observeAllAttendance(
        range: AttendanceDateRange = AttendanceDateRange.lastDays(30),
        branchIdFilter: String? = null
    ): Flow<List<AttendanceRecord>> = flow {
        requireUserId()
        val baseQuery = if (!branchIdFilter.isNullOrBlank()) {
            db.collection("attendance").whereEqualTo("branchId", branchIdFilter)
        } else {
            db.collection("attendance")
        }
        emitAll(
            baseQuery
                .whereGreaterThanOrEqualTo("dateKey", range.startDateKey)
                .whereLessThanOrEqualTo("dateKey", range.endDateKey)
                .orderBy("dateKey", Query.Direction.DESCENDING)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AttendanceRecord::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.dateKey }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "attendance/admin")
                    throw error
                }
        )
    }

    fun observeAllSiteVisits(
        range: AttendanceDateRange = AttendanceDateRange.lastDays(30),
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
                    "status" to lead.status,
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

            val updates = mutableMapOf<String, Any>(
                "status" to newStatus.code,
                "lastRemark" to cleanRemark,
                "ownerId" to targetOwnerId,
                "ownerName" to targetOwnerName.take(100),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (newOwner != null && newOwner.branchId.isNotBlank()) {
                updates["branchId"] = newOwner.branchId
                updates["branchName"] = newOwner.branchName
            }
            if (sanctionedAmount != null && sanctionedAmount >= 0L) {
                updates["sanctionedAmount"] = sanctionedAmount.coerceIn(0L, 500_000_000L)
            }
            if (newStatus == LeadStatus.DISBURSED && lead.disbursedAt == null) {
                updates["disbursedAt"] = FieldValue.serverTimestamp()
                if ((lead.disbursedAmount ?: 0L) == 0L) {
                    updates["disbursedAmount"] = sanctionedAmount ?: lead.loanAmount
                }
            }

            db.collection("leads").document(lead.id).update(updates).await()

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to targetOwnerId,
                    "type" to (if (reassigned) "REASSIGNED" else "STATUS_CHANGE"),
                    "status" to newStatus.code,
                    "remark" to cleanRemark,
                    "actorName" to actorName.ifBlank { "Branch Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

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

            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun upsertBranch(
        branchId: String?,
        name: String,
        code: String,
        city: String,
        state: String,
        active: Boolean = true
    ): Result<Unit> {
        val docId = branchId?.takeIf { it.isNotBlank() }
            ?: "br_${code.lowercase().replace(Regex("[^a-z0-9]"), "_").take(24)}_${UUID.randomUUID().toString().take(4)}"
        return try {
            requireUserId()
            val ref = db.collection("branches").document(docId)
            val exists = ref.get().await().exists()
            if (exists) {
                ref.update(
                    mapOf(
                        "name" to name.trim().take(100),
                        "code" to code.trim().uppercase().take(32),
                        "city" to city.trim().take(80),
                        "state" to state.trim().take(80),
                        "active" to active
                    )
                ).await()
            } else {
                ref.set(
                    mapOf(
                        "name" to name.trim().take(100),
                        "code" to code.trim().uppercase().take(32),
                        "city" to city.trim().take(80),
                        "state" to state.trim().take(80),
                        "active" to active,
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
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
        val docId = areaId?.takeIf { it.isNotBlank() }
            ?: "${branchId}_area_${UUID.randomUUID().toString().replace("-", "").take(8)}"
        return try {
            requireUserId()
            val ref = db.collection("branches").document(branchId).collection("areas").document(docId)
            val exists = ref.get().await().exists()
            if (exists) {
                ref.update(
                    mapOf(
                        "name" to name.trim().take(100),
                        "pinCode" to pinCode.filter { it.isDigit() }.take(12),
                        "active" to active
                    )
                ).await()
            } else {
                ref.set(
                    mapOf(
                        "branchId" to branchId,
                        "name" to name.trim().take(100),
                        "pinCode" to pinCode.filter { it.isDigit() }.take(12),
                        "active" to active,
                        "createdAt" to FieldValue.serverTimestamp()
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
        active: Boolean = true
    ): Result<Unit> {
        val docId = itemId?.takeIf { it.isNotBlank() }
            ?: "cat_${productCode.lowercase().take(6)}_${UUID.randomUUID().toString().replace("-", "").take(6)}"
        return try {
            requireUserId()
            val ref = db.collection("loan_catalog").document(docId)
            val exists = ref.get().await().exists()
            val fields = mapOf(
                "productType" to productType.trim().take(80),
                "productCategory" to productCategory.trim().take(80),
                "product" to product.trim().take(100),
                "productCode" to productCode.trim().uppercase().take(16),
                "purpose" to purpose.trim().take(100),
                "subPurpose" to subPurpose.trim().take(100),
                "active" to active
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
        val docId = dsaId?.takeIf { it.isNotBlank() }
            ?: "dsa_${UUID.randomUUID().toString().replace("-", "").take(10)}"
        return try {
            requireUserId()
            val ref = db.collection("dsa_partners").document(docId)
            val exists = ref.get().await().exists()
            val fields = mapOf(
                "dsaCode" to dsaCode.trim().uppercase().take(32),
                "name" to name.trim().take(120),
                "mobile" to mobile.filter { it.isDigit() }.take(15),
                "branchId" to branchId.ifBlank { "br_mumbai_west" }.take(64),
                "branchName" to branchName.ifBlank { "Mumbai West" }.take(100),
                "commissionRatePercent" to commissionRatePercent.coerceIn(0.0, 20.0),
                "active" to active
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
            requireUserId()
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
