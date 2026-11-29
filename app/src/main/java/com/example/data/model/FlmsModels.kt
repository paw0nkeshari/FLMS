package com.example.data.model

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.Exclude
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp
import java.util.Locale
import kotlin.math.abs

enum class LeadStatus(val code: String, val label: String) {
    NEW("NEW", "New"),
    CONTACTED("CONTACTED", "Contacted"),
    INTERESTED("INTERESTED", "Interested"),
    DOCUMENTS("DOCUMENTS", "Document pending"),
    UNDERWRITING("UNDERWRITING", "Underwriting"),
    APPROVED("APPROVED", "Approved"),
    DISBURSED("DISBURSED", "Disbursed"),
    REJECTED("REJECTED", "Rejected");

    companion object {
        fun fromCode(raw: String?): LeadStatus =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: NEW
    }
}

enum class TaskType(val code: String, val label: String) {
    CALL("CALL", "Call"),
    DOCS("DOCS", "Docs"),
    VISIT("VISIT", "Visit"),
    KYC("KYC", "KYC"),
    SYNC("SYNC", "Sync");

    companion object {
        fun fromCode(raw: String?): TaskType =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: CALL
    }
}

enum class DocType(val code: String, val label: String, val cameraOnly: Boolean) {
    LIVE_PROFILE_PHOTO("LIVE_PROFILE_PHOTO", "Live profile photo", true),
    LIVE_BUSINESS_PHOTO("LIVE_BUSINESS_PHOTO", "Live business visit photo", true),
    PAN_CARD("PAN_CARD", "PAN card", false),
    AADHAAR_FRONT("AADHAAR_FRONT", "Aadhaar (masked) front", false),
    AADHAAR_BACK("AADHAAR_BACK", "Aadhaar (masked) back", false),
    ADDRESS_PROOF("ADDRESS_PROOF", "Address proof", false);

    companion object {
        fun fromCode(raw: String?): DocType =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: PAN_CARD
    }
}

enum class DsaPayoutStatus(val code: String, val label: String) {
    NOT_APPLICABLE("NOT_APPLICABLE", "Not applicable"),
    PENDING("PENDING", "Pending payout"),
    APPROVED("APPROVED", "Approved"),
    PAID("PAID", "Paid");

    companion object {
        fun fromCode(raw: String?): DsaPayoutStatus =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: NOT_APPLICABLE
    }
}

enum class DocVerificationStatus(val code: String, val label: String) {
    PENDING("PENDING", "Pending review"),
    VERIFIED("VERIFIED", "Verified"),
    REJECTED("REJECTED", "Rejected");

    companion object {
        fun fromCode(raw: String?): DocVerificationStatus =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: PENDING
    }
}

@Keep
@IgnoreExtraProperties
data class EmployeeProfile(
    @DocumentId val id: String = "",
    val userId: String = "",
    val employeeId: String = "",
    val name: String = "",
    val email: String = "",
    val mobile: String = "",
    val role: String = "RM",
    val designation: String = "Relationship Manager",
    val branchId: String = "",
    val branchName: String = "",
    val area: String = "",
    val reportsTo: String = "",
    val reportsToUid: String = "",
    val status: String = "ACTIVE",
    val joiningDate: String = "",
    val monthlyTarget: Long = 20L,
    val monthlyVolumeTarget: Long = 5_000_000L,
    val biometricEnabled: Boolean = false,
    val notificationsEnabled: Boolean = true,
    val darkThemeEnabled: Boolean = false,
    val photoBase64: String = "",
    val photoLocalPath: String = "",
    val fcmToken: String = "",
    val inviteId: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
) {
    @get:Exclude
    val isActive: Boolean
        get() = !status.equals("INACTIVE", ignoreCase = true)

    @get:Exclude
    val isManagerOrAdmin: Boolean
        get() = role.uppercase(Locale.US) in setOf("BM", "CPA", "COO", "CEO", "ADMIN")

    @get:Exclude
    val isGlobalScopeRole: Boolean
        get() = role.uppercase(Locale.US) in setOf("COO", "CEO", "ADMIN")
}

