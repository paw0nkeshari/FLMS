package com.example.data.model

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.Exclude
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp
import java.util.Locale
import kotlin.math.abs

/**
 * Strictly ONLY 4 standardized Lead Statuses across Android, Staff Web, Admin Panel, and Firestore Rules.
 */
enum class LeadStatus(val code: String, val label: String) {
    OPEN("OPEN", "Open Lead"),
    PENDING("PENDING", "Pending Lead"),
    APPROVED("APPROVED", "Approved Lead"),
    REJECTED("REJECTED", "Rejected Lead");

    companion object {
        private val legacyCodes = setOf("NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "DISBURSED")

        fun isLegacyStatus(raw: String?): Boolean {
            val upper = raw?.trim()?.uppercase(Locale.US).orEmpty()
            return upper.isEmpty() || upper in legacyCodes || upper !in entries.map { it.code }
        }

        fun fromCode(raw: String?): LeadStatus {
            return when (raw?.trim()?.uppercase(Locale.US)) {
                "OPEN", "NEW" -> OPEN
                "PENDING", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING" -> PENDING
                "APPROVED", "DISBURSED" -> APPROVED
                "REJECTED" -> REJECTED
                else -> OPEN
            }
        }
    }
}

enum class TaskType(val code: String, val label: String) {
    CALL("CALL", "Call"),
    DOCS("DOCS", "Docs"),
    VISIT("VISIT", "Visit"),
    KYC("KYC", "KYC"),
    SYNC("SYNC", "Sync"),
    GENERAL("GENERAL", "General");

    companion object {
        fun fromCode(raw: String?): TaskType =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: CALL
    }
}

enum class TaskPriority(val code: String, val label: String) {
    LOW("LOW", "Low"),
    MEDIUM("MEDIUM", "Medium"),
    HIGH("HIGH", "High"),
    URGENT("URGENT", "Urgent");

    companion object {
        fun fromCode(raw: String?): TaskPriority =
            entries.firstOrNull { it.code.equals(raw, ignoreCase = true) } ?: MEDIUM
    }
}

enum class TaskProgressStatus(val code: String, val label: String) {
    OPEN("OPEN", "Open"),
    IN_PROGRESS("IN_PROGRESS", "In Progress"),
    COMPLETED("COMPLETED", "Completed");

