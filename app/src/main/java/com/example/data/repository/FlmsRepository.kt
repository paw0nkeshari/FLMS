package com.example.data.repository

import android.content.Context
import android.util.Log
import com.example.R
import com.example.data.firebase.FlmsAuditLogger
import com.example.data.firebase.OperationType
import com.example.data.firebase.handleFirestoreError
import com.example.data.local.FlmsDatabase
import com.example.data.local.OfflineLeadDao
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.OfflineTaskDao
import com.example.data.local.OfflineTaskEntity
import com.example.data.local.PendingFormDao
import com.example.data.local.PendingFormEntity
import com.example.data.model.AreaConfig
import com.example.data.model.BranchConfig
import com.example.data.model.BranchPermissionsDoc
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DsaPartner
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FormSchemaDoc
import com.example.data.model.GeoCountry
import com.example.data.model.GeoDistrict
import com.example.data.model.GeoState
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.data.model.LoanCatalogItem
import com.example.data.model.MasterOption
import com.example.data.model.MediaRetentionPolicyHelper
import com.example.data.model.PermissionActionEntry
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.RolePermissionsDoc
import com.example.data.model.TaskHistoryEntry
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldConfigDoc
import com.example.data.model.UserPermissionsDoc
import com.example.data.network.ConnectivityObserver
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
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class PendingDocumentDraft(
    val docType: DocType,
    val fileName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val localPath: String,
    val checksumSha256: String,
    val captureSource: String,
    val previewBase64: String = ""
)

data class NewLeadDraft(
    val pendingFormId: String? = null,
    val customerName: String,
    val mobile: String,
    val dsaId: String,
    val panNumber: String,
    val entityType: String,
    val incorporationDate: String,
    val premisesType: String,
    val businessLocation: String,
    val branchId: String,
    val branchName: String,
    val area: String,
    val addressLine: String,
    val pinCode: String,
    val city: String,
    val state: String,
    val district: String,
    val latitude: Double?,
    val longitude: Double?,
    val gpsAccuracyMeters: Double?,
    val gpsCapturedAt: String?,
    val productType: String,
    val productCategory: String,
    val product: String,
    val productCode: String,
    val purpose: String,
    val subPurpose: String,
    val loanAmount: Long,
    val kycConsentGiven: Boolean,
    val documents: List<PendingDocumentDraft>,
    val scheme: String = "",
    val customFields: Map<String, String> = emptyMap()
)

sealed interface LeadSaveOutcome {
    data class SyncedOnline(val leadId: String, val leadNumber: String) : LeadSaveOutcome
    data class QueuedOffline(val localId: String) : LeadSaveOutcome
}

data class PendingFormDraft(
    val pendingId: String? = null,
    val currentStep: Int,
    val customerName: String,
    val mobile: String,
    val dsaId: String,
    val panNumber: String,
    val entityType: String,
    val incorporationDate: String,
    val premisesType: String,
    val businessLocation: String,
    val branchId: String,
    val branchName: String,
    val area: String,
    val addressLine: String,
    val pinCode: String,
    val city: String,
    val state: String,
    val district: String,
    val latitude: Double?,
    val longitude: Double?,
    val gpsAccuracyMeters: Double?,
    val gpsCapturedAt: String?,
    val productType: String,
    val productCategory: String,
    val product: String,
    val productCode: String,
    val purpose: String,
    val subPurpose: String,
    val loanAmountInput: String,
    val kycConsentGiven: Boolean,
    val documents: List<PendingDocumentDraft>,
    val scheme: String = "",
    val customFields: Map<String, String> = emptyMap()
)

interface LeadSubmissionGateway {
    suspend fun createLeadOrQueueOffline(
        ownerId: String,
        ownerName: String,
        draft: NewLeadDraft
    ): Result<LeadSaveOutcome>

    suspend fun savePendingForm(
        ownerId: String,
        draft: PendingFormDraft
    ): Result<String>

    suspend fun deletePendingForm(pendingId: String): Result<Unit>
}