@Keep
@IgnoreExtraProperties
data class PermissionActionEntry(
    val effect: String = "DENY",
    val scope: String = "OWN",
    val actions: Map<String, Boolean> = emptyMap(),
    val reason: String = ""
)

@Keep
@IgnoreExtraProperties
data class PermissionCatalogEntry(
    @DocumentId val id: String = "",
    val permKey: String = "",
    val module: String = "",
    val featureName: String = "",
    val description: String = "",
    val defaultScope: String = "OWN",
    val featureEnabled: Boolean = true
)

@Keep
@IgnoreExtraProperties
data class RolePermissionsDoc(
    @DocumentId val id: String = "",
    val roleCode: String = "",
    val permissions: Map<String, PermissionActionEntry> = emptyMap()
)

@Keep
@IgnoreExtraProperties
data class UserPermissionsDoc(
    @DocumentId val id: String = "",
    val userId: String = "",
    val overrides: Map<String, PermissionActionEntry> = emptyMap(),
    val branchAccessIds: List<String> = emptyList()
)

data class EffectivePermissions(
    val isAdmin: Boolean = false,
    val isPortalEligible: Boolean = false,
    val isGlobalScope: Boolean = false,
    val canCreateLead: Boolean = true,
    val canEditLead: Boolean = true,
    val canReassignLead: Boolean = false,
    val canUploadKyc: Boolean = true,
    val canReviewKyc: Boolean = false,
    val canUnmaskPan: Boolean = false,
    val canUseAttendance: Boolean = true,
    val canUseCalculators: Boolean = true,
    val canExportReports: Boolean = false
)

object PermissionResolver {
    fun isAllowed(
        role: String,
        isAdmin: Boolean,
        catalog: Map<String, PermissionCatalogEntry>,
        rolePerms: Map<String, PermissionActionEntry>,
        userOverrides: Map<String, PermissionActionEntry>,
        permKey: String,
        action: String,
        defaultAllow: Boolean
    ): Boolean {
        if (isAdmin || role.equals("ADMIN", ignoreCase = true)) return true
        val cat = catalog[permKey]
        if (cat != null && !cat.featureEnabled && permKey != "permissions.manage") {
            return false
        }
        val ov = userOverrides[permKey]
        if (ov != null) {
            return ov.effect.equals("ALLOW", ignoreCase = true) && (ov.actions[action] ?: true)
        }
        val rp = rolePerms[permKey]
        if (rp != null) {
            return rp.effect.equals("ALLOW", ignoreCase = true) && (rp.actions[action] ?: true)
        }
        return defaultAllow
    }

    fun resolve(
        profile: EmployeeProfile?,
        backendAdminOrPortalOk: Boolean,
        catalog: Map<String, PermissionCatalogEntry>,
        rolePerms: Map<String, PermissionActionEntry>,
        userOverrides: Map<String, PermissionActionEntry>
    ): EffectivePermissions {
        val role = (profile?.role ?: if (backendAdminOrPortalOk) "ADMIN" else "RM").uppercase(Locale.US)
        val isAdmin = role == "ADMIN" || (profile == null && backendAdminOrPortalOk)
        val isExecOrMgr = isAdmin || role in setOf("BM", "CPA", "COO", "CEO", "ADMIN")
        val isGlobal = isAdmin || role in setOf("COO", "CEO", "ADMIN")
        return EffectivePermissions(
            isAdmin = isAdmin,
            isPortalEligible = isExecOrMgr,
            isGlobalScope = isGlobal,
            canCreateLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.create", "create", true),
            canEditLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.edit", "edit", true),
            canReassignLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.reassign", "edit", isExecOrMgr && role != "CPA"),
            canUploadKyc = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.upload", "create", true),
            canReviewKyc = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.review", "approve", isExecOrMgr),
            canUnmaskPan = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.pan_unmask", "view", isExecOrMgr),
            canUseAttendance = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "attendance.checkin", "create", true),
            canUseCalculators = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "calculators.use", "view", true),
            canExportReports = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "reports.export", "export", isExecOrMgr && role != "CPA")
        )
    }
}