    companion object {
        fun fromCode(raw: String?, completedFallback: Boolean = false): TaskProgressStatus {
            val found = entries.firstOrNull { it.code.equals(raw, ignoreCase = true) }
            if (found != null) return found
            return if (completedFallback) COMPLETED else OPEN
        }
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
    val contactEmail: String = "",
    val mobile: String = "",
    val role: String = "RM",
    val designation: String = "Relationship Manager",
    val department: String = "",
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
    val loginId: String = "",
    val authLinkedPassword: Boolean = false,
    val mustChangePassword: Boolean = false,
    val tempPasswordUsed: Boolean = false,
    val tempPasswordExpiresAt: Timestamp? = null,
    val passwordUpdatedAt: Timestamp? = null,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
) {
    @get:Exclude
    val isActive: Boolean
        get() = !status.equals("INACTIVE", ignoreCase = true) &&
            !status.equals("ARCHIVED", ignoreCase = true) &&
            !archived

    @get:Exclude
    val isManagerOrAdmin: Boolean
        get() = role.uppercase(Locale.US) in setOf("BM", "CPA", "COO", "CEO", "ADMIN")

    @get:Exclude
    val isGlobalScopeRole: Boolean
        get() = role.uppercase(Locale.US) in setOf("COO", "CEO", "ADMIN")

    @get:Exclude
    val isTempPasswordExpired: Boolean
        get() = mustChangePassword && tempPasswordExpiresAt != null &&
            (tempPasswordExpiresAt.toDate().time < System.currentTimeMillis())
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

@Keep
@IgnoreExtraProperties
data class BranchPermissionsDoc(
    @DocumentId val id: String = "",
    val branchId: String = "",
    val overrides: Map<String, PermissionActionEntry> = emptyMap()
)

data class EffectivePermissions(
    val isAdmin: Boolean = false,
    val isPortalEligible: Boolean = false,
    val isGlobalScope: Boolean = false,
    val canViewDashboard: Boolean = true,
    val canViewLeads: Boolean = true,
    val canCreateLead: Boolean = true,
    val canEditLead: Boolean = true,
    val canReassignLead: Boolean = false,
    val canDeleteLead: Boolean = false,
    val canUploadKyc: Boolean = true,
    val canReviewKyc: Boolean = false,
    val canUnmaskPan: Boolean = false,
    val canViewTasks: Boolean = true,
    val canCreateTask: Boolean = true,
    val canEditTask: Boolean = true,
    val canAssignTask: Boolean = false,
    val canManageTasks: Boolean = false,
    val canUseCalculators: Boolean = true,
    val canViewReports: Boolean = false,
    val canExportReports: Boolean = false,
    val canManageBranches: Boolean = false,
    val canManageGeo: Boolean = false,
    val canManageDsa: Boolean = false,
    val canManageEmployees: Boolean = false,
    val canManageProducts: Boolean = false,
    val canManagePermissions: Boolean = false,
    val canManageAdmins: Boolean = false,
    val canViewAudit: Boolean = false,
    val canManageSettings: Boolean = false
)

object MasterDataValidator {
    fun normalizeSlug(raw: String): String =
        raw.trim()
            .lowercase(Locale.US)
            .replace(Regex("[^a-z0-9]+"), "_")
            .trim('_')

    fun validateGeoCountry(name: String, code: String): String? {
        val cleanName = name.trim()
        val cleanCode = code.trim().uppercase(Locale.US)
        if (cleanName.length !in 2..100) return "Country name must be between 2 and 100 characters."
        if (cleanCode.length !in 2..16 || !Regex("^[A-Z0-9_-]{2,16}$").matches(cleanCode)) {
            return "Country code must be 2 to 16 alphanumeric characters (e.g. IN, US)."
        }
        return null
    }

    fun validateGeoState(countryId: String, name: String, code: String): String? {
        val cleanCountry = countryId.trim()
        val cleanName = name.trim()
        val cleanCode = code.trim().uppercase(Locale.US)
        if (cleanCountry.length !in 2..80) return "Select an active parent Country."
        if (cleanName.length !in 2..100) return "State name must be between 2 and 100 characters."
        if (cleanCode.length !in 1..20 || !Regex("^[A-Z0-9_-]{1,20}$").matches(cleanCode)) {
            return "State code must be 1 to 20 alphanumeric characters (e.g. MH, RJ)."
        }
        return null
    }

    fun validateGeoDistrict(stateId: String, name: String): String? {
        val cleanState = stateId.trim()
        val cleanName = name.trim()
        if (cleanState.length !in 2..80) return "Select an active parent State first."
        if (cleanName.length !in 2..100) return "District name must be between 2 and 100 characters."
        return null
    }

    fun validateDsaPartner(
        dsaCode: String,
        name: String,
        mobile: String,
        branchId: String,
        commissionPercent: Double
    ): String? {
        val cleanCode = dsaCode.trim().uppercase(Locale.US)
        val cleanName = name.trim()
        val digitsMobile = mobile.filter { it.isDigit() }
        val cleanBranchId = branchId.trim()
        if (cleanCode.length !in 2..32 || !Regex("^[A-Z0-9_-]{2,32}$").matches(cleanCode)) {
            return "DSA code must be 2 to 32 characters (letters, digits, - or _)."
        }
        if (cleanName.length !in 2..120) return "DSA partner name must be at least 2 characters."
        if (digitsMobile.length !in 10..15) return "Enter a valid 10 to 15 digit mobile number."
        if (cleanBranchId.length !in 2..80) return "Select an active branch for this DSA partner."
        if (commissionPercent.isNaN() || commissionPercent < 0.0 || commissionPercent > 20.0) {
            return "Commission rate must be between 0% and 20%."
        }
        return null
    }

    fun validateBranch(name: String, code: String, city: String, state: String): String? {
        if (name.trim().length !in 2..120) return "Branch name must be at least 2 characters."
        if (code.trim().length !in 2..24) return "Branch code must be 2 to 24 characters."
        if (city.trim().length !in 2..80) return "City must be at least 2 characters."
        if (state.trim().length !in 2..80) return "State must be at least 2 characters."
        return null
    }
}

object PermissionResolver {
    fun isAllowed(
        role: String,
        isAdmin: Boolean,
        catalog: Map<String, PermissionCatalogEntry>,
        rolePerms: Map<String, PermissionActionEntry>,
        userOverrides: Map<String, PermissionActionEntry>,
        permKey: String,
        action: String,
        defaultAllow: Boolean,
        branchOverrides: Map<String, PermissionActionEntry> = emptyMap()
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
        val brOv = branchOverrides[permKey]
        if (brOv != null) {
            return brOv.effect.equals("ALLOW", ignoreCase = true) && (brOv.actions[action] ?: true)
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
        userOverrides: Map<String, PermissionActionEntry>,
        branchOverrides: Map<String, PermissionActionEntry> = emptyMap()
    ): EffectivePermissions {
        val role = (profile?.role ?: if (backendAdminOrPortalOk) "ADMIN" else "RM").uppercase(Locale.US)
        val isAdmin = role == "ADMIN" || (profile == null && backendAdminOrPortalOk)
        val isExecOrMgr = isAdmin || role in setOf("BM", "CPA", "COO", "CEO", "ADMIN")
        val isGlobal = isAdmin || role in setOf("COO", "CEO", "ADMIN")
        return EffectivePermissions(
            isAdmin = isAdmin,
            isPortalEligible = isExecOrMgr,
            isGlobalScope = isGlobal,
            canViewDashboard = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "dashboard.view", "view", true, branchOverrides),
            canViewLeads = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.view", "view", true, branchOverrides),
            canCreateLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.create", "create", true, branchOverrides),
            canEditLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.edit", "edit", true, branchOverrides),
            canReassignLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.reassign", "edit", isExecOrMgr && role != "CPA", branchOverrides),
            canDeleteLead = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "leads.delete", "delete", isAdmin, branchOverrides),
            canUploadKyc = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.upload", "create", true, branchOverrides),
            canReviewKyc = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.review", "approve", isExecOrMgr, branchOverrides),
            canUnmaskPan = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "kyc.pan_unmask", "view", isExecOrMgr, branchOverrides),
            canViewTasks = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "tasks.view", "view", true, branchOverrides),
            canCreateTask = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "tasks.create", "create", true, branchOverrides),
            canEditTask = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "tasks.edit", "edit", true, branchOverrides),
            canAssignTask = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "tasks.assign", "edit", isExecOrMgr && role != "CPA", branchOverrides),
            canManageTasks = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "tasks.manage", "edit", isExecOrMgr, branchOverrides),
            canUseCalculators = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "calculators.use", "view", true, branchOverrides),
            canViewReports = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "reports.view", "view", isExecOrMgr, branchOverrides),
            canExportReports = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "reports.export", "export", isExecOrMgr && role != "CPA", branchOverrides),
            canManageBranches = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "branches.manage", "edit", isAdmin, branchOverrides),
            canManageGeo = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "geo.manage", "edit", isAdmin, branchOverrides),
            canManageDsa = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "dsa.manage", "edit", isAdmin, branchOverrides),
            canManageEmployees = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "employees.manage", "edit", isAdmin, branchOverrides),
            canManageProducts = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "products.manage", "edit", isAdmin, branchOverrides),
            canManagePermissions = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "permissions.manage", "edit", isAdmin, branchOverrides),
            canManageAdmins = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "admins.manage", "edit", isAdmin, branchOverrides),
            canViewAudit = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "audit.view", "view", isGlobal, branchOverrides),
            canManageSettings = isAllowed(role, isAdmin, catalog, rolePerms, userOverrides, "settings.manage", "edit", isAdmin, branchOverrides)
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
    val archived: Boolean = false,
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
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class GeoCountry(
    @DocumentId val id: String = "",
    val name: String = "",
    val code: String = "IN",
    val active: Boolean = true,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class GeoState(
    @DocumentId val id: String = "",
    val countryId: String = "country_in",
    val name: String = "",
    val code: String = "",
    val active: Boolean = true,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class GeoDistrict(
    @DocumentId val id: String = "",
    val stateId: String = "",
    val stateName: String = "",
    val name: String = "",
    val active: Boolean = true,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class MasterOption(
    @DocumentId val id: String = "",
    val optionType: String = "",
    val code: String = "",
    val label: String = "",
    val sortOrder: Long = 0L,
    val active: Boolean = true,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class UiFieldRule(
    val visible: Boolean = true,
    val required: Boolean = false,
    val editable: Boolean = true
)

@Keep
@IgnoreExtraProperties
data class UiFieldConfigDoc(
    @DocumentId val id: String = "",
    val targetType: String = "ROLE", // ROLE, BRANCH, EMPLOYEE
    val targetId: String = "",
    val fields: Map<String, UiFieldRule> = emptyMap(),
    @ServerTimestamp val updatedAt: Timestamp? = null
)

data class UiFieldCatalogItem(
    val key: String,
    val label: String,
    val defaultVisible: Boolean = true,
    val defaultRequired: Boolean = false,
    val defaultEditable: Boolean = true
)

object UiFieldCatalog {
    val items = listOf(
        UiFieldCatalogItem("lead.customerName", "Customer / Entity Name", defaultVisible = true, defaultRequired = true, defaultEditable = true),
        UiFieldCatalogItem("lead.mobile", "Mobile Number", defaultVisible = true, defaultRequired = true, defaultEditable = true),
        UiFieldCatalogItem("lead.panNumber", "PAN Number", defaultVisible = true, defaultRequired = false, defaultEditable = true),
        UiFieldCatalogItem("lead.dsaId", "DSA Referral ID", defaultVisible = true, defaultRequired = false, defaultEditable = true),
        UiFieldCatalogItem("lead.incorporationDate", "Incorporation Date", defaultVisible = true, defaultRequired = false, defaultEditable = true),
        UiFieldCatalogItem("lead.geography", "State / District / PIN", defaultVisible = true, defaultRequired = true, defaultEditable = true),
        UiFieldCatalogItem("lead.loanAmount", "Loan Amount (INR)", defaultVisible = true, defaultRequired = true, defaultEditable = true),
        UiFieldCatalogItem("lead.sanctionedDisbursed", "Sanctioned & Disbursed Amount", defaultVisible = true, defaultRequired = false, defaultEditable = true),
        UiFieldCatalogItem("kyc.panUnmaskSection", "PAN Unmask Section", defaultVisible = true, defaultRequired = false, defaultEditable = true),
        UiFieldCatalogItem("tasks.assignSection", "Task Assignment Panel", defaultVisible = true, defaultRequired = false, defaultEditable = true)
    )

    val byKey: Map<String, UiFieldCatalogItem> = items.associateBy { it.key }
}

/**
 * Resolves UI field visibility/requirement/editability with precedence:
 * Employee (EMP_{uid}) > Branch (BRANCH_{branchId}) > Role (ROLE_{role}) > Catalog Default.
 */
object UiFieldEvaluator {
    fun resolveField(
        fieldKey: String,
        role: String,
        branchId: String,
        uid: String,
        configsById: Map<String, UiFieldConfigDoc>
    ): UiFieldRule {
        val cat = UiFieldCatalog.byKey[fieldKey]
            ?: UiFieldCatalogItem(fieldKey, fieldKey, defaultVisible = true, defaultRequired = false, defaultEditable = true)
        val normRole = role.trim().uppercase(Locale.US)
        val empDoc = uid.takeIf { it.isNotBlank() }?.let { configsById["EMP_$it"] }
        val branchDoc = branchId.takeIf { it.isNotBlank() }?.let { configsById["BRANCH_$it"] }
        val roleDoc = normRole.takeIf { it.isNotBlank() }?.let { configsById["ROLE_$it"] }

        val rule = empDoc?.fields?.get(fieldKey)
            ?: branchDoc?.fields?.get(fieldKey)
            ?: roleDoc?.fields?.get(fieldKey)
            ?: UiFieldRule(
                visible = cat.defaultVisible,
                required = cat.defaultRequired,
                editable = cat.defaultEditable
            )
        return if (!rule.visible) rule.copy(required = false) else rule
    }
}

@Keep
@IgnoreExtraProperties
data class DynamicFieldDefinition(
    val key: String = "",
    val label: String = "",
    val fieldType: String = "TEXT", // TEXT, NUMBER, DATE, MOBILE, EMAIL, DROPDOWN, MULTI_SELECT, CHECKBOX, RADIO, TEXTAREA, FILE, PHOTO, GPS, READONLY
    val section: String = "STEP_1", // STEP_1, STEP_2, STEP_3, STEP_4
    val order: Int = 100,
    val visible: Boolean = true,
    val required: Boolean = false,
    val editable: Boolean = true,
    val placeholder: String = "",
    val helpText: String = "",
    val defaultValue: String = "",
    val minLength: Int? = null,
    val maxLength: Int? = null,
    val minNumber: Double? = null,
    val maxNumber: Double? = null,
    val regexPattern: String = "",
    val options: List<String> = emptyList(),
    val dependsOnField: String = "",
    val equalsValue: String = "",
    val androidVisible: Boolean = true,
    val webVisible: Boolean = true,
    val applicableRoles: List<String> = emptyList(),
    val active: Boolean = true
)

@Keep
@IgnoreExtraProperties
data class FormSchemaDoc(
    @DocumentId val id: String = "FORM_SCHEMA",
    val schemaVersion: Int = 1,
    val fields: List<DynamicFieldDefinition> = emptyList(),
    @ServerTimestamp val updatedAt: Timestamp? = null
)

object DynamicFormEvaluator {
    fun isFieldVisible(
        def: DynamicFieldDefinition,
        role: String,
        allValues: Map<String, String>,
        platform: String = "ANDROID"
    ): Boolean {
        if (!def.active || !def.visible) return false
        if (platform.equals("ANDROID", ignoreCase = true) && !def.androidVisible) return false
        if (platform.equals("WEB", ignoreCase = true) && !def.webVisible) return false
        if (def.applicableRoles.isNotEmpty() &&
            def.applicableRoles.none { it.equals(role, ignoreCase = true) }
        ) {
            return false
        }
        if (def.dependsOnField.isNotBlank()) {
            val depVal = allValues[def.dependsOnField].orEmpty().trim()
            if (def.equalsValue.isNotBlank() && !depVal.equals(def.equalsValue.trim(), ignoreCase = true)) {
                return false
            }
            if (def.equalsValue.isBlank() && depVal.isBlank()) {
                return false
            }
        }
        return true
    }

    fun validateFieldValue(def: DynamicFieldDefinition, rawValue: String?): String? {
        val value = rawValue.orEmpty().trim()
        val label = def.label.ifBlank { def.key }
        if (def.required) {
            if (def.fieldType.equals("CHECKBOX", ignoreCase = true)) {
                if (!value.equals("true", ignoreCase = true) && !value.equals("yes", ignoreCase = true)) {
                    return "$label must be checked."
                }
            } else if (value.isBlank()) {
                return "$label is required."
            }
        }
        if (value.isBlank()) return null

        def.minLength?.let { minLen ->
            if (minLen > 0 && value.length < minLen) {
                return "$label must be at least $minLen characters."
            }
        }
        def.maxLength?.let { maxLen ->
            if (maxLen > 0 && value.length > maxLen) {
                return "$label cannot exceed $maxLen characters."
            }
        }

        when (def.fieldType.uppercase(Locale.US)) {
            "NUMBER" -> {
                val num = value.toDoubleOrNull()
                    ?: return "$label must be a valid number."
                def.minNumber?.let { if (num < it) return "$label must be at least ${it.toLong()}." }
                def.maxNumber?.let { if (num > it) return "$label must be at most ${it.toLong()}." }
            }
            "MOBILE" -> {
                val digits = value.filter { it.isDigit() }
                if (digits.length != 10) return "$label must be a valid 10-digit mobile number."
            }
            "EMAIL" -> {
                if (!Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(value)) {
                    return "$label must be a valid email address."
                }
            }
        }

        if (def.regexPattern.isNotBlank()) {
            val regex = runCatching { Regex(def.regexPattern) }.getOrNull()
            if (regex != null && !regex.matches(value)) {
                return "$label format is invalid."
            }
        }
        return null
    }
}

@Keep
@IgnoreExtraProperties
data class LoanCatalogItem(
    @DocumentId val id: String = "",
    val productType: String = "",
    val productCategory: String = "",
    val product: String = "",
    val scheme: String = "",
    val productCode: String = "",
    val purpose: String = "",
    val subPurpose: String = "",
    val minLoanAmount: Long = 10_000L,
    val maxLoanAmount: Long = 500_000_000L,
    val minInterestRate: Double = 6.0,
    val maxInterestRate: Double = 36.0,
    val minTenureMonths: Int = 6,
    val maxTenureMonths: Int = 360,
    val displayOrder: Int = 0,
    val applicableRoles: List<String> = emptyList(),
    val applicableBranches: List<String> = emptyList(),
    val active: Boolean = true,
    val archived: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null
) {
    @get:Exclude
    val safeMinAmount: Long
        get() = minLoanAmount.coerceAtLeast(10_000L)

    @get:Exclude
    val safeMaxAmount: Long
        get() = maxLoanAmount.coerceAtLeast(safeMinAmount)

    fun isApplicableTo(role: String, branchId: String): Boolean {
        val roleOk = applicableRoles.isEmpty() || applicableRoles.any { it.equals(role, ignoreCase = true) }
        val branchOk = applicableBranches.isEmpty() || branchId.isBlank() || applicableBranches.any { it == branchId }
        return roleOk && branchOk
    }

    fun validateAmount(amount: Long): String? {
        if (amount < safeMinAmount) {
            return "${product.ifBlank { "Selected product" }} requires minimum amount ₹${FlmsFormatters.formatIndianNumber(safeMinAmount)}."
        }
        if (amount > safeMaxAmount) {
            return "${product.ifBlank { "Selected product" }} allows maximum amount ₹${FlmsFormatters.formatIndianNumber(safeMaxAmount)}."
        }
        return null
    }
}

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
    val archived: Boolean = false,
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
    val scheme: String = "",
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
    val status: String = LeadStatus.OPEN.code,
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
    val rejectedAt: Timestamp? = null,
    val mediaRetentionStatus: String = "",
    val mediaDeleteAfter: Timestamp? = null,
    val rejectedBy: String = "",
    val rejectionReason: String = "",
    val operationId: String = "",
    val legalHold: Boolean = false,
    val legalHoldReason: String = "",
    val appealActive: Boolean = false,
    val customFields: Map<String, Any?> = emptyMap(),
    val syncStatus: String = "SYNCED",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
) {
    @get:Exclude
    val standardizedStatus: LeadStatus
        get() = LeadStatus.fromCode(status)

    @get:Exclude
    val isDisbursed: Boolean
        get() = (disbursedAmount ?: 0L) > 0L || disbursedAt != null
}

data class LeadMigrationCandidate(
    val leadId: String,
    val leadNumber: String,
    val customerName: String,
    val currentStatus: String,
    val targetStatus: LeadStatus
)

data class LeadMigrationPreview(
    val totalScanned: Int,
    val legacyCount: Int,
    val countByCurrentStatus: Map<String, Int>,
    val countByTargetStatus: Map<LeadStatus, Int>,
    val candidates: List<LeadMigrationCandidate>
)

fun buildLeadMigrationPreview(leads: List<Lead>): LeadMigrationPreview {
    val candidates = leads.mapNotNull { lead ->
        if (!LeadStatus.isLegacyStatus(lead.status)) return@mapNotNull null
        LeadMigrationCandidate(
            leadId = lead.id,
            leadNumber = lead.leadNumber.ifBlank { lead.id.take(8) },
            customerName = lead.customerName,
            currentStatus = lead.status.ifBlank { "BLANK" },
            targetStatus = LeadStatus.fromCode(lead.status)
        )
    }
    val byCurrent = candidates.groupingBy { it.currentStatus }.eachCount()
    val byTarget = candidates.groupingBy { it.targetStatus }.eachCount()
    return LeadMigrationPreview(
        totalScanned = leads.size,
        legacyCount = candidates.size,
        countByCurrentStatus = byCurrent,
        countByTargetStatus = byTarget,
        candidates = candidates
    )
}

@Keep
@IgnoreExtraProperties
data class LeadHistoryEntry(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val type: String = "STATUS_CHANGE",
    val status: String = LeadStatus.OPEN.code,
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
    val mediaStatus: String = "ACTIVE",
    val deletedAt: Timestamp? = null,
    val deletionOperationId: String = "",
    val deletionError: String = "",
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
    val ownerName: String = "",
    val branchId: String = "",
    val branchName: String = "",
    val assignedByUid: String = "",
    val assignedByName: String = "",
    val leadId: String = "",
    val leadNumber: String = "",
    val customerName: String = "",
    val title: String = "",
    val description: String = "",
    val notes: String = "",
    val taskType: String = TaskType.CALL.code,
    val priority: String = TaskPriority.MEDIUM.code,
    val status: String = TaskProgressStatus.OPEN.code,
    val dueAt: Timestamp? = null,
    val dueLabel: String = "",
    val snoozedUntil: Timestamp? = null,
    val completed: Boolean = false,
    val completedAt: Timestamp? = null,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null
) {
    @get:Exclude
    val resolvedStatus: TaskProgressStatus
        get() = TaskProgressStatus.fromCode(status, completed)

    fun isOverdue(nowMillis: Long = System.currentTimeMillis()): Boolean {
        if (completed || resolvedStatus == TaskProgressStatus.COMPLETED) return false
        val dueMs = dueAt?.toDate()?.time ?: return false
        return dueMs < nowMillis
    }
}

@Keep
@IgnoreExtraProperties
data class TaskHistoryEntry(
    @DocumentId val id: String = "",
    val actorId: String = "",
    val actorName: String = "",
    val action: String = "",
    val note: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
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

@Keep
@IgnoreExtraProperties
data class PasswordResetRequest(
    @DocumentId val id: String = "",
    val loginId: String = "",
    val employeeName: String = "",
    val contactNote: String = "",
    val status: String = "PENDING",
    val portal: String = "ANDROID",
    val resolvedByUid: String = "",
    val resolvedByName: String = "",
    val resolutionNote: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val resolvedAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class AdminAuditLogEntry(
    @DocumentId val id: String = "",
    val actorUid: String = "",
    val actorName: String = "",
    val targetType: String = "",
    val targetId: String = "",
    val action: String = "",
    val reason: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class AuditLogEntry(
    @DocumentId val id: String = "",
    val userId: String = "",
    val actionDescription: String = "",
    val actorName: String = "",
    val portal: String = "ANDROID",
    val category: String = "SYSTEM",
    val action: String = "",
    val targetType: String = "",
    val targetId: String = "",
    @ServerTimestamp val timestamp: Timestamp? = null
)

@Keep
@IgnoreExtraProperties
data class AuthEventEntry(
    @DocumentId val id: String = "",
    val uid: String = "",
    val email: String = "",
    val loginId: String = "",
    val portal: String = "ANDROID",
    val outcome: String = "",
    val detail: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null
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