class FlmsRepository(
    private val db: FirebaseFirestore,
    private val offlineLeadDao: OfflineLeadDao,
    private val connectivityObserver: ConnectivityObserver,
    private val auth: FirebaseAuth = Firebase.auth,
    private val pendingFormDao: PendingFormDao? = null,
    private val offlineTaskDao: OfflineTaskDao? = null
) : LeadSubmissionGateway {
    constructor(
        context: Context,
        offlineLeadDao: OfflineLeadDao,
        pendingFormDao: PendingFormDao,
        connectivityObserver: ConnectivityObserver
    ) : this(
        db = FirebaseFirestore.getInstance(
            context.applicationContext.getString(R.string.firestore_database_id)
        ),
        offlineLeadDao = offlineLeadDao,
        connectivityObserver = connectivityObserver,
        pendingFormDao = pendingFormDao,
        offlineTaskDao = FlmsDatabase.getInstance(context.applicationContext).offlineTaskDao()
    )

    private fun requireUserId(): String {
        return auth.currentUser?.uid
            ?: throw IllegalStateException("User must be signed in before accessing Firestore.")
    }

    fun observeProfile(userId: String): Flow<EmployeeProfile?> = flow {
        if (userId.isBlank()) {
            emit(null)
            return@flow
        }
        val path = "users/$userId"
        emitAll(
            db.collection("users").document(userId)
                .snapshots()
                .map { snapshot ->
                    snapshot.toObject(
                        EmployeeProfile::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, path, userId)
                    throw error
                }
        )
    }

    suspend fun ensureProfileExists(
        userId: String,
        displayName: String,
        email: String
    ): Result<EmployeeProfile> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Signed-in user mismatch" }
            val docRef = db.collection("users").document(userId)
            val snap = docRef.get().await()
            if (snap.exists()) {
                val existing = snap.toObject(
                    EmployeeProfile::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                )
                if (existing != null) return Result.success(existing)
            }
            val cleanEmail = email.trim().lowercase()
            val inviteId = if (cleanEmail.isNotBlank()) {
                ("inv_" + cleanEmail.replace(Regex("[^a-z0-9]"), "_")).take(120)
            } else ""
            val inviteSnap = if (inviteId.isNotBlank()) {
                runCatching { db.collection("employee_invites").document(inviteId).get().await() }.getOrNull()
            } else null
            val hasInvite = inviteSnap != null && inviteSnap.exists() && inviteSnap.getString("status") == "INVITED"
            val adminDocExists = runCatching {
                db.collection("admins").document(userId).get().await().exists()
            }.getOrDefault(false)
            val backendProbeOk = adminDocExists || runCatching {
                db.collection("admin_access").document("status").get().await()
                true
            }.getOrDefault(false)

            val assignedRole = inviteSnap?.takeIf { hasInvite }?.getString("role")
                ?: if (backendProbeOk) "ADMIN" else "RM"
            val cleanName = inviteSnap?.takeIf { hasInvite }?.getString("name")?.takeIf { it.isNotBlank() }
                ?: displayName.ifBlank {
                    email.substringBefore("@").replace(".", " ")
                        .split(" ")
                        .joinToString(" ") { it.replaceFirstChar { c -> c.uppercase() } }
                        .ifBlank { "Field Officer" }
                }
            val empNum = (Math.abs(userId.hashCode()) % 9000) + 1000
            val empId = inviteSnap?.takeIf { hasInvite }?.getString("employeeId")?.takeIf { it.isNotBlank() } ?: "EMP-$empNum"
            val designation = inviteSnap?.takeIf { hasInvite }?.getString("designation")?.takeIf { it.isNotBlank() }
                ?: if (assignedRole == "ADMIN") "System Administrator" else "Relationship Manager"
            val branchId = inviteSnap?.takeIf { hasInvite }?.getString("branchId")?.takeIf { it.isNotBlank() } ?: "br_mumbai_west"
            val branchName = inviteSnap?.takeIf { hasInvite }?.getString("branchName")?.takeIf { it.isNotBlank() } ?: "Mumbai West"
            val reportsTo = inviteSnap?.takeIf { hasInvite }?.getString("reportsTo")?.takeIf { it.isNotBlank() } ?: "Branch Manager"
            val monthlyTarget = inviteSnap?.takeIf { hasInvite }?.getLong("monthlyTarget") ?: 20L
            val monthlyVolumeTarget = inviteSnap?.takeIf { hasInvite }?.getLong("monthlyVolumeTarget") ?: 5_000_000L

            val inviteMobile = inviteSnap?.takeIf { hasInvite }?.getString("mobile")
                ?.filter { it.isDigit() }
                ?.takeIf { it.length in 10..15 }
                ?: "9000000000"

            val payload = mutableMapOf<String, Any>(
                "userId" to userId,
                "employeeId" to empId,
                "name" to cleanName.take(100),
                "email" to cleanEmail.ifBlank { "officer@company.com" }.take(160),
                "mobile" to inviteMobile,
                "role" to assignedRole,
                "designation" to designation.take(80),
                "branchId" to branchId,
                "branchName" to branchName,
                "reportsTo" to reportsTo,
                "status" to "ACTIVE",
                "monthlyTarget" to monthlyTarget,
                "monthlyVolumeTarget" to monthlyVolumeTarget,
                "biometricEnabled" to false,
                "notificationsEnabled" to true,
                "darkThemeEnabled" to false,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (hasInvite && inviteId.isNotBlank()) {
                payload["inviteId"] = inviteId
                inviteSnap?.getString("area")?.takeIf { it.isNotBlank() }?.let { payload["area"] = it }
                inviteSnap?.getString("joiningDate")?.takeIf { it.isNotBlank() }?.let { payload["joiningDate"] = it }
            }
            docRef.set(payload).await()
            if (hasInvite && inviteId.isNotBlank()) {
                runCatching {
                    db.collection("employee_invites").document(inviteId).update(
                        mapOf(
                            "status" to "CLAIMED",
                            "claimedByUid" to userId,
                            "claimedAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }
            val created = docRef.get().await().toObject(
                EmployeeProfile::class.java,
                DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
            ) ?: EmployeeProfile(
                id = userId,
                userId = userId,
                employeeId = empId,
                name = cleanName,
                email = cleanEmail,
                role = assignedRole,
                designation = designation,
                branchId = branchId,
                branchName = branchName,
                reportsTo = reportsTo,
                monthlyTarget = monthlyTarget,
                monthlyVolumeTarget = monthlyVolumeTarget
            )
            Result.success(created)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, path)
            Result.failure(e)
        }
    }

    suspend fun checkBackendAdminProbe(userId: String): Boolean {
        if (userId.isBlank()) return false
        val adminDoc = runCatching { db.collection("admins").document(userId).get().await().exists() }.getOrDefault(false)
        if (adminDoc) return true
        return runCatching {
            db.collection("admin_access").document("status").get().await()
            true
        }.getOrDefault(false)
    }

    fun observePermissionCatalog(): Flow<Map<String, PermissionCatalogEntry>> = flow {
        val uid = auth.currentUser?.uid ?: run {
            emit(emptyMap())
            return@flow
        }
        emitAll(
            db.collection("permission_catalog")
                .snapshots()
                .map { snap ->
                    snap.documents.associate { d ->
                        val entry = d.toObject(PermissionCatalogEntry::class.java) ?: PermissionCatalogEntry(permKey = d.id)
                        (entry.permKey.ifBlank { d.id }) to entry
                    }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "permission_catalog", uid)
                    emit(emptyMap())
                }
        )
    }

    fun observeRolePermissions(roleCode: String): Flow<Map<String, PermissionActionEntry>> = flow {
        val uid = auth.currentUser?.uid
        if (roleCode.isBlank() || uid == null) {
            emit(emptyMap())
            return@flow
        }
        emitAll(
            db.collection("role_permissions").document(roleCode)
                .snapshots()
                .map { snap ->
                    snap.toObject(RolePermissionsDoc::class.java)?.permissions ?: emptyMap()
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, "role_permissions/$roleCode", uid)
                    emit(emptyMap())
                }
        )
    }

    fun observeUserPermissions(userId: String): Flow<Map<String, PermissionActionEntry>> = flow {
        val uid = auth.currentUser?.uid
        if (userId.isBlank() || uid == null) {
            emit(emptyMap())
            return@flow
        }
        emitAll(
            db.collection("user_permissions").document(userId)
                .snapshots()
                .map { snap ->
                    snap.toObject(UserPermissionsDoc::class.java)?.overrides ?: emptyMap()
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, "user_permissions/$userId", uid)
                    emit(emptyMap())
                }
        )
    }

    fun observeBranchPermissions(branchId: String): Flow<Map<String, PermissionActionEntry>> = flow {
        val uid = auth.currentUser?.uid
        if (branchId.isBlank() || uid == null) {
            emit(emptyMap())
            return@flow
        }
        emitAll(
            db.collection("branch_permissions").document(branchId)
                .snapshots()
                .map { snap ->
                    snap.toObject(BranchPermissionsDoc::class.java)?.overrides ?: emptyMap()
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, "branch_permissions/$branchId", uid)
                    emit(emptyMap())
                }
        )
    }

    suspend fun updateProfilePreferences(
        userId: String,
        biometricEnabled: Boolean,
        notificationsEnabled: Boolean,
        darkThemeEnabled: Boolean
    ): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Refusing cross-user profile update" }
            db.collection("users").document(userId).update(
                mapOf(
                    "biometricEnabled" to biometricEnabled,
                    "notificationsEnabled" to notificationsEnabled,
                    "darkThemeEnabled" to darkThemeEnabled,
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

    suspend fun updateProfileDetails(
        userId: String,
        name: String,
        mobile: String,
        designation: String,
        branchId: String,
        branchName: String,
        reportsTo: String,
        monthlyTarget: Long,
        photoBase64: String? = null,
        photoLocalPath: String? = null
    ): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Refusing cross-user profile update" }
            val cleanDigits = mobile.filter { it.isDigit() }.take(15)
            // Note: firestore.rules forbids non-admin self-updates from changing branchId;
            // branch changes happen only in the Admin Control Panel.
            val updates = mutableMapOf<String, Any>(
                "name" to name.trim().take(100),
                "designation" to designation.trim().ifBlank { "Relationship Manager" }.take(80),
                "reportsTo" to reportsTo.trim().ifBlank { "Branch Manager" }.take(100),
                "monthlyTarget" to monthlyTarget.coerceIn(1L, 1000L),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (cleanDigits.length in 10..15) {
                updates["mobile"] = cleanDigits
            }
            if (photoBase64 != null) {
                updates["photoBase64"] = photoBase64.take(200_000)
            }
            if (photoLocalPath != null) {
                updates["photoLocalPath"] = photoLocalPath.take(300)
            }
            db.collection("users").document(userId).update(updates).await()
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun updateProfilePhoto(
        userId: String,
        photoBase64: String,
        photoLocalPath: String
    ): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Refusing cross-user profile update" }
            db.collection("users").document(userId).update(
                mapOf(
                    "photoBase64" to photoBase64.take(200_000),
                    "photoLocalPath" to photoLocalPath.take(300),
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

    suspend fun saveFcmToken(userId: String, token: String): Result<Unit> {
        val path = "users/$userId"
        return try {
            val uid = requireUserId()
            check(uid == userId) { "Refusing cross-user token update" }
            if (token.isBlank()) return Result.success(Unit)
            db.collection("users").document(userId).update(
                mapOf(
                    "fcmToken" to token.take(512),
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

    suspend fun seedInitialCatalogIfNeeded(): Result<Unit> {
        return try {
            requireUserId()
            val branchesSnap = db.collection("branches").limit(1).get().await()
            if (branchesSnap.isEmpty) {
                val branches = listOf(
                    Triple("br_mumbai_west", "Mumbai West", listOf(
                        "Andheri East" to "400093",
                        "Bandra West" to "400050",
                        "Goregaon East" to "400063",
                        "Malad West" to "400064"
                    )),
                    Triple("br_delhi_ncr", "Delhi NCR", listOf(
                        "Connaught Place" to "110001",
                        "Okhla Phase III" to "110020",
                        "Gurugram Cyber City" to "122002",
                        "Noida Sector 62" to "201309"
                    )),
                    Triple("br_bengaluru_south", "Bengaluru South", listOf(
                        "Koramangala" to "560034",
                        "Jayanagar" to "560041",
                        "HSR Layout" to "560102",
                        "Electronic City" to "560100"
                    ))
                )
                branches.forEach { (branchId, branchName, areas) ->
                    val (city, state) = when (branchId) {
                        "br_mumbai_west" -> "Mumbai" to "Maharashtra"
                        "br_delhi_ncr" -> "New Delhi" to "Delhi"
                        else -> "Bengaluru" to "Karnataka"
                    }
                    db.collection("branches").document(branchId).set(
                        mapOf(
                            "name" to branchName,
                            "code" to branchId.uppercase(),
                            "city" to city,
                            "state" to state,
                            "active" to true,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                    areas.forEachIndexed { idx, (areaName, pin) ->
                        val areaId = "${branchId}_area_${idx + 1}"
                        db.collection("branches").document(branchId)
                            .collection("areas").document(areaId)
                            .set(
                                mapOf(
                                    "branchId" to branchId,
                                    "name" to areaName,
                                    "pinCode" to pin,
                                    "active" to true,
                                    "createdAt" to FieldValue.serverTimestamp()
                                )
                            ).await()
                    }
                }
            }

            val catalogSnap = db.collection("loan_catalog").limit(1).get().await()
            if (catalogSnap.isEmpty) {
                val catalogEntries = listOf(
                    mapOf(
                        "id" to "cat_bl_wc",
                        "productType" to "Unsecured",
                        "productCategory" to "MSME Finance",
                        "product" to "Business Loan",
                        "productCode" to "BL",
                        "purpose" to "Working Capital",
                        "subPurpose" to "Inventory Purchase"
                    ),
                    mapOf(
                        "id" to "cat_bl_exp",
                        "productType" to "Unsecured",
                        "productCategory" to "MSME Finance",
                        "product" to "Business Loan",
                        "productCode" to "BL",
                        "purpose" to "Business Expansion",
                        "subPurpose" to "Machinery & Equipment"
                    ),
                    mapOf(
                        "id" to "cat_hl_purchase",
                        "productType" to "Secured",
                        "productCategory" to "Retail Housing",
                        "product" to "Home Loan / Housing Loan",
                        "productCode" to "HL",
                        "purpose" to "Home Purchase",
                        "subPurpose" to "Ready Residential Property"
                    ),
                    mapOf(
                        "id" to "cat_hl_construct",
                        "productType" to "Secured",
                        "productCategory" to "Retail Housing",
                        "product" to "Home Loan / Housing Loan",
                        "productCode" to "HL",
                        "purpose" to "Construction",
                        "subPurpose" to "Self-Construction Plot"
                    ),
                    mapOf(
                        "id" to "cat_lap_comm",
                        "productType" to "Secured",
                        "productCategory" to "Mortgage Lending",
                        "product" to "Loan Against Property",
                        "productCode" to "LAP",
                        "purpose" to "Business Liquidity",
                        "subPurpose" to "Commercial Property Pledge"
                    ),
                    mapOf(
                        "id" to "cat_lap_bt",
                        "productType" to "Secured",
                        "productCategory" to "Mortgage Lending",
                        "product" to "Loan Against Property",
                        "productCode" to "LAP",
                        "purpose" to "Balance Transfer",
                        "subPurpose" to "Existing Loan Top-Up"
                    )
                )
                catalogEntries.forEach { item ->
                    val docId = item["id"]!!
                    db.collection("loan_catalog").document(docId).set(
                        mapOf(
                            "productType" to item["productType"]!!,
                            "productCategory" to item["productCategory"]!!,
                            "product" to item["product"]!!,
                            "productCode" to item["productCode"]!!,
                            "purpose" to item["purpose"]!!,
                            "subPurpose" to item["subPurpose"]!!,
                            "active" to true,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }

            val dsaSnap = db.collection("dsa_partners").limit(1).get().await()
            if (dsaSnap.isEmpty) {
                val sampleDsas = listOf(
                    mapOf(
                        "id" to "dsa_west_101",
                        "dsaCode" to "DSA-101",
                        "name" to "FinBridge Capital Partners",
                        "mobile" to "9820112233",
                        "branchId" to "br_mumbai_west",
                        "branchName" to "Mumbai West",
                        "commissionRatePercent" to 1.5
                    ),
                    mapOf(
                        "id" to "dsa_ncr_202",
                        "dsaCode" to "DSA-202",
                        "name" to "NorthStar Loan Advisors",
                        "mobile" to "9811445566",
                        "branchId" to "br_delhi_ncr",
                        "branchName" to "Delhi NCR",
                        "commissionRatePercent" to 1.75
                    )
                )
                sampleDsas.forEach { dsa ->
                    val docId = dsa["id"] as String
                    db.collection("dsa_partners").document(docId).set(
                        mapOf(
                            "dsaCode" to dsa["dsaCode"]!!,
                            "name" to dsa["name"]!!,
                            "mobile" to dsa["mobile"]!!,
                            "branchId" to dsa["branchId"]!!,
                            "branchName" to dsa["branchName"]!!,
                            "commissionRatePercent" to dsa["commissionRatePercent"]!!,
                            "active" to true,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "branches/loan_catalog")
            Result.failure(e)
        }
    }

    fun observeDsaPartners(): Flow<List<DsaPartner>> = flow {
        requireUserId()
        emitAll(
            db.collection("dsa_partners")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        DsaPartner::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).filter { it.active && !it.archived }.sortedBy { it.dsaCode }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "dsa_partners", auth.currentUser?.uid)
                    throw error
                }
        )
    }

    fun observeBranches(): Flow<List<BranchConfig>> = flow {
        requireUserId()
        emitAll(
            db.collection("branches")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        BranchConfig::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).filter { it.active && !it.archived }.sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "branches", auth.currentUser?.uid)
                    throw error
                }
        )
    }

    fun observeAreasForBranch(branchId: String): Flow<List<AreaConfig>> = flow {
        if (branchId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        requireUserId()
        val path = "branches/$branchId/areas"
        emitAll(
            db.collection("branches").document(branchId).collection("areas")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        AreaConfig::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).filter { it.active && !it.archived }.sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, path, auth.currentUser?.uid)
                    throw error
                }
        )
    }

    fun observeLoanCatalog(): Flow<List<LoanCatalogItem>> = flow {
        requireUserId()
        emitAll(
            db.collection("loan_catalog")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        LoanCatalogItem::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).filter { it.active && !it.archived }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "loan_catalog", auth.currentUser?.uid)
                    throw error
                }
        )
    }

    fun observeLeads(ownerId: String): Flow<List<Lead>> = flow {
        if (ownerId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("leads")
                .whereEqualTo("ownerId", ownerId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        Lead::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "leads", ownerId)
                    throw error
                }
        )
    }

    fun observeLead(leadId: String): Flow<Lead?> = flow {
        if (leadId.isBlank()) {
            emit(null)
            return@flow
        }
        val path = "leads/$leadId"
        emitAll(
            db.collection("leads").document(leadId)
                .snapshots()
                .map { snap ->
                    snap.toObject(
                        Lead::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, path, auth.currentUser?.uid)
                    throw error
                }
        )
    }

    fun observeLeadHistory(leadId: String, ownerId: String): Flow<List<LeadHistoryEntry>> = flow {
        if (leadId.isBlank() || ownerId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        val path = "leads/$leadId/history"
        emitAll(
            db.collection("leads").document(leadId).collection("history")
                .whereEqualTo("ownerId", ownerId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        LeadHistoryEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, path, ownerId)
                    throw error
                }
        )
    }

    fun observeLeadDocuments(leadId: String, ownerId: String): Flow<List<LeadDocumentMeta>> = flow {
        if (leadId.isBlank() || ownerId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        val path = "leads/$leadId/documents"
        emitAll(
            db.collection("leads").document(leadId).collection("documents")
                .whereEqualTo("ownerId", ownerId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        LeadDocumentMeta::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    )
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, path, ownerId)
                    throw error
                }
        )
    }

    fun observeTasks(ownerId: String): Flow<List<FieldTask>> = flow {
        if (ownerId.isBlank()) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("tasks")
                .whereEqualTo("ownerId", ownerId)
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        FieldTask::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedBy { it.dueAt ?: Timestamp(Long.MAX_VALUE / 1000, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "tasks", ownerId)
                    throw error
                }
        )
    }

    fun observeOfflineLeads(ownerId: String): Flow<List<OfflineLeadEntity>> =
        offlineLeadDao.observeByOwner(ownerId)

    fun observePendingForms(ownerId: String): Flow<List<PendingFormEntity>> =
        pendingFormDao?.observeByOwner(ownerId) ?: flow { emit(emptyList()) }

    override suspend fun savePendingForm(
        ownerId: String,
        draft: PendingFormDraft
    ): Result<String> {
        return try {
            val dao = pendingFormDao
                ?: return Result.failure(IllegalStateException("Pending form storage is unavailable"))
            val pendingId = draft.pendingId?.takeIf { it.isNotBlank() }
                ?: "pending_${UUID.randomUUID().toString().replace("-", "").take(16)}"
            val docsJson = serializeDocuments(draft.documents)
            dao.upsert(
                PendingFormEntity(
                    pendingId = pendingId,
                    ownerId = ownerId,
                    currentStep = draft.currentStep.coerceIn(1, 4),
                    customerName = draft.customerName.trim(),
                    mobile = draft.mobile,
                    dsaId = draft.dsaId.trim(),
                    panNumber = draft.panNumber.trim().uppercase(),
                    entityType = draft.entityType,
                    incorporationDate = draft.incorporationDate.trim(),
                    premisesType = draft.premisesType,
                    businessLocation = draft.businessLocation,
                    branchId = draft.branchId,
                    branchName = draft.branchName,
                    area = draft.area,
                    addressLine = draft.addressLine.trim(),
                    pinCode = draft.pinCode,
                    city = draft.city.trim(),
                    state = draft.state,
                    district = draft.district,
                    latitude = draft.latitude,
                    longitude = draft.longitude,
                    gpsAccuracyMeters = draft.gpsAccuracyMeters,
                    gpsCapturedAt = draft.gpsCapturedAt,
                    productType = draft.productType,
                    productCategory = draft.productCategory,
                    product = draft.product,
                    productCode = draft.productCode,
                    purpose = draft.purpose,
                    subPurpose = draft.subPurpose,
                    loanAmountInput = draft.loanAmountInput,
                    kycConsentGiven = draft.kycConsentGiven,
                    serializedDocsJson = docsJson,
                    updatedAtMillis = System.currentTimeMillis(),
                    scheme = draft.scheme,
                    customFieldsJson = serializeCustomFields(draft.customFields)
                )
            )
            Result.success(pendingId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    override suspend fun deletePendingForm(pendingId: String): Result<Unit> {
        return try {
            pendingFormDao?.deleteById(pendingId)
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun serializeCustomFields(fields: Map<String, String>): String {
        val obj = JSONObject()
        fields.forEach { (k, v) ->
            if (k.isNotBlank()) obj.put(k, v)
        }
        return obj.toString()
    }

    private fun deserializeCustomFields(json: String): Map<String, String> {
        val obj = runCatching { JSONObject(json) }.getOrNull() ?: return emptyMap()
        val result = linkedMapOf<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            result[key] = obj.optString(key, "")
        }
        return result
    }

    private fun serializeDocuments(documents: List<PendingDocumentDraft>): String {
        val docsArray = JSONArray()
        documents.forEach { doc ->
            docsArray.put(
                JSONObject().apply {
                    put("docType", doc.docType.code)
                    put("fileName", doc.fileName)
                    put("mimeType", doc.mimeType)
                    put("sizeBytes", doc.sizeBytes)
                    put("localPath", doc.localPath)
                    put("checksumSha256", doc.checksumSha256)
                    put("captureSource", doc.captureSource)
                    if (doc.previewBase64.isNotBlank()) {
                        put("previewBase64", doc.previewBase64)
                    }
                }
            )
        }
        return docsArray.toString()
    }

    override suspend fun createLeadOrQueueOffline(
        ownerId: String,
        ownerName: String,
        draft: NewLeadDraft
    ): Result<LeadSaveOutcome> {
        return try {
            val uid = requireUserId()
            check(uid == ownerId) { "Owner mismatch" }

            // Always persist locally in Room FIRST before attempting cloud sync
            val localId = queueDraftOffline(ownerId, ownerName, draft)
            if (!draft.pendingFormId.isNullOrBlank()) {
                pendingFormDao?.deleteById(draft.pendingFormId)
            }

            if (!connectivityObserver.isCurrentlyOnline()) {
                return Result.success(LeadSaveOutcome.QueuedOffline(localId))
            }

            try {
                val outcome = persistLeadOnlineWithSequence(ownerId, ownerName, draft)
                offlineLeadDao.deleteById(localId)
                Result.success(outcome)
            } catch (e: FirebaseFirestoreException) {
                if (e.code == FirebaseFirestoreException.Code.UNAVAILABLE ||
                    e.code == FirebaseFirestoreException.Code.DEADLINE_EXCEEDED
                ) {
                    offlineLeadDao.updateSyncState(localId, "PENDING_SYNC", e.localizedMessage)
                    Result.success(LeadSaveOutcome.QueuedOffline(localId))
                } else {
                    offlineLeadDao.updateSyncState(localId, "SYNC_FAILED", e.localizedMessage)
                    throw e
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, "leads")
            Result.failure(e)
        }
    }

    private suspend fun queueDraftOffline(
        ownerId: String,
        ownerName: String,
        draft: NewLeadDraft
    ): String {
        val localId = "offline_${UUID.randomUUID().toString().replace("-", "").take(16)}"
        val docsJson = serializeDocuments(draft.documents)
        offlineLeadDao.upsert(
            OfflineLeadEntity(
                localId = localId,
                ownerId = ownerId,
                ownerName = ownerName,
                branchId = draft.branchId,
                branchName = draft.branchName,
                area = draft.area,
                dsaId = draft.dsaId,
                customerName = draft.customerName,
                mobile = draft.mobile,
                panNumber = draft.panNumber,
                entityType = draft.entityType,
                incorporationDate = draft.incorporationDate,
                premisesType = draft.premisesType,
                businessLocation = draft.businessLocation,
                addressLine = draft.addressLine,
                pinCode = draft.pinCode,
                city = draft.city,
                state = draft.state,
                district = draft.district,
                latitude = draft.latitude,
                longitude = draft.longitude,
                gpsAccuracyMeters = draft.gpsAccuracyMeters,
                gpsCapturedAt = draft.gpsCapturedAt,
                productType = draft.productType,
                productCategory = draft.productCategory,
                product = draft.product,
                productCode = draft.productCode,
                purpose = draft.purpose,
                subPurpose = draft.subPurpose,
                loanAmount = draft.loanAmount,
                kycConsentGiven = draft.kycConsentGiven,
                serializedDocsJson = docsJson,
                createdAtMillis = System.currentTimeMillis(),
                syncStatus = "PENDING_SYNC",
                pendingFormId = draft.pendingFormId,
                lastSyncError = null,
                scheme = draft.scheme,
                customFieldsJson = serializeCustomFields(draft.customFields)
            )
        )
        return localId
    }

    private suspend fun persistLeadOnlineWithSequence(
        ownerId: String,
        ownerName: String,
        draft: NewLeadDraft
    ): LeadSaveOutcome.SyncedOnline {
        val counterRef = db.collection("counters").document("lead_sequence")
        val assignedNumber = db.runTransaction { transaction ->
            val snap = transaction.get(counterRef)
            val currentNext = if (snap.exists()) {
                (snap.getLong("nextNumber") ?: 100L)
            } else {
                100L
            }
            val newNumber = currentNext + 1L
            val payload = mapOf(
                "nextNumber" to newNumber,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (snap.exists()) {
                transaction.update(counterRef, payload)
            } else {
                transaction.set(
                    counterRef,
                    mapOf("nextNumber" to 101L, "updatedAt" to FieldValue.serverTimestamp())
                )
            }
            if (snap.exists()) newNumber else 101L
        }.await()

        val leadNumber = "FLMS-${assignedNumber.toString().padStart(6, '0')}"
        val leadRef = db.collection("leads").document()
        val tomorrowMillis = System.currentTimeMillis() + 24L * 60L * 60L * 1000L
        val tomorrowTs = Timestamp(tomorrowMillis / 1000L, 0)

        val dsaPayoutStatus = if (draft.dsaId.isNotBlank()) {
            DsaPayoutStatus.PENDING.code
        } else {
            DsaPayoutStatus.NOT_APPLICABLE.code
        }

        val leadPayload = mapOf<String, Any?>(
            "leadNumber" to leadNumber,
            "ownerId" to ownerId,
            "ownerName" to ownerName.ifBlank { "Relationship Manager" }.take(100),
            "branchId" to draft.branchId,
            "branchName" to draft.branchName,
            "area" to draft.area,
            "dsaId" to draft.dsaId.takeIf { it.isNotBlank() },
            "customerName" to draft.customerName.trim().take(120),
            "mobile" to draft.mobile.filter { it.isDigit() }.take(15),
            "panNumber" to draft.panNumber.trim().uppercase().takeIf { it.isNotBlank() },
            "entityType" to draft.entityType,
            "incorporationDate" to draft.incorporationDate.takeIf { it.isNotBlank() },
            "premisesType" to draft.premisesType,
            "businessLocation" to draft.businessLocation,
            "addressLine" to draft.addressLine.trim().take(240),
            "pinCode" to draft.pinCode.trim(),
            "city" to draft.city.trim().take(80),
            "state" to draft.state.trim().take(80),
            "district" to draft.district.trim().take(80),
            "latitude" to draft.latitude,
            "longitude" to draft.longitude,
            "gpsAccuracyMeters" to draft.gpsAccuracyMeters,
            "gpsCapturedAt" to draft.gpsCapturedAt,
            "productType" to draft.productType,
            "productCategory" to draft.productCategory,
            "product" to draft.product,
            "scheme" to draft.scheme.trim().take(120).takeIf { it.isNotBlank() },
            "productCode" to draft.productCode,
            "purpose" to draft.purpose,
            "subPurpose" to draft.subPurpose,
            "loanAmount" to draft.loanAmount,
            "dsaPayoutStatus" to dsaPayoutStatus,
            "status" to LeadStatus.OPEN.code,
            "nextFollowUpAt" to tomorrowTs,
            "nextFollowUpLabel" to "Tomorrow, 10:30 AM",
            "nextFollowUpType" to TaskType.CALL.code,
            "lastRemark" to "Lead registered with KYC consent",
            "kycConsentGiven" to draft.kycConsentGiven,
            "kycConsentAt" to FieldValue.serverTimestamp(),
            "customFields" to draft.customFields.filterKeys { it.isNotBlank() }.takeIf { it.isNotEmpty() },
            "syncStatus" to "SYNCED",
            "createdAt" to FieldValue.serverTimestamp(),
            "updatedAt" to FieldValue.serverTimestamp()
        ).mapNotNull { (k, v) -> v?.let { k to it } }.toMap()

        leadRef.set(leadPayload).await()

        // Create initial immutable audit entry
        leadRef.collection("history").document().set(
            mapOf(
                "ownerId" to ownerId,
                "type" to "CREATED",
                "status" to LeadStatus.OPEN.code,
                "remark" to "Lead registered in field (${draft.product})",
                "followUpDateLabel" to "Tomorrow, 10:30 AM",
                "followUpType" to TaskType.CALL.code,
                "actorName" to ownerName.ifBlank { "Relationship Manager" }.take(100),
                "actorId" to ownerId,
                "createdAt" to FieldValue.serverTimestamp()
            )
        ).await()

        // Persist confidential KYC & live photo metadata (with thumbnail preview for manager portal)
        draft.documents.forEach { doc ->
            val docPayload = mapOf<String, Any?>(
                "ownerId" to ownerId,
                "docType" to doc.docType.code,
                "fileName" to doc.fileName.take(180),
                "mimeType" to doc.mimeType.take(80),
                "sizeBytes" to doc.sizeBytes.coerceIn(1L, 5_242_880L),
                "localPath" to doc.localPath.take(300),
                "storagePath" to "leads/${leadRef.id}/documents/${doc.docType.code}",
                "checksumSha256" to doc.checksumSha256.take(128),
                "previewBase64" to doc.previewBase64.take(200_000).takeIf { it.isNotBlank() },
                "verificationStatus" to DocVerificationStatus.PENDING.code,
                "consentVerified" to true,
                "captureSource" to doc.captureSource,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            ).mapNotNull { (k, v) -> v?.let { k to it } }.toMap()
            leadRef.collection("documents").document().set(docPayload).await()
        }

        // Create initial call follow-up task
        db.collection("tasks").document().set(
            mapOf(
                "ownerId" to ownerId,
                "leadId" to leadRef.id,
                "leadNumber" to leadNumber,
                "customerName" to draft.customerName.trim().take(120),
                "title" to "Call ${draft.customerName.trim()}".take(160),
                "taskType" to TaskType.CALL.code,
                "dueAt" to tomorrowTs,
                "dueLabel" to "10:30 AM",
                "completed" to false,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )
        ).await()

        FlmsAuditLogger.recordAuditLog(
            db = db,
            userId = ownerId,
            actionDescription = "Created lead $leadNumber for ${draft.customerName.trim()} (₹${draft.loanAmount})",
            actorName = ownerName.ifBlank { "Relationship Manager" },
            portal = "ANDROID",
            category = "LEAD",
            action = "LEAD_CREATED",
            targetType = "LEAD",
            targetId = leadRef.id
        )

        return LeadSaveOutcome.SyncedOnline(leadId = leadRef.id, leadNumber = leadNumber)
    }

    private fun OfflineLeadEntity.toNewLeadDraft(): NewLeadDraft {
        val docs = mutableListOf<PendingDocumentDraft>()
        val arr = runCatching { JSONArray(serializedDocsJson) }.getOrNull() ?: JSONArray()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            docs.add(
                PendingDocumentDraft(
                    docType = DocType.fromCode(obj.optString("docType")),
                    fileName = obj.optString("fileName"),
                    mimeType = obj.optString("mimeType"),
                    sizeBytes = obj.optLong("sizeBytes", 1024L),
                    localPath = obj.optString("localPath"),
                    checksumSha256 = obj.optString("checksumSha256"),
                    captureSource = obj.optString("captureSource", "DOCUMENT_PICKER"),
                    previewBase64 = obj.optString("previewBase64", "")
                )
            )
        }
        return NewLeadDraft(
            pendingFormId = pendingFormId,
            customerName = customerName,
            mobile = mobile,
            dsaId = dsaId,
            panNumber = panNumber,
            entityType = entityType,
            incorporationDate = incorporationDate,
            premisesType = premisesType,
            businessLocation = businessLocation,
            branchId = branchId,
            branchName = branchName,
            area = area,
            addressLine = addressLine,
            pinCode = pinCode,
            city = city,
            state = state,
            district = district,
            latitude = latitude,
            longitude = longitude,
            gpsAccuracyMeters = gpsAccuracyMeters,
            gpsCapturedAt = gpsCapturedAt,
            productType = productType,
            productCategory = productCategory,
            product = product,
            productCode = productCode,
            purpose = purpose,
            subPurpose = subPurpose,
            loanAmount = loanAmount,
            kycConsentGiven = kycConsentGiven,
            documents = docs,
            scheme = scheme,
            customFields = deserializeCustomFields(customFieldsJson)
        )
    }

    suspend fun syncSingleOfflineLead(
        ownerId: String,
        localId: String
    ): Result<LeadSaveOutcome.SyncedOnline> {
        return try {
            val uid = requireUserId()
            check(uid == ownerId) { "Owner mismatch" }
            if (!connectivityObserver.isCurrentlyOnline()) {
                return Result.failure(IllegalStateException("Device is offline. Connect to internet to sync."))
            }
            val entity = offlineLeadDao.getById(localId)
                ?: return Result.failure(IllegalStateException("Lead is no longer in Pending Outbox."))
            check(entity.ownerId == ownerId) { "Owner mismatch" }

            offlineLeadDao.updateSyncState(localId, "PENDING_SYNC", null)
            val outcome = persistLeadOnlineWithSequence(entity.ownerId, entity.ownerName, entity.toNewLeadDraft())
            offlineLeadDao.deleteById(entity.localId)
            Result.success(outcome)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            runCatching {
                offlineLeadDao.updateSyncState(localId, "SYNC_FAILED", e.localizedMessage ?: "Sync failed")
            }
            handleFirestoreError(e, OperationType.WRITE, "leads/sync/$localId")
            Result.failure(e)
        }
    }

    suspend fun deleteOfflineLead(localId: String): Result<Unit> {
        return try {
            offlineLeadDao.deleteById(localId)
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun syncOfflineLeads(ownerId: String): Result<Int> {
        return try {
            val uid = requireUserId()
            check(uid == ownerId) { "Owner mismatch" }
            if (!connectivityObserver.isCurrentlyOnline()) {
                return Result.failure(IllegalStateException("Device is offline. Connect to internet to sync."))
            }
            val queued = offlineLeadDao.getByOwner(ownerId)
            var syncedCount = 0
            var firstFailure: Exception? = null
            for (entity in queued) {
                try {
                    offlineLeadDao.updateSyncState(entity.localId, "PENDING_SYNC", null)
                    persistLeadOnlineWithSequence(entity.ownerId, entity.ownerName, entity.toNewLeadDraft())
                    offlineLeadDao.deleteById(entity.localId)
                    syncedCount++
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    offlineLeadDao.updateSyncState(
                        entity.localId,
                        "SYNC_FAILED",
                        e.localizedMessage ?: "Sync error"
                    )
                    handleFirestoreError(e, OperationType.WRITE, "leads/sync/${entity.localId}")
                    if (firstFailure == null) firstFailure = e
                }
            }
            if (syncedCount == 0 && firstFailure != null) {
                Result.failure(firstFailure)
            } else {
                Result.success(syncedCount)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, "leads/sync")
            Result.failure(e)
        }
    }

    suspend fun updateLeadStatus(
        lead: Lead,
        actorName: String,
        newStatus: LeadStatus,
        remark: String
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }
            require(remark.isNotBlank()) { "Remark is required" }

            val retentionDays = runCatching {
                db.collection("system_settings").document("media_retention").get().await()
                    .getLong("retentionDays")?.toInt()
            }.getOrNull() ?: MediaRetentionPolicyHelper.DEFAULT_RETENTION_DAYS

            val transition = MediaRetentionPolicyHelper.computeLeadStatusRetentionUpdates(
                previousLead = lead,
                nextStatus = newStatus,
                reason = remark,
                actorUid = uid,
                actorName = actorName,
                retentionDays = retentionDays
            )

            val updates = mutableMapOf<String, Any?>(
                "status" to newStatus.code,
                "lastRemark" to remark.trim().take(400),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            updates.putAll(transition.fields)

            db.collection("leads").document(lead.id).update(updates).await()

            val opSuffix = if (transition.transitionType == "REJECTED" && !transition.operationId.isNullOrBlank()) {
                " [Retention op: ${transition.operationId}]"
            } else {
                ""
            }
            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to uid,
                    "type" to "STATUS_CHANGE",
                    "status" to newStatus.code,
                    "remark" to (remark.trim() + opSuffix).take(400),
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()
            if (transition.transitionType == "REOPENED_FROM_REJECTED") {
                runCatching {
                    db.collection("leads").document(lead.id).collection("history").document().set(
                        mapOf(
                            "ownerId" to uid,
                            "type" to "MEDIA_RETENTION_CANCELLED",
                            "status" to newStatus.code,
                            "remark" to "Pending media deletion cancelled (${transition.cancelledOperationId ?: "no prior opId"}) due to lead reopening.".take(400),
                            "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                            "actorId" to uid,
                            "createdAt" to FieldValue.serverTimestamp()
                        )
                    ).await()
                }
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Updated lead ${lead.leadNumber} status to ${newStatus.code} — ${remark.trim()}",
                actorName = actorName.ifBlank { "Relationship Manager" },
                portal = "ANDROID",
                category = "LEAD",
                action = if (transition.transitionType == "REOPENED_FROM_REJECTED") "LEAD_REOPENED_RETENTION_CANCELLED" else "LEAD_STATUS_UPDATED",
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

    suspend fun addLeadFollowUp(
        lead: Lead,
        actorName: String,
        taskType: TaskType,
        dueTimestamp: Timestamp,
        dueLabel: String,
        remark: String
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }
            require(remark.isNotBlank()) { "Remark is required" }

            db.collection("leads").document(lead.id).update(
                mapOf(
                    "nextFollowUpAt" to dueTimestamp,
                    "nextFollowUpLabel" to dueLabel.take(80),
                    "nextFollowUpType" to taskType.code,
                    "lastRemark" to remark.trim().take(400),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to uid,
                    "type" to "FOLLOW_UP",
                    "status" to lead.standardizedStatus.code,
                    "remark" to remark.trim().take(400),
                    "followUpDateLabel" to dueLabel.take(80),
                    "followUpType" to taskType.code,
                    "actorName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "actorId" to uid,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            ).await()

            val taskTitle = when (taskType) {
                TaskType.CALL -> "Call ${lead.customerName}"
                TaskType.VISIT -> "Site visit · ${lead.customerName}"
                TaskType.DOCS -> "Collect documents · ${lead.customerName}"
                TaskType.KYC -> "Verify KYC · ${lead.customerName}"
                TaskType.SYNC -> "Follow-up · ${lead.customerName}"
                TaskType.GENERAL -> "General task · ${lead.customerName}"
            }
            db.collection("tasks").document().set(
                mapOf(
                    "ownerId" to uid,
                    "ownerName" to actorName.ifBlank { "Relationship Manager" }.take(100),
                    "branchId" to lead.branchId,
                    "branchName" to lead.branchName,
                    "leadId" to lead.id,
                    "leadNumber" to lead.leadNumber,
                    "customerName" to lead.customerName,
                    "title" to taskTitle.take(160),
                    "taskType" to taskType.code,
                    "priority" to TaskPriority.MEDIUM.code,
                    "status" to TaskProgressStatus.OPEN.code,
                    "dueAt" to dueTimestamp,
                    "dueLabel" to dueLabel.take(80),
                    "completed" to false,
                    "createdAt" to FieldValue.serverTimestamp(),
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

    suspend fun attachCalculatorToLead(
        lead: Lead,
        actorName: String,
        emiAmount: Long,
        interestRate: Double,
        tenureMonths: Long,
        foirPercent: Double
    ): Result<Unit> {
        val path = "leads/${lead.id}"
        return try {
            val uid = requireUserId()
            require(lead.id.isNotBlank()) { "Lead ID is blank" }
            db.collection("leads").document(lead.id).update(
                mapOf(
                    "attachedEmiAmount" to emiAmount,
                    "attachedInterestRate" to interestRate,
                    "attachedTenureMonths" to tenureMonths,
                    "attachedFoirPercent" to foirPercent,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()

            db.collection("leads").document(lead.id).collection("history").document().set(
                mapOf(
                    "ownerId" to uid,
                    "type" to "CALCULATOR_ATTACHED",
                    "status" to lead.standardizedStatus.code,
                    "remark" to "Attached EMI estimate: ₹$emiAmount/mo @ $interestRate% for $tenureMonths mos (FOIR ${"%.1f".format(foirPercent)}%)",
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

    suspend fun toggleTaskCompleted(taskId: String, completed: Boolean): Result<Unit> {
        val status = if (completed) TaskProgressStatus.COMPLETED else TaskProgressStatus.OPEN
        return updateTaskProgress(taskId, status, actorName = "Staff")
    }

    suspend fun updateTaskProgress(
        taskId: String,
        newStatus: TaskProgressStatus,
        actorName: String,
        note: String = ""
    ): Result<Unit> {
        val path = "tasks/$taskId"
        return try {
            val uid = requireUserId()
            require(taskId.isNotBlank()) { "Task ID is blank" }
            val completed = newStatus == TaskProgressStatus.COMPLETED
            val payload = mutableMapOf<String, Any>(
                "status" to newStatus.code,
                "completed" to completed,
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (completed) {
                payload["completedAt"] = FieldValue.serverTimestamp()
            } else {
                payload["completedAt"] = FieldValue.delete()
            }
            db.collection("tasks").document(taskId).update(payload).await()
            runCatching {
                db.collection("tasks").document(taskId).collection("history").document().set(
                    mapOf(
                        "actorId" to uid,
                        "actorName" to actorName.ifBlank { "Staff" }.take(100),
                        "action" to "STATUS_${newStatus.code}",
                        "note" to note.trim().take(240),
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "Updated task $taskId status to ${newStatus.code}${if (note.isNotBlank()) " — ${note.trim()}" else ""}",
                actorName = actorName.ifBlank { "Staff" },
                portal = "ANDROID",
                category = "TASK",
                action = "TASK_STATUS_UPDATED",
                targetType = "TASK",
                targetId = taskId
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    suspend fun createTask(
        ownerId: String,
        ownerName: String,
        branchId: String,
        branchName: String,
        assignedByUid: String,
        assignedByName: String,
        title: String,
        description: String,
        taskType: TaskType,
        priority: TaskPriority,
        dueTimestamp: Timestamp,
        dueLabel: String,
        leadId: String = "",
        leadNumber: String = "",
        customerName: String = ""
    ): Result<String> {
        return try {
            requireUserId()
            val cleanTitle = title.trim().take(160)
            require(cleanTitle.length >= 2) { "Task title must be at least 2 characters" }
            val taskRef = db.collection("tasks").document()
            val payload = mutableMapOf<String, Any>(
                "ownerId" to ownerId,
                "ownerName" to ownerName.ifBlank { "Field Officer" }.take(100),
                "branchId" to branchId,
                "branchName" to branchName,
                "assignedByUid" to assignedByUid,
                "assignedByName" to assignedByName.ifBlank { "Manager" }.take(100),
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
            if (leadId.isNotBlank()) payload["leadId"] = leadId
            if (leadNumber.isNotBlank()) payload["leadNumber"] = leadNumber
            if (customerName.isNotBlank()) payload["customerName"] = customerName.take(120)

            taskRef.set(payload).await()
            runCatching {
                taskRef.collection("history").document().set(
                    mapOf(
                        "actorId" to assignedByUid,
                        "actorName" to assignedByName.ifBlank { "Staff" }.take(100),
                        "action" to "CREATED",
                        "note" to "Priority ${priority.label} · Due $dueLabel".take(240),
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = assignedByUid.ifBlank { ownerId },
                actionDescription = "Created task \"$cleanTitle\" assigned to $ownerName (${priority.label})",
                actorName = assignedByName.ifBlank { "Staff" },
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

    fun observeTaskHistory(taskId: String): Flow<List<TaskHistoryEntry>> = flow {
        if (taskId.isBlank() || auth.currentUser == null) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("tasks").document(taskId).collection("history")
                .snapshots()
                .map { snap ->
                    snap.toObjects(
                        TaskHistoryEntry::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE
                    ).sortedByDescending { it.createdAt ?: Timestamp(0, 0) }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "tasks/$taskId/history", auth.currentUser?.uid)
                    emit(emptyList())
                }
        )
    }

    fun observeGeoCountries(): Flow<List<GeoCountry>> = flow {
        if (auth.currentUser == null) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("geo_countries")
                .snapshots()
                .map { snap ->
                    snap.toObjects(GeoCountry::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                        .filter { it.active && !it.archived }
                        .sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "geo_countries", auth.currentUser?.uid)
                    emit(emptyList())
                }
        )
    }

    fun observeGeoStates(): Flow<List<GeoState>> = flow {
        if (auth.currentUser == null) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("geo_states")
                .snapshots()
                .map { snap ->
                    snap.toObjects(GeoState::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                        .filter { it.active && !it.archived }
                        .sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "geo_states", auth.currentUser?.uid)
                    emit(emptyList())
                }
        )
    }

    fun observeGeoDistricts(): Flow<List<GeoDistrict>> = flow {
        if (auth.currentUser == null) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("geo_districts")
                .snapshots()
                .map { snap ->
                    snap.toObjects(GeoDistrict::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                        .filter { it.active && !it.archived }
                        .sortedBy { it.name }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "geo_districts", auth.currentUser?.uid)
                    emit(emptyList())
                }
        )
    }

    fun observeMasterOptions(): Flow<List<MasterOption>> = flow {
        if (auth.currentUser == null) {
            emit(emptyList())
            return@flow
        }
        emitAll(
            db.collection("master_options")
                .snapshots()
                .map { snap ->
                    snap.toObjects(MasterOption::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                        .filter { it.active && !it.archived }
                        .sortedWith(compareBy({ it.optionType }, { it.sortOrder }, { it.label }))
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "master_options", auth.currentUser?.uid)
                    emit(emptyList())
                }
        )
    }

    fun observeOfflineTasks(ownerId: String): Flow<List<OfflineTaskEntity>> =
        offlineTaskDao?.observeByOwner(ownerId) ?: flow { emit(emptyList()) }

    suspend fun createTaskOrQueueOffline(
        ownerId: String,
        ownerName: String,
        branchId: String,
        branchName: String,
        assignedByUid: String,
        assignedByName: String,
        title: String,
        description: String,
        taskType: TaskType,
        priority: TaskPriority,
        dueTimestamp: Timestamp,
        dueLabel: String,
        leadId: String = "",
        leadNumber: String = "",
        customerName: String = ""
    ): Result<String> {
        val dao = offlineTaskDao
        if (!connectivityObserver.isCurrentlyOnline() && dao != null) {
            val localId = "offline_task_${UUID.randomUUID().toString().replace("-", "").take(12)}"
            dao.upsert(
                OfflineTaskEntity(
                    localId = localId,
                    ownerId = ownerId,
                    ownerName = ownerName,
                    branchId = branchId,
                    branchName = branchName,
                    assignedByUid = assignedByUid,
                    assignedByName = assignedByName,
                    title = title.trim().take(160),
                    description = description.trim().take(400),
                    taskType = taskType.code,
                    priority = priority.code,
                    dueAtMillis = dueTimestamp.toDate().time,
                    dueLabel = dueLabel.take(80),
                    leadId = leadId,
                    leadNumber = leadNumber,
                    customerName = customerName.take(120),
                    createdAtMillis = System.currentTimeMillis()
                )
            )
            return Result.success(localId)
        }
        return createTask(
            ownerId = ownerId,
            ownerName = ownerName,
            branchId = branchId,
            branchName = branchName,
            assignedByUid = assignedByUid,
            assignedByName = assignedByName,
            title = title,
            description = description,
            taskType = taskType,
            priority = priority,
            dueTimestamp = dueTimestamp,
            dueLabel = dueLabel,
            leadId = leadId,
            leadNumber = leadNumber,
            customerName = customerName
        )
    }

    suspend fun syncOfflineTasks(ownerId: String): Result<Int> {
        val dao = offlineTaskDao ?: return Result.success(0)
        return try {
            requireUserId()
            if (!connectivityObserver.isCurrentlyOnline()) {
                return Result.failure(IllegalStateException("Device is offline."))
            }
            val pending = dao.getByOwner(ownerId)
            var count = 0
            for (entity in pending) {
                val res = createTask(
                    ownerId = entity.ownerId,
                    ownerName = entity.ownerName,
                    branchId = entity.branchId,
                    branchName = entity.branchName,
                    assignedByUid = entity.assignedByUid,
                    assignedByName = entity.assignedByName,
                    title = entity.title,
                    description = entity.description,
                    taskType = TaskType.fromCode(entity.taskType),
                    priority = TaskPriority.fromCode(entity.priority),
                    dueTimestamp = Timestamp(entity.dueAtMillis / 1000L, 0),
                    dueLabel = entity.dueLabel,
                    leadId = entity.leadId,
                    leadNumber = entity.leadNumber,
                    customerName = entity.customerName
                )
                if (res.isSuccess) {
                    dao.deleteById(entity.localId)
                    count++
                } else {
                    dao.updateSyncState(entity.localId, "SYNC_FAILED", res.exceptionOrNull()?.localizedMessage ?: "Sync error")
                }
            }
            Result.success(count)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun deleteOfflineTask(localId: String): Result<Unit> {
        return try {
            offlineTaskDao?.deleteById(localId)
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun rescheduleOrSnoozeTask(
        taskId: String,
        actorName: String,
        newDueTs: Timestamp,
        newDueLabel: String,
        isSnooze: Boolean,
        reason: String = ""
    ): Result<Unit> {
        val path = "tasks/$taskId"
        return try {
            val uid = requireUserId()
            require(taskId.isNotBlank()) { "Task ID is blank" }
            val updates = mutableMapOf<String, Any>(
                "dueAt" to newDueTs,
                "dueLabel" to newDueLabel.take(80),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (isSnooze) {
                updates["snoozedUntil"] = newDueTs
            } else {
                updates["snoozedUntil"] = FieldValue.delete()
            }
            db.collection("tasks").document(taskId).update(updates).await()
            val actionTag = if (isSnooze) "SNOOZED" else "RESCHEDULED"
            val noteText = buildString {
                append(if (isSnooze) "Snoozed until $newDueLabel" else "Rescheduled to $newDueLabel")
                if (reason.isNotBlank()) append(" — ${reason.trim()}")
            }.take(240)
            runCatching {
                db.collection("tasks").document(taskId).collection("history").document().set(
                    mapOf(
                        "actorId" to uid,
                        "actorName" to actorName.ifBlank { "Staff" }.take(100),
                        "action" to actionTag,
                        "note" to noteText,
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }
            FlmsAuditLogger.recordAuditLog(
                db = db,
                userId = uid,
                actionDescription = "$actionTag task $taskId to $newDueLabel",
                actorName = actorName.ifBlank { "Staff" },
                portal = "ANDROID",
                category = "TASK",
                action = "TASK_$actionTag",
                targetType = "TASK",
                targetId = taskId
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, path)
            Result.failure(e)
        }
    }

    fun observeUiFieldConfigs(): Flow<Map<String, UiFieldConfigDoc>> = flow {
        if (auth.currentUser == null) {
            emit(emptyMap())
            return@flow
        }
        emitAll(
            db.collection("ui_field_configs")
                .snapshots()
                .map { snap ->
                    snap.documents.associate { d ->
                        val doc = d.toObject(UiFieldConfigDoc::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                            ?: UiFieldConfigDoc(id = d.id)
                        d.id to doc
                    }
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.LIST, "ui_field_configs", auth.currentUser?.uid)
                    emit(emptyMap())
                }
        )
    }

    fun observeFormSchema(): Flow<FormSchemaDoc?> = flow {
        if (auth.currentUser == null) {
            emit(null)
            return@flow
        }
        emitAll(
            db.collection("ui_field_configs").document("FORM_SCHEMA")
                .snapshots()
                .map { snap ->
                    if (!snap.exists()) null
                    else snap.toObject(FormSchemaDoc::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
                }
                .catch { error ->
                    unwrapAndLog(error, OperationType.GET, "ui_field_configs/FORM_SCHEMA", auth.currentUser?.uid)
                    emit(null)
                }
        )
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
            Log.w("FlmsRepo", "Stream error on $path", error)
        }
    }
}