@Keep
@IgnoreExtraProperties
data class BranchConfig(
    @DocumentId val id: String = "",
    val name: String = "",
    val code: String = "",
    val city: String = "",
    val state: String = "",
    val active: Boolean = true,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class AreaConfig(
    @DocumentId val id: String = "",
    val branchId: String = "",
    val name: String = "",
    val pinCode: String = "",
    val active: Boolean = true,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class LoanCatalogItem(
    @DocumentId val id: String = "",
    val productType: String = "",
    val productCategory: String = "",
    val product: String = "",
    val productCode: String = "",
    val purpose: String = "",
    val subPurpose: String = "",
    val active: Boolean = true,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class DsaPartner(
    @DocumentId val id: String = "",
    val dsaCode: String = "",
    val name: String = "",
    val mobile: String = "",
    val branchId: String = "",
    val branchName: String = "",
    val commissionRatePercent: Double = 1.5,
    val active: Boolean = true,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class Lead(
    @DocumentId val id: String = "",
    val leadNumber: String = "",
    val ownerId: String = "",
    val ownerName: String = "",
    val branchId: String = "",
    val branchName: String = "",
    val area: String = "",
    val dsaId: String = "",
    val customerName: String = "",
    val mobile: String = "",
    val panNumber: String = "",
    val entityType: String = "",
    val incorporationDate: String = "",
    val premisesType: String = "",
    val businessLocation: String = "",
    val addressLine: String = "",
    val pinCode: String = "",
    val city: String = "",
    val state: String = "",
    val district: String = "",
    val latitude: Double? = null,
    val longitude: Double? = null,
    val gpsAccuracyMeters: Double? = null,
    val gpsCapturedAt: String? = null,
    val productType: String = "",
    val productCategory: String = "",
    val product: String = "",
    val productCode: String = "",
    val purpose: String = "",
    val subPurpose: String = "",
    val loanAmount: Long = 0L,
    val sanctionedAmount: Long? = null,
    val disbursedAmount: Long? = null,
    val disbursedAt: Timestamp? = null,
    val dsaCommissionPercent: Double? = null,
    val dsaCommissionAmount: Long? = null,
    val dsaPayoutStatus: String = DsaPayoutStatus.NOT_APPLICABLE.code,
    val status: String = LeadStatus.NEW.code,
    val nextFollowUpAt: Timestamp? = null,
    val nextFollowUpLabel: String = "",
    val nextFollowUpType: String = TaskType.CALL.code,
    val lastRemark: String = "",
    val kycConsentGiven: Boolean = false,
    val kycConsentAt: Timestamp? = null,
    val attachedEmiAmount: Long? = null,
    val attachedInterestRate: Double? = null,
    val attachedTenureMonths: Long? = null,
    val attachedFoirPercent: Double? = null,
    val syncStatus: String = "SYNCED",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class LeadHistoryEntry(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val type: String = "STATUS_CHANGE",
    val status: String = LeadStatus.NEW.code,
    val remark: String = "",
    val followUpDateLabel: String = "",
    val followUpType: String = "",
    val actorName: String = "",
    val actorId: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class LeadDocumentMeta(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val docType: String = "",
    val fileName: String = "",
    val mimeType: String = "",
    val sizeBytes: Long = 0L,
    val localPath: String = "",
    val storagePath: String = "",
    val checksumSha256: String = "",
    val previewBase64: String = "",
    val verificationStatus: String = DocVerificationStatus.PENDING.code,
    val rejectionReason: String = "",
    val reviewedBy: String = "",
    val consentVerified: Boolean = false,
    val captureSource: String = "DOCUMENT_PICKER",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class FieldTask(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val leadId: String = "",
    val leadNumber: String = "",
    val customerName: String = "",
    val title: String = "",
    val taskType: String = TaskType.CALL.code,
    val dueAt: Timestamp? = null,
    val dueLabel: String = "",
    val completed: Boolean = false,
    val completedAt: Timestamp? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class FlmsAlert(
    @DocumentId val id: String = "",
    val recipientId: String = "",
    val leadId: String = "",
    val leadNumber: String = "",
    val title: String = "",
    val message: String = "",
    val alertType: String = "SYSTEM",
    val read: Boolean = false,
    val actorName: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class AttendanceRecord(
    @DocumentId val id: String = "",
    val userId: String = "",
    val employeeName: String = "",
    val branchId: String = "",
    val branchName: String = "",
    val dateKey: String = "",
    val status: String = "CHECKED_IN",
    val checkInAt: Timestamp? = null,
    val checkInLat: Double = 0.0,
    val checkInLng: Double = 0.0,
    val checkInAccuracyMeters: Double? = null,
    val checkInAddress: String = "",
    val checkOutAt: Timestamp? = null,
    val checkOutLat: Double? = null,
    val checkOutLng: Double? = null,
    val checkOutAddress: String = "",
    val visitCount: Long = 0L,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class SiteVisitLog(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val ownerName: String = "",
    val leadId: String = "",
    val leadNumber: String = "",
    val customerName: String = "",
    val branchName: String = "",
    val latitude: Double = 0.0,
    val longitude: Double = 0.0,
    val accuracyMeters: Double? = null,
    val distanceFromLeadMeters: Long? = null,
    val notes: String = "",
    @ServerTimestamp val checkedInAt: Timestamp? = null
)

sealed interface UiState<out T> {
    data object Loading : UiState<Nothing>
    data class Success<T>(val data: T) : UiState<T>
    data class Error(val message: String) : UiState<Nothing>
}

object FlmsFormatters {
    fun formatInr(amount: Long): String {
        val sign = if (amount < 0) "-" else ""
        return "${sign}₹${formatIndianNumber(abs(amount))}"
    }

    fun formatIndianNumber(amount: Long): String {
        val sign = if (amount < 0) "-" else ""
        val digits = abs(amount).toString()
        if (digits.length <= 3) return "$sign$digits"
        val lastThree = digits.takeLast(3)
        val rest = digits.dropLast(3)
        val groupedRest = rest.reversed().chunked(2).joinToString(",").reversed()
        return "$sign$groupedRest,$lastThree"
    }

    fun maskMobile(mobile: String): String {
        val digits = mobile.filter { it.isDigit() }
        if (digits.length < 4) return "••••••••••"
        val start = digits.take(2)
        val end = digits.takeLast(2)
        return "$start••••••$end"
    }

    fun maskPan(pan: String): String {
        val clean = pan.trim().uppercase()
        if (clean.isBlank()) return "Not provided"
        if (clean.length < 6) return "••••••"
        return "${clean.take(5)}••••${clean.takeLast(1)}"
    }

    fun initialsFor(name: String): String {
        val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        return when {
            parts.isEmpty() -> "RM"
            parts.size == 1 -> parts[0].take(2).uppercase()
            else -> "${parts.first().first()}${parts.last().first()}".uppercase()
        }
    }

    fun avatarTintIndex(name: String): Int = abs(name.hashCode()) % 5

    fun formatCompactInr(amount: Long): String {
        return when {
            amount >= 10_000_000L -> String.format(Locale.US, "₹%.2f Cr", amount / 10_000_000.0)
            amount >= 100_000L -> String.format(Locale.US, "₹%.2f L", amount / 100_000.0)
            else -> formatInr(amount)
        }
    }
}
