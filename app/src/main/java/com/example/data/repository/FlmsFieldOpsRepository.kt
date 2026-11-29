package com.example.data.repository

import android.content.Context
import android.location.Location
import android.util.Log
import com.example.R
import com.example.data.firebase.OperationType
import com.example.data.firebase.handleFirestoreError
import com.example.data.model.AttendanceRecord
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FlmsAlert
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskType
import com.google.firebase.Firebase
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import kotlin.math.roundToLong

class FlmsFieldOpsRepository(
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

    suspend fun reuploadLeadDocument(
        lead: Lead,
        actorName: String,
        existingDocId: String?,
        docDraft: PendingDocumentDraft
    ): Result<Unit> {
        val path = "leads/${lead.id}/documents"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }
            val safeSource = if (docDraft.docType.cameraOnly) "CAMERA_ONLY" else "DOCUMENT_PICKER"
            val docRef = if (!existingDocId.isNullOrBlank()) {
                db.collection("leads").document(lead.id).collection("documents").document(existingDocId)
            } else {
                db.collection("leads").document(lead.id).collection("documents").document()
            }

            if (!existingDocId.isNullOrBlank()) {
                val updates = mutableMapOf<String, Any>(
                    "fileName" to docDraft.fileName.take(180),
                    "mimeType" to docDraft.mimeType.take(80),
                    "sizeBytes" to docDraft.sizeBytes.coerceIn(1L, 5_242_880L),
                    "localPath" to docDraft.localPath.take(300),
                    "storagePath" to "leads/${lead.id}/documents/${docDraft.docType.code}",
                    "checksumSha256" to docDraft.checksumSha256.take(128),
                    "verificationStatus" to DocVerificationStatus.PENDING.code,
                    "rejectionReason" to "",
                    "captureSource" to safeSource,
                    "consentVerified" to true,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
                if (docDraft.previewBase64.isNotBlank()) {
                    updates["previewBase64"] = docDraft.previewBase64.take(200_000)
                }
                docRef.update(updates).await()
            } else {
                val payload = mapOf<String, Any?>(
                    "ownerId" to lead.ownerId.ifBlank { uid },
                    "docType" to docDraft.docType.code,
                    "fileName" to docDraft.fileName.take(180),
                    "mimeType" to docDraft.mimeType.take(80),
                    "sizeBytes" to docDraft.sizeBytes.coerceIn(1L, 5_242_880L),
                    "localPath" to docDraft.localPath.take(300),
                    "storagePath" to "leads/${lead.id}/documents/${docDraft.docType.code}",
                    "checksumSha256" to docDraft.checksumSha256.take(128),
                    "previewBase64" to docDraft.previewBase64.take(200_000).takeIf { it.isNotBlank() },
                    "verificationStatus" to DocVerificationStatus.PENDING.code,
                    "consentVerified" to true,
                    "captureSource" to safeSource,
                    "createdAt" to FieldValue.serverTimestamp(),
                    "updatedAt" to FieldValue.serverTimestamp()
                ).mapNotNull { (k, v) -> v?.let { k to it } }.toMap()
                docRef.set(payload).await()
            }

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to lead.ownerId.ifBlank { uid },
                    "type" to "KYC_REVIEW",
                    "status" to lead.status,
                    "remark" to "${if (existingDocId.isNullOrBlank()) "Uploaded" else "Re-uploaded"} ${docDraft.docType.label}",
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, path)
            Result.failure(e)
        }
    }

    suspend fun logCommunicationFollowUp(
        lead: Lead,
        actorName: String,
        channel: String,
        outcome: String,
        remark: String,
        scheduleFollowUp: Boolean,
        nextTaskType: TaskType,
        nextDueTs: Timestamp?,
        nextDueLabel: String
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }
            val fullRemark = "[$channel · $outcome] ${remark.trim()}".trim().take(400)

            val historyType = if (channel.equals("WhatsApp", ignoreCase = true)) "WHATSAPP_LOG" else "CALL_LOG"
            val canUpdateLead = !lead.status.equals(LeadStatus.REJECTED.code, ignoreCase = true)

            if (canUpdateLead) {
                val updates = mutableMapOf<String, Any>(
                    "lastRemark" to fullRemark,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
                if (scheduleFollowUp && nextDueTs != null) {
                    updates["nextFollowUpAt"] = nextDueTs
                    updates["nextFollowUpLabel"] = nextDueLabel.take(80)
                    updates["nextFollowUpType"] = nextTaskType.code
                }
                if (lead.status.equals(LeadStatus.NEW.code, ignoreCase = true) &&
                    !outcome.contains("Not reachable", ignoreCase = true)
                ) {
                    updates["status"] = LeadStatus.CONTACTED.code
                }
                db.collection("leads").document(lead.id).update(updates).await()
            }

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to lead.ownerId.ifBlank { uid },
                    "type" to historyType,
                    "status" to lead.status,
                    "remark" to fullRemark,
                    "followUpDateLabel" to (if (scheduleFollowUp) nextDueLabel.take(80) else ""),
                    "followUpType" to (if (scheduleFollowUp) nextTaskType.code else ""),
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            if (scheduleFollowUp && nextDueTs != null) {
                db.collection("tasks").document().set(
                    mapOf(
                        "ownerId" to lead.ownerId.ifBlank { uid },
                        "leadId" to lead.id,
                        "leadNumber" to lead.leadNumber,
                        "customerName" to lead.customerName,
                        "title" to "${nextTaskType.label} follow-up · ${lead.customerName}".take(160),
                        "taskType" to nextTaskType.code,
                        "dueAt" to nextDueTs,
                        "dueLabel" to nextDueLabel.take(80),
                        "completed" to false,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp()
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

    suspend fun recordDisbursementAndPayout(
        lead: Lead,
        actorName: String,
        sanctionedAmount: Long,
        disbursedAmount: Long,
        dsaCommissionPercent: Double,
        dsaPayoutStatus: DsaPayoutStatus,
        markDisbursed: Boolean,
        remark: String
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }

            val baseAmount = disbursedAmount.takeIf { it > 0L } ?: sanctionedAmount
            val safePercent = dsaCommissionPercent.coerceIn(0.0, 20.0)
            val commissionAmount = if (lead.dsaId.isNotBlank() || safePercent > 0.0) {
                ((baseAmount.toDouble() * safePercent) / 100.0).roundToLong().coerceIn(0L, 50_000_000L)
            } else {
                0L
            }

            val nextStatus = when {
                markDisbursed -> LeadStatus.DISBURSED.code
                sanctionedAmount > 0L && lead.status in listOf("NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING") ->
                    LeadStatus.APPROVED.code
                else -> lead.status
            }

            val fullRemark = remark.trim().ifBlank {
                if (markDisbursed) {
                    "Disbursed ₹$disbursedAmount (Sanctioned ₹$sanctionedAmount)"
                } else {
                    "Updated sanction ₹$sanctionedAmount / DSA payout ${dsaPayoutStatus.label}"
                }
            }.take(400)

            val updates = mutableMapOf<String, Any>(
                "sanctionedAmount" to sanctionedAmount.coerceIn(0L, 500_000_000L),
                "disbursedAmount" to disbursedAmount.coerceIn(0L, 500_000_000L),
                "dsaCommissionPercent" to safePercent,
                "dsaCommissionAmount" to commissionAmount,
                "dsaPayoutStatus" to dsaPayoutStatus.code,
                "status" to nextStatus,
                "lastRemark" to fullRemark,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (markDisbursed && lead.disbursedAt == null) {
                updates["disbursedAt"] = FieldValue.serverTimestamp()
            }

            db.collection("leads").document(lead.id).update(updates).await()

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to lead.ownerId.ifBlank { uid },
                    "type" to "DISBURSEMENT",
                    "status" to nextStatus,
                    "remark" to fullRemark,
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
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

    fun observeTodayAttendance(userId: String, dateKey: String): Flow<AttendanceRecord?> = flow {
        if (userId.isBlank() || dateKey.isBlank()) {
            emit(null)
            return@flow
        }
        val docId = "${userId}_${dateKey}"
        emitAll(
            db.collection("attendance").document(docId)
                .snapshots()
                .map { snap ->
                    snap.toObject(
                        AttendanceRecord::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, "attendance/$docId", userId)
                    throw error
                }
        )
    }

    fun observeAttendanceHistory(userId: String): Flow<List<AttendanceRecord>> = flow {
        if (userId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("attendance")
                .whereEqualTo("userId", userId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AttendanceRecord::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.dateKey }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "attendance", userId)
                    throw error
                }
        )
    }

    suspend fun checkInShift(
        profile: EmployeeProfile,
        dateKey: String,
        lat: Double,
        lng: Double,
        accuracy: Double?,
        addressLabel: String
    ): Result<Unit> {
        val docId = "${profile.userId}_$dateKey"
        return try {
            val uid = requireUserId()
            check(uid == profile.userId) { "Owner mismatch" }
            val payload = mapOf<String, Any?>(
                "userId" to uid,
                "employeeName" to profile.name.ifBlank { "Field Officer" }.take(100),
                "branchId" to profile.branchId.ifBlank { "br_mumbai_west" }.take(64),
                "branchName" to profile.branchName.ifBlank { "Mumbai West" }.take(100),
                "dateKey" to dateKey,
                "status" to "CHECKED_IN",
                "checkInAt" to FieldValue.serverTimestamp(),
                "checkInLat" to lat,
                "checkInLng" to lng,
                "checkInAccuracyMeters" to accuracy,
                "checkInAddress" to addressLabel.take(240),
                "visitCount" to 0L,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            ).mapNotNull { (k, v) -> v?.let { k to it } }.toMap()
            db.collection("attendance").document(docId).set(payload).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, "attendance/$docId")
            Result.failure(e)
        }
    }

    suspend fun checkOutShift(
        record: AttendanceRecord,
        lat: Double,
        lng: Double,
        addressLabel: String
    ): Result<Unit> {
        val docId = record.id.ifBlank { "${record.userId}_${record.dateKey}" }
        return try {
            val uid = requireUserId()
            check(uid == record.userId) { "Owner mismatch" }
            val updates = mapOf(
                "status" to "CHECKED_OUT",
                "checkOutAt" to FieldValue.serverTimestamp(),
                "checkOutLat" to lat,
                "checkOutLng" to lng,
                "checkOutAddress" to addressLabel.take(240),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            db.collection("attendance").document(docId).update(updates).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, "attendance/$docId")
            Result.failure(e)
        }
    }

    fun observeSiteVisits(ownerId: String): Flow<List<SiteVisitLog>> = flow {
        if (ownerId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("site_visits")
                .whereEqualTo("ownerId", ownerId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        SiteVisitLog::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.checkedInAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "site_visits", ownerId)
                    throw error
                }
        )
    }

    suspend fun logSiteVisit(
        lead: Lead,
        actorName: String,
        lat: Double,
        lng: Double,
        accuracy: Double?,
        notes: String,
        dateKey: String
    ): Result<Unit> {
        return try {
            val uid = requireUserId()
            val cleanNotes = notes.trim().ifBlank { "Customer site verification completed" }.take(400)
            val distanceMeters: Long? = if (lead.latitude != null && lead.longitude != null) {
                val results = FloatArray(1)
                Location.distanceBetween(lead.latitude, lead.longitude, lat, lng, results)
                results[0].roundToLong().coerceAtLeast(0L)
            } else {
                null
            }

            val payload = mapOf<String, Any?>(
                "ownerId" to uid,
                "ownerName" to actorName.ifBlank { "Field Officer" }.take(100),
                "leadId" to lead.id,
                "leadNumber" to lead.leadNumber.ifBlank { "LEAD" },
                "customerName" to lead.customerName.ifBlank { "Customer" }.take(120),
                "branchName" to lead.branchName.ifBlank { "Branch" }.take(100),
                "latitude" to lat,
                "longitude" to lng,
                "accuracyMeters" to accuracy,
                "distanceFromLeadMeters" to distanceMeters,
                "notes" to cleanNotes,
                "checkedInAt" to FieldValue.serverTimestamp()
            ).mapNotNull { (k, v) -> v?.let { k to it } }.toMap()

            db.collection("site_visits").document().set(payload).await()

            val distText = distanceMeters?.let { " (${it}m from pin)" }.orEmpty()
            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to lead.ownerId.ifBlank { uid },
                    "type" to "SITE_VISIT",
                    "status" to lead.status,
                    "remark" to "Site visit check-in$distText: $cleanNotes".take(400),
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            val attendanceRef = db.collection("attendance").document("${uid}_$dateKey")
            val attSnap = runCatching { attendanceRef.get().await() }.getOrNull()
            if (attSnap != null && attSnap.exists()) {
                val currentVisits = (attSnap.getLong("visitCount") ?: 0L).coerceAtMost(499L)
                attendanceRef.update(
                    mapOf(
                        "visitCount" to (currentVisits + 1L),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, "site_visits")
            Result.failure(e)
        }
    }

    fun observeAlerts(recipientId: String): Flow<List<FlmsAlert>> = flow {
        if (recipientId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("alerts")
                .whereEqualTo("recipientId", recipientId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        FlmsAlert::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "alerts", recipientId)
                    throw error
                }
        )
    }

    suspend fun markAlertRead(alertId: String): Result<Unit> {
        return try {
            requireUserId()
            if (alertId.isBlank()) return Result.success(Unit)
            db.collection("alerts").document(alertId).update("read", true).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, "alerts/$alertId")
            Result.failure(e)
        }
    }

    suspend fun markAllAlertsRead(alerts: List<FlmsAlert>): Result<Unit> {
        return try {
            requireUserId()
            alerts.filter { !it.read && it.id.isNotBlank() }.forEach { alert ->
                db.collection("alerts").document(alert.id).update("read", true).await()
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, "alerts")
            Result.failure(e)
        }
    }

    suspend fun createOverdueAlertIfNeeded(recipientId: String, task: FieldTask): Result<Boolean> {
        val alertId = "overdue_${task.id}"
        return try {
            val uid = requireUserId()
            check(uid == recipientId) { "Owner mismatch" }
            val ref = db.collection("alerts").document(alertId)
            val snap = ref.get().await()
            if (snap.exists()) return Result.success(false)
            ref.set(
                mapOf(
                    "recipientId" to recipientId,
                    "leadId" to task.leadId,
                    "leadNumber" to task.leadNumber,
                    "title" to "Overdue follow-up: ${task.customerName}".take(140),
                    "message" to "${task.title} was due ${task.dueLabel}. Follow up promptly.".take(400),
                    "alertType" to "TASK_OVERDUE",
                    "read" to false,
                    "actorName" to "FLMS Scheduler",
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
            Result.success(true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("FlmsFieldOpsRepo", "Could not create overdue alert for $alertId", e)
            Result.failure(e)
        }
    }

    private fun unwrapAndLog(
        error: Throwable,
        operationType: OperationType,
        path: String,
        expectedUid: String?
    ) {
        val firestoreError = generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()
        if (firestoreError == null && error is CancellationException) return
        val exceptionToLog = firestoreError ?: (error as? Exception)
        if (exceptionToLog != null && (expectedUid == null || auth.currentUser?.uid == expectedUid)) {
            handleFirestoreError(exceptionToLog, operationType, path)
        } else {
            Log.w("FlmsFieldOpsRepo", "Stream error on $path", error)
        }
    }
}
