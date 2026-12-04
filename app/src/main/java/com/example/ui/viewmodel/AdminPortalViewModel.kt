package com.example.ui.viewmodel

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.auth.AdminProvisionResult
import com.example.auth.AuthHelper
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.model.AdminAuditLogEntry
import com.example.data.model.AreaConfig
import com.example.data.model.AuditLogEntry
import com.example.data.model.AuthEventEntry
import com.example.data.model.BranchConfig
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DsaPartner
import com.example.data.model.DynamicFieldDefinition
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
import com.example.data.model.PasswordResetRequest
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldConfigDoc
import com.example.data.model.UiFieldRule
import com.example.data.model.UiState
import com.example.data.repository.AnalyticsDateRange
import com.example.data.repository.FlmsAdminRepository
import com.example.data.repository.FlmsRepository
import com.google.firebase.Timestamp
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class AdminBranchScope(
    val initialized: Boolean = false,
    val isGlobal: Boolean = false,
    val branchId: String = "",
    val branchName: String = ""
)

@OptIn(ExperimentalCoroutinesApi::class)
class AdminPortalViewModel(
    private val adminRepository: FlmsAdminRepository,
    private val flmsRepository: FlmsRepository
) : ViewModel() {

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 16)
    val events = _events.asSharedFlow()

    private val _selectedBranchId = MutableStateFlow("")
    val selectedBranchId: StateFlow<String> = _selectedBranchId.asStateFlow()

    private val _analyticsDateRange = MutableStateFlow(AnalyticsDateRange.lastDays(30))
    val analyticsDateRange: StateFlow<AnalyticsDateRange> = _analyticsDateRange.asStateFlow()

    private val _branchScope = MutableStateFlow(AdminBranchScope())

    fun setBranchScope(isGlobal: Boolean, branchId: String, branchName: String) {
        _branchScope.value = AdminBranchScope(
            initialized = true,
            isGlobal = isGlobal,
            branchId = branchId,
            branchName = branchName
        )
    }

    val allLeadsState: StateFlow<UiState<List<Lead>>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized) {
                flowOf(UiState.Loading)
            } else if (!scope.isGlobal && scope.branchId.isBlank()) {
                flowOf(UiState.Error("Branch assignment missing for your manager profile."))
            } else {
                adminRepository.observeAllTeamLeads(
                    branchIdFilter = if (scope.isGlobal) null else scope.branchId
                )
                    .map<List<Lead>, UiState<List<Lead>>> { UiState.Success(it) }
                    .catch { err -> emit(UiState.Error(FlmsErrorMapper.toUserMessage(err, "Admin or Branch Manager access is required to view team leads."))) }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), UiState.Loading)

    val allUsers: StateFlow<List<EmployeeProfile>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || (!scope.isGlobal && scope.branchId.isBlank())) {
                flowOf(emptyList())
            } else {
                adminRepository.observeAllUsers(
                    branchIdFilter = if (scope.isGlobal) null else scope.branchId
                ).catch { emit(emptyList()) }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val allTasks: StateFlow<List<FieldTask>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || (!scope.isGlobal && scope.branchId.isBlank())) {
                flowOf(emptyList())
            } else {
                adminRepository.observeAllTeamTasks(
                    branchIdFilter = if (scope.isGlobal) null else scope.branchId
                ).catch { emit(emptyList()) }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val allSiteVisits: StateFlow<List<SiteVisitLog>> = combine(
        _analyticsDateRange,
        _branchScope
    ) { range, scope -> range to scope }
        .flatMapLatest { (range, scope) ->
            if (!scope.initialized || (!scope.isGlobal && scope.branchName.isBlank())) {
                flowOf(emptyList())
            } else {
                adminRepository.observeAllSiteVisits(
                    range = range,
                    branchNameFilter = if (scope.isGlobal) null else scope.branchName
                ).catch { emit(emptyList()) }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val passwordResetRequests: StateFlow<List<PasswordResetRequest>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || !scope.isGlobal) flowOf(emptyList())
            else adminRepository.observePasswordResetRequests().catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val auditLogs: StateFlow<List<AdminAuditLogEntry>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || !scope.isGlobal) flowOf(emptyList())
            else adminRepository.observeAuditLogs(100L).catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val enterpriseAuditLogs: StateFlow<List<AuditLogEntry>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || !scope.isGlobal) flowOf(emptyList())
            else adminRepository.observeEnterpriseAuditLogs(100L).catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val authEvents: StateFlow<List<AuthEventEntry>> = _branchScope
        .flatMapLatest { scope ->
            if (!scope.initialized || !scope.isGlobal) flowOf(emptyList())
            else adminRepository.observeAuthEvents(100L).catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val branches: StateFlow<List<BranchConfig>> = flmsRepository.observeBranches()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val areasForBranch: StateFlow<List<AreaConfig>> = _selectedBranchId
        .flatMapLatest { id ->
            if (id.isBlank()) flowOf(emptyList())
            else flmsRepository.observeAreasForBranch(id).catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val geoCountries: StateFlow<List<GeoCountry>> = flmsRepository.observeGeoCountries()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val geoStates: StateFlow<List<GeoState>> = flmsRepository.observeGeoStates()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val geoDistricts: StateFlow<List<GeoDistrict>> = flmsRepository.observeGeoDistricts()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val masterOptions: StateFlow<List<MasterOption>> = flmsRepository.observeMasterOptions()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val uiFieldConfigs: StateFlow<Map<String, UiFieldConfigDoc>> = flmsRepository.observeUiFieldConfigs()
        .catch { emit(emptyMap()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyMap())

    val formSchema: StateFlow<FormSchemaDoc?> = flmsRepository.observeFormSchema()
        .catch { emit(null) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), null)

    val permissionCatalog: StateFlow<Map<String, PermissionCatalogEntry>> = flmsRepository.observePermissionCatalog()
        .catch { emit(emptyMap()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyMap())

    val loanCatalog: StateFlow<List<LoanCatalogItem>> = flmsRepository.observeLoanCatalog()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val dsaPartners: StateFlow<List<DsaPartner>> = flmsRepository.observeDsaPartners()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    fun selectBranch(branchId: String) {
        _selectedBranchId.value = branchId
    }

    fun setAnalyticsPresetDays(days: Int) {
        _analyticsDateRange.value = AnalyticsDateRange.lastDays(days)
    }

    fun setAnalyticsPickerRange(startUtcMillis: Long, endUtcMillis: Long) {
        _analyticsDateRange.value = AnalyticsDateRange.fromPickerUtcMillis(startUtcMillis, endUtcMillis)
    }

    fun observeLeadDocuments(leadId: String): Flow<List<LeadDocumentMeta>> =
        adminRepository.observeLeadDocumentsAdmin(leadId).catch { emit(emptyList()) }

    fun observeLeadHistory(leadId: String): Flow<List<LeadHistoryEntry>> =
        adminRepository.observeLeadHistoryAdmin(leadId).catch { emit(emptyList()) }

    fun observeRolePermissions(roleCode: String): Flow<Map<String, com.example.data.model.PermissionActionEntry>> =
        flmsRepository.observeRolePermissions(roleCode).catch { emit(emptyMap()) }

    fun reviewDocument(
        lead: Lead,
        doc: LeadDocumentMeta,
        reviewerName: String,
        status: DocVerificationStatus,
        reason: String
    ) {
        viewModelScope.launch {
            adminRepository.reviewLeadDocument(lead, doc, reviewerName, status, reason)
                .onSuccess { _events.tryEmit("${doc.docType} marked ${status.label}") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to review document")) }
        }
    }

    fun updateAndReassignLead(
        lead: Lead,
        actorName: String,
        newStatus: LeadStatus,
        newOwner: EmployeeProfile?,
        sanctionedAmount: Long?,
        markDisbursed: Boolean = false,
        remark: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.adminUpdateAndReassignLead(
                lead = lead,
                actorName = actorName,
                newStatus = newStatus,
                newOwner = newOwner,
                sanctionedAmount = sanctionedAmount,
                markDisbursed = markDisbursed,
                remark = remark
            ).onSuccess {
                _events.tryEmit("Lead ${lead.leadNumber} updated")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update lead"))
            }
        }
    }

    fun createOrAssignTeamTask(
        assignee: EmployeeProfile,
        assignerName: String,
        title: String,
        description: String,
        taskType: TaskType,
        priority: TaskPriority,
        dueTimestamp: Timestamp,
        dueLabel: String,
        lead: Lead? = null,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.createOrAssignTeamTask(
                assignee = assignee,
                assignerName = assignerName,
                title = title,
                description = description,
                taskType = taskType,
                priority = priority,
                dueTimestamp = dueTimestamp,
                dueLabel = dueLabel,
                lead = lead
            ).onSuccess {
                _events.tryEmit("Task assigned to ${assignee.name}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to assign task"))
            }
        }
    }

    fun updateTeamTask(
        task: FieldTask,
        actorName: String,
        newStatus: TaskProgressStatus,
        newPriority: TaskPriority,
        newAssignee: EmployeeProfile?,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.updateTeamTask(task, actorName, newStatus, newPriority, newAssignee)
                .onSuccess {
                    _events.tryEmit("Task updated (${newStatus.label})")
                    onSuccess()
                }
                .onFailure { err ->
                    _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update task"))
                }
        }
    }

    fun provisionEmployeeAccount(
        context: Context,
        adminUid: String,
        adminName: String,
        loginId: String,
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
        temporaryPassword: String = "",
        onResult: (Result<AdminProvisionResult>) -> Unit
    ) {
        viewModelScope.launch {
            val err = IllegalStateException("Client-side account provisioning is disabled on mobile. Use the Web Admin Control Panel on an authorized Admin workstation.")
            _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Provisioning disabled"))
            onResult(Result.failure(err))
        }
    }

    fun resolvePasswordResetRequest(
        req: PasswordResetRequest,
        actorName: String,
        newStatus: String,
        resolutionNote: String
    ) {
        viewModelScope.launch {
            adminRepository.resolvePasswordResetRequest(req, actorName, newStatus, resolutionNote)
                .onSuccess { _events.tryEmit("Reset request ${newStatus.lowercase()} for ${req.loginId}") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update reset request")) }
        }
    }

    fun toggleEmployeeStatus(
        user: EmployeeProfile,
        newStatus: String,
        actorName: String,
        reason: String
    ) {
        viewModelScope.launch {
            adminRepository.toggleEmployeeStatus(user, newStatus, actorName, reason)
                .onSuccess { _events.tryEmit("${user.name} marked $newStatus") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to change employee status")) }
        }
    }

    fun grantOrRevokeAdminPrivilege(
        user: EmployeeProfile,
        makeAdmin: Boolean,
        actorName: String,
        reason: String
    ) {
        viewModelScope.launch {
            adminRepository.grantOrRevokeAdminPrivilege(user, makeAdmin, actorName, reason)
                .onSuccess {
                    _events.tryEmit(if (makeAdmin) "Granted Admin access to ${user.name}" else "Revoked Admin access from ${user.name}")
                }
                .onFailure { err ->
                    _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update Admin access"))
                }
        }
    }

    fun upsertBranch(name: String, code: String, city: String, state: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertBranch(null, name, code, city, state, true)
                .onSuccess {
                    _events.tryEmit("Branch '$name' saved")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save branch")) }
        }
    }

    fun upsertArea(branchId: String, name: String, pinCode: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertArea(branchId, null, name, pinCode, true)
                .onSuccess {
                    _events.tryEmit("Area '$name' added")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save area")) }
        }
    }

    fun upsertGeoCountry(name: String, code: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertGeoCountry(null, name, code, true)
                .onSuccess {
                    _events.tryEmit("Country '$name' saved")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save country")) }
        }
    }

    fun upsertGeoState(countryId: String, name: String, code: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertGeoState(null, countryId, name, code, true)
                .onSuccess {
                    _events.tryEmit("State '$name' saved")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save state")) }
        }
    }

    fun upsertGeoDistrict(stateId: String, stateName: String, name: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertGeoDistrict(null, stateId, stateName, name, true)
                .onSuccess {
                    _events.tryEmit("District '$name' saved")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save district")) }
        }
    }

    fun upsertMasterOption(optionType: String, code: String, label: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertMasterOption(null, optionType, code, label, 0L, true)
                .onSuccess {
                    _events.tryEmit("Master option '$label' saved")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save master option")) }
        }
    }

    fun upsertUiFieldRule(
        targetType: String,
        targetId: String,
        fieldKey: String,
        rule: UiFieldRule,
        onSuccess: () -> Unit = {}
    ) {
        val docId = "${targetType.trim().uppercase()}_${if (targetType.equals("ROLE", true)) targetId.trim().uppercase() else targetId.trim()}"
        val currentMap = uiFieldConfigs.value[docId]?.fields.orEmpty().toMutableMap()
        currentMap[fieldKey] = rule
        viewModelScope.launch {
            adminRepository.upsertUiFieldConfig(targetType, targetId, currentMap)
                .onSuccess {
                    _events.tryEmit("UI rule updated for $fieldKey")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update UI field rule")) }
        }
    }

    fun saveFormSchema(
        fields: List<DynamicFieldDefinition>,
        schemaVersion: Int,
        actorName: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.upsertFormSchema(fields, schemaVersion, actorName)
                .onSuccess {
                    _events.tryEmit("Dynamic form schema v$schemaVersion published")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to publish form schema")) }
        }
    }

    fun toggleFeatureKillSwitch(permKey: String, enabled: Boolean, actorName: String) {
        viewModelScope.launch {
            adminRepository.setFeatureKillSwitch(permKey, enabled, actorName)
                .onSuccess { _events.tryEmit("$permKey ${if (enabled) "enabled" else "disabled"} globally") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update feature toggle")) }
        }
    }

    fun setRolePermission(roleCode: String, permKey: String, allow: Boolean, actorName: String) {
        viewModelScope.launch {
            adminRepository.setRolePermission(roleCode, permKey, allow, actorName)
                .onSuccess { _events.tryEmit("$roleCode -> $permKey set to ${if (allow) "ALLOW" else "DENY"}") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update role permission")) }
        }
    }

    fun runLegacyLeadMigration(actorName: String, onDone: (Int) -> Unit = {}) {
        val leads = (allLeadsState.value as? UiState.Success)?.data ?: return
        viewModelScope.launch {
            adminRepository.runSafeLegacyLeadStatusMigration(leads, actorName)
                .onSuccess { count ->
                    _events.tryEmit(if (count == 0) "All leads already use 4 canonical statuses" else "Migrated $count legacy leads cleanly")
                    onDone(count)
                }
                .onFailure { err ->
                    _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Migration failed"))
                }
        }
    }

    fun upsertLoanCatalogItem(
        productType: String,
        productCategory: String,
        product: String,
        productCode: String,
        purpose: String,
        subPurpose: String,
        itemId: String? = null,
        scheme: String = "",
        minLoanAmount: Long = 10_000L,
        maxLoanAmount: Long = 500_000_000L,
        minInterestRate: Double = 6.0,
        maxInterestRate: Double = 36.0,
        minTenureMonths: Int = 6,
        maxTenureMonths: Int = 360,
        displayOrder: Int = 0,
        applicableRoles: List<String> = emptyList(),
        applicableBranches: List<String> = emptyList(),
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.upsertLoanCatalogItem(
                itemId = itemId,
                productType = productType,
                productCategory = productCategory,
                product = product,
                productCode = productCode,
                purpose = purpose,
                subPurpose = subPurpose,
                scheme = scheme,
                minLoanAmount = minLoanAmount,
                maxLoanAmount = maxLoanAmount,
                minInterestRate = minInterestRate,
                maxInterestRate = maxInterestRate,
                minTenureMonths = minTenureMonths,
                maxTenureMonths = maxTenureMonths,
                displayOrder = displayOrder,
                applicableRoles = applicableRoles,
                applicableBranches = applicableBranches
            ).onSuccess {
                _events.tryEmit("Product '$product' saved to catalog")
                onSuccess()
            }.onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save product")) }
        }
    }

    fun upsertDsaPartner(
        dsaCode: String,
        name: String,
        mobile: String,
        branchId: String,
        branchName: String,
        commissionPercent: Double,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.upsertDsaPartner(
                dsaId = null,
                dsaCode = dsaCode,
                name = name,
                mobile = mobile,
                branchId = branchId,
                branchName = branchName,
                commissionRatePercent = commissionPercent
            ).onSuccess {
                _events.tryEmit("DSA '$dsaCode' saved")
                onSuccess()
            }.onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to save DSA")) }
        }
    }

    fun updateUserRoleAndTarget(
        user: EmployeeProfile,
        newRole: String,
        monthlyTarget: Long,
        volumeTarget: Long,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.updateUserRoleAndTarget(user, newRole, monthlyTarget, volumeTarget)
                .onSuccess {
                    _events.tryEmit("${user.name} updated ($newRole)")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Admin access required to change roles")) }
        }
    }
}
