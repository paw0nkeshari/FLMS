package com.example.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.model.AreaConfig
import com.example.data.model.AttendanceRecord
import com.example.data.model.BranchConfig
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DsaPartner
import com.example.data.model.EmployeeProfile
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.data.model.LoanCatalogItem
import com.example.data.model.SiteVisitLog
import com.example.data.model.UiState
import com.example.data.repository.AttendanceDateRange
import com.example.data.repository.FlmsAdminRepository
import com.example.data.repository.FlmsRepository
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

    private val _attendanceDateRange = MutableStateFlow(AttendanceDateRange.lastDays(30))
    val attendanceDateRange: StateFlow<AttendanceDateRange> = _attendanceDateRange.asStateFlow()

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
                    .catch { err -> emit(UiState.Error(err.localizedMessage ?: "Admin/BM access required")) }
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

    val allAttendance: StateFlow<List<AttendanceRecord>> = combine(
        _attendanceDateRange,
        _branchScope
    ) { range, scope -> range to scope }
        .flatMapLatest { (range, scope) ->
            if (!scope.initialized || (!scope.isGlobal && scope.branchId.isBlank())) {
                flowOf(emptyList())
            } else {
                adminRepository.observeAllAttendance(
                    range = range,
                    branchIdFilter = if (scope.isGlobal) null else scope.branchId
                ).catch { emit(emptyList()) }
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val allSiteVisits: StateFlow<List<SiteVisitLog>> = combine(
        _attendanceDateRange,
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

    val branches: StateFlow<List<BranchConfig>> = flmsRepository.observeBranches()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val areasForBranch: StateFlow<List<AreaConfig>> = _selectedBranchId
        .flatMapLatest { id ->
            if (id.isBlank()) flowOf(emptyList())
            else flmsRepository.observeAreasForBranch(id).catch { emit(emptyList()) }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val loanCatalog: StateFlow<List<LoanCatalogItem>> = flmsRepository.observeLoanCatalog()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    val dsaPartners: StateFlow<List<DsaPartner>> = flmsRepository.observeDsaPartners()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000L), emptyList())

    fun selectBranch(branchId: String) {
        _selectedBranchId.value = branchId
    }

    fun setAttendancePresetDays(days: Int) {
        _attendanceDateRange.value = AttendanceDateRange.lastDays(days)
    }

    fun setAttendancePickerRange(startUtcMillis: Long, endUtcMillis: Long) {
        _attendanceDateRange.value = AttendanceDateRange.fromPickerUtcMillis(startUtcMillis, endUtcMillis)
    }

    fun observeLeadDocuments(leadId: String): Flow<List<LeadDocumentMeta>> =
        adminRepository.observeLeadDocumentsAdmin(leadId).catch { emit(emptyList()) }

    fun observeLeadHistory(leadId: String): Flow<List<LeadHistoryEntry>> =
        adminRepository.observeLeadHistoryAdmin(leadId).catch { emit(emptyList()) }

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
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Failed to review document") }
        }
    }

    fun updateAndReassignLead(
        lead: Lead,
        actorName: String,
        newStatus: LeadStatus,
        newOwner: EmployeeProfile?,
        sanctionedAmount: Long?,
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
                remark = remark
            ).onSuccess {
                _events.tryEmit("Lead ${lead.leadNumber} updated")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update lead")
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
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Failed to save branch") }
        }
    }

    fun upsertArea(branchId: String, name: String, pinCode: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            adminRepository.upsertArea(branchId, null, name, pinCode, true)
                .onSuccess {
                    _events.tryEmit("Area '$name' added")
                    onSuccess()
                }
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Failed to save area") }
        }
    }

    fun upsertLoanCatalogItem(
        productType: String,
        productCategory: String,
        product: String,
        productCode: String,
        purpose: String,
        subPurpose: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            adminRepository.upsertLoanCatalogItem(
                itemId = null,
                productType = productType,
                productCategory = productCategory,
                product = product,
                productCode = productCode,
                purpose = purpose,
                subPurpose = subPurpose
            ).onSuccess {
                _events.tryEmit("Product '$product' added to catalog")
                onSuccess()
            }.onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Failed to save product") }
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
            }.onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Failed to save DSA") }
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
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Admin access required to change roles") }
        }
    }
}
