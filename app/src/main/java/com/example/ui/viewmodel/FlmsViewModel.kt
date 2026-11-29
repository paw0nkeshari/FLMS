package com.example.ui.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.PendingFormEntity
import com.example.data.model.AreaConfig
import com.example.data.model.AttendanceRecord
import com.example.data.model.BranchConfig
import com.example.data.model.DsaPartner
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.EffectivePermissions
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FlmsAlert
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.data.model.LoanCatalogItem
import com.example.data.model.PermissionActionEntry
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.PermissionResolver
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskType
import com.example.data.model.UiState
import com.example.data.network.ConnectivityObserver
import com.example.data.preferences.UserPreferencesRepository
import com.example.data.repository.FlmsFieldOpsRepository
import com.example.data.repository.FlmsRepository
import com.example.data.repository.PendingDocumentDraft
import com.google.firebase.Timestamp
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CancellationException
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
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class OsNotificationPayload(
    val id: Int,
    val title: String,
    val message: String,
    val isOverdue: Boolean
)

@OptIn(ExperimentalCoroutinesApi::class)
class FlmsViewModel(
    private val repository: FlmsRepository,
    private val fieldOpsRepository: FlmsFieldOpsRepository,
    private val preferences: UserPreferencesRepository,
    connectivityObserver: ConnectivityObserver,
    val currentUserId: String,
    private val authDisplayName: String,
    private val authEmail: String
) : ViewModel() {

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 16)
    val events = _events.asSharedFlow()

    private val _osNotifications = MutableSharedFlow<OsNotificationPayload>(extraBufferCapacity = 16)
    val osNotifications = _osNotifications.asSharedFlow()

    private val _isSyncing = MutableStateFlow(false)
    val isSyncing: StateFlow<Boolean> = _isSyncing.asStateFlow()

    private val _syncingLeadId = MutableStateFlow<String?>(null)
    val syncingLeadId: StateFlow<String?> = _syncingLeadId.asStateFlow()

    private val _selectedBranchId = MutableStateFlow("")
    val selectedBranchId: StateFlow<String> = _selectedBranchId.asStateFlow()

    private val _backendAdminProbe = MutableStateFlow(false)

    private val todayDateKey: String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    private val notifiedAlertIds = mutableSetOf<String>()
    private var initialAlertsLoaded = false

    val isOnline: StateFlow<Boolean> = connectivityObserver.observeIsOnline()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), connectivityObserver.isCurrentlyOnline())

    val profileState: StateFlow<UiState<EmployeeProfile?>> = repository.observeProfile(currentUserId)
        .map<EmployeeProfile?, UiState<EmployeeProfile?>> { UiState.Success(it) }
        .catchFirestoreError("profile")
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), UiState.Loading)

    val isAccountDeactivated: StateFlow<Boolean> = profileState
        .map { state -> (state as? UiState.Success)?.data?.isActive == false }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), false)

    val permissionCatalog: StateFlow<Map<String, PermissionCatalogEntry>> = repository.observePermissionCatalog()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyMap())

    val rolePermissions: StateFlow<Map<String, PermissionActionEntry>> = profileState
        .map { state -> (state as? UiState.Success)?.data?.role.orEmpty().uppercase(Locale.US) }
        .distinctUntilChanged()
        .flatMapLatest { role ->
            if (role.isBlank()) flowOf(emptyMap())
            else repository.observeRolePermissions(role)
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyMap())

    val userPermissions: StateFlow<Map<String, PermissionActionEntry>> = repository.observeUserPermissions(currentUserId)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyMap())

    val effectivePermissions: StateFlow<EffectivePermissions> = combine(
        profileState,
        _backendAdminProbe,
        permissionCatalog,
        rolePermissions,
        userPermissions
    ) { pState, adminProbe, catalog, rPerms, uPerms ->
        val profile = (pState as? UiState.Success)?.data
        PermissionResolver.resolve(
            profile = profile,
            backendAdminOrPortalOk = adminProbe,
            catalog = catalog,
            rolePerms = rPerms,
            userOverrides = uPerms
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), EffectivePermissions())

    val leadsState: StateFlow<UiState<List<Lead>>> = repository.observeLeads(currentUserId)
        .map<List<Lead>, UiState<List<Lead>>> { UiState.Success(it) }
        .catchFirestoreError("leads")
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), UiState.Loading)

    val tasksState: StateFlow<UiState<List<FieldTask>>> = repository.observeTasks(currentUserId)
        .map<List<FieldTask>, UiState<List<FieldTask>>> { UiState.Success(it) }
        .catchFirestoreError("tasks")
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), UiState.Loading)

    val offlineLeads: StateFlow<List<OfflineLeadEntity>> = repository.observeOfflineLeads(currentUserId)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val pendingForms: StateFlow<List<PendingFormEntity>> = repository.observePendingForms(currentUserId)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val branches: StateFlow<List<BranchConfig>> = repository.observeBranches()
        .catch { error ->
            unwrapStreamError(error, "branches")
            emit(emptyList())
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val areasForSelectedBranch: StateFlow<List<AreaConfig>> = _selectedBranchId
        .flatMapLatest { branchId ->
            if (branchId.isBlank()) flowOf(emptyList())
            else repository.observeAreasForBranch(branchId)
                .catch { error ->
                    unwrapStreamError(error, "areas")
                    emit(emptyList())
                }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val loanCatalog: StateFlow<List<LoanCatalogItem>> = repository.observeLoanCatalog()
        .catch { error ->
            unwrapStreamError(error, "loan_catalog")
            emit(emptyList())
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val dsaPartners: StateFlow<List<DsaPartner>> = repository.observeDsaPartners()
        .catch { error ->
            unwrapStreamError(error, "dsa_partners")
            emit(emptyList())
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val alerts: StateFlow<List<FlmsAlert>> = fieldOpsRepository.observeAlerts(currentUserId)
        .catch { error ->
            unwrapStreamError(error, "alerts")
            emit(emptyList())
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val unreadAlertCount: StateFlow<Int> = alerts
        .map { list -> list.count { !it.read } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), 0)

    val todayAttendance: StateFlow<AttendanceRecord?> =
        fieldOpsRepository.observeTodayAttendance(currentUserId, todayDateKey)
            .catch { error ->
                unwrapStreamError(error, "attendance/today")
                emit(null)
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), null)

    val attendanceHistory: StateFlow<List<AttendanceRecord>> =
        fieldOpsRepository.observeAttendanceHistory(currentUserId)
            .catch { error ->
                unwrapStreamError(error, "attendance/history")
                emit(emptyList())
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val siteVisits: StateFlow<List<SiteVisitLog>> =
        fieldOpsRepository.observeSiteVisits(currentUserId)
            .catch { error ->
                unwrapStreamError(error, "site_visits")
                emit(emptyList())
            }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    init {
        viewModelScope.launch {
            repository.ensureProfileExists(currentUserId, authDisplayName, authEmail)
            _backendAdminProbe.value = repository.checkBackendAdminProbe(currentUserId)
            repository.seedInitialCatalogIfNeeded()
            runCatching {
                val token = FirebaseMessaging.getInstance().token.await()
                if (token.isNotBlank()) {
                    repository.saveFcmToken(currentUserId, token)
                }
            }.onFailure { err ->
                Log.d(TAG, "FCM token registration deferred: ${err.message}")
            }
        }
        viewModelScope.launch {
            isOnline.collect { online ->
                if (online && offlineLeads.value.isNotEmpty() && !_isSyncing.value) {
                    syncOfflineLeads(silent = true)
                }
            }
        }
        viewModelScope.launch {
            tasksState.collect { state ->
                val tasks = (state as? UiState.Success)?.data ?: return@collect
                val now = System.currentTimeMillis()
                tasks.filter { !it.completed && it.dueAt != null && it.dueAt.toDate().time < now }
                    .take(5)
                    .forEach { overdueTask ->
                        fieldOpsRepository.createOverdueAlertIfNeeded(currentUserId, overdueTask)
                    }
            }
        }
        viewModelScope.launch {
            alerts.collect { list ->
                if (!initialAlertsLoaded) {
                    initialAlertsLoaded = true
                    list.forEach { notifiedAlertIds.add(it.id) }
                } else {
                    list.filter { !it.read && notifiedAlertIds.add(it.id) }.forEach { alert ->
                        _osNotifications.tryEmit(
                            OsNotificationPayload(
                                id = alert.id.hashCode(),
                                title = alert.title,
                                message = alert.message,
                                isOverdue = alert.alertType == "TASK_OVERDUE"
                            )
                        )
                    }
                }
            }
        }
    }

    private fun currentActorName(): String =
        (profileState.value as? UiState.Success)?.data?.name?.ifBlank { authDisplayName } ?: authDisplayName

    fun selectBranchForAreas(branchId: String) {
        _selectedBranchId.value = branchId
    }

    fun observeLeadDetail(leadId: String): Flow<UiState<Lead?>> =
        repository.observeLead(leadId)
            .map<Lead?, UiState<Lead?>> { UiState.Success(it) }
            .catchFirestoreError("lead/$leadId")

    fun observeLeadHistory(leadId: String): Flow<List<LeadHistoryEntry>> =
        repository.observeLeadHistory(leadId, currentUserId)
            .catch { error ->
                unwrapStreamError(error, "lead/$leadId/history")
                emit(emptyList())
            }

    fun observeLeadDocuments(leadId: String): Flow<List<LeadDocumentMeta>> =
        repository.observeLeadDocuments(leadId, currentUserId)
            .catch { error ->
                unwrapStreamError(error, "lead/$leadId/documents")
                emit(emptyList())
            }

    fun syncOfflineLeads(silent: Boolean = false) {
        if (_isSyncing.value) return
        viewModelScope.launch {
            _isSyncing.value = true
            val result = repository.syncOfflineLeads(currentUserId)
            _isSyncing.value = false
            result.onSuccess { count ->
                if (count > 0) {
                    _events.tryEmit("Synced $count offline lead${if (count == 1) "" else "s"} to cloud")
                } else if (!silent) {
                    _events.tryEmit("All leads are already synced")
                }
            }.onFailure { err ->
                if (!silent) {
                    _events.tryEmit(err.localizedMessage ?: "Sync failed. Check connection and retry.")
                }
            }
        }
    }

    fun syncSingleOfflineLead(localId: String, onSuccess: () -> Unit = {}) {
        if (_isSyncing.value || _syncingLeadId.value != null) return
        viewModelScope.launch {
            _syncingLeadId.value = localId
            val result = repository.syncSingleOfflineLead(currentUserId, localId)
            _syncingLeadId.value = null
            result.onSuccess { outcome ->
                _events.tryEmit("Synced ${outcome.leadNumber} to Firestore")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to sync lead. Check connection and retry.")
            }
        }
    }

    fun deleteOfflineLead(localId: String) {
        viewModelScope.launch {
            repository.deleteOfflineLead(localId)
                .onSuccess { _events.tryEmit("Removed lead from Pending Outbox") }
                .onFailure { _events.tryEmit("Failed to remove lead from Pending Outbox") }
        }
    }

    fun toggleTaskCompleted(task: FieldTask) {
        viewModelScope.launch {
            repository.toggleTaskCompleted(task.id, !task.completed)
                .onFailure { err ->
                    _events.tryEmit(err.localizedMessage ?: "Failed to update task")
                }
        }
    }

    fun deletePendingForm(pendingId: String) {
        viewModelScope.launch {
            repository.deletePendingForm(pendingId)
                .onSuccess { _events.tryEmit("Pending form removed") }
                .onFailure { _events.tryEmit("Failed to remove pending form") }
        }
    }

    fun updateLeadStatus(lead: Lead, newStatus: LeadStatus, remark: String, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            val result = repository.updateLeadStatus(lead, currentActorName(), newStatus, remark)
            result.onSuccess {
                _events.tryEmit("Lead status updated to ${newStatus.label}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update lead status")
            }
        }
    }

    fun addLeadFollowUp(
        lead: Lead,
        taskType: TaskType,
        dueTimestamp: Timestamp,
        dueLabel: String,
        remark: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            val result = repository.addLeadFollowUp(lead, currentActorName(), taskType, dueTimestamp, dueLabel, remark)
            result.onSuccess {
                _events.tryEmit("Follow-up scheduled for $dueLabel")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to add follow-up")
            }
        }
    }

    fun attachCalculatorEstimate(
        lead: Lead,
        emiAmount: Long,
        interestRate: Double,
        tenureMonths: Long,
        foirPercent: Double,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            val result = repository.attachCalculatorToLead(
                lead = lead,
                actorName = currentActorName(),
                emiAmount = emiAmount,
                interestRate = interestRate,
                tenureMonths = tenureMonths,
                foirPercent = foirPercent
            )
            result.onSuccess {
                _events.tryEmit("EMI estimate attached to ${lead.leadNumber}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to attach estimate")
            }
        }
    }

    fun reuploadLeadDocument(
        lead: Lead,
        existingDocId: String?,
        docDraft: PendingDocumentDraft,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            fieldOpsRepository.reuploadLeadDocument(
                lead = lead,
                actorName = currentActorName(),
                existingDocId = existingDocId,
                docDraft = docDraft
            ).onSuccess {
                _events.tryEmit("${docDraft.docType.label} updated & queued for review")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update document")
            }
        }
    }

    fun logCommunicationFollowUp(
        lead: Lead,
        channel: String,
        outcome: String,
        remark: String,
        scheduleFollowUp: Boolean,
        nextTaskType: TaskType,
        nextDueTs: Timestamp?,
        nextDueLabel: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            fieldOpsRepository.logCommunicationFollowUp(
                lead = lead,
                actorName = currentActorName(),
                channel = channel,
                outcome = outcome,
                remark = remark,
                scheduleFollowUp = scheduleFollowUp,
                nextTaskType = nextTaskType,
                nextDueTs = nextDueTs,
                nextDueLabel = nextDueLabel
            ).onSuccess {
                _events.tryEmit("$channel outcome logged for ${lead.customerName}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to log outcome")
            }
        }
    }

    fun recordDisbursementAndPayout(
        lead: Lead,
        sanctionedAmount: Long,
        disbursedAmount: Long,
        dsaCommissionPercent: Double,
        dsaPayoutStatus: DsaPayoutStatus,
        markDisbursed: Boolean,
        remark: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            fieldOpsRepository.recordDisbursementAndPayout(
                lead = lead,
                actorName = currentActorName(),
                sanctionedAmount = sanctionedAmount,
                disbursedAmount = disbursedAmount,
                dsaCommissionPercent = dsaCommissionPercent,
                dsaPayoutStatus = dsaPayoutStatus,
                markDisbursed = markDisbursed,
                remark = remark
            ).onSuccess {
                _events.tryEmit("Disbursement & payout details saved")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update disbursement")
            }
        }
    }

    fun checkInShift(lat: Double, lng: Double, accuracy: Double?, addressLabel: String) {
        val profile = (profileState.value as? UiState.Success)?.data ?: EmployeeProfile(
            userId = currentUserId,
            name = authDisplayName.ifBlank { "Field Officer" },
            branchId = "br_mumbai_west",
            branchName = "Mumbai West"
        )
        viewModelScope.launch {
            fieldOpsRepository.checkInShift(profile, todayDateKey, lat, lng, accuracy, addressLabel)
                .onSuccess { _events.tryEmit("Shift checked in with GPS verification") }
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Check-in failed") }
        }
    }

    fun checkOutShift(record: AttendanceRecord, lat: Double, lng: Double, addressLabel: String) {
        viewModelScope.launch {
            fieldOpsRepository.checkOutShift(record, lat, lng, addressLabel)
                .onSuccess { _events.tryEmit("Shift checked out") }
                .onFailure { err -> _events.tryEmit(err.localizedMessage ?: "Check-out failed") }
        }
    }

    fun logSiteVisit(
        lead: Lead,
        lat: Double,
        lng: Double,
        accuracy: Double?,
        notes: String,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            fieldOpsRepository.logSiteVisit(
                lead = lead,
                actorName = currentActorName(),
                lat = lat,
                lng = lng,
                accuracy = accuracy,
                notes = notes,
                dateKey = todayDateKey
            ).onSuccess {
                _events.tryEmit("Site visit logged for ${lead.customerName}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to log site visit")
            }
        }
    }

    fun markAlertRead(alertId: String) {
        viewModelScope.launch {
            fieldOpsRepository.markAlertRead(alertId)
        }
    }

    fun markAllAlertsRead() {
        viewModelScope.launch {
            fieldOpsRepository.markAllAlertsRead(alerts.value)
        }
    }

    fun updatePreferences(
        biometricEnabled: Boolean,
        notificationsEnabled: Boolean,
        darkThemeEnabled: Boolean
    ) {
        viewModelScope.launch {
            preferences.setBiometricUnlock(biometricEnabled)
            preferences.setNotificationsEnabled(notificationsEnabled)
            preferences.setDarkTheme(darkThemeEnabled)
            repository.updateProfilePreferences(
                userId = currentUserId,
                biometricEnabled = biometricEnabled,
                notificationsEnabled = notificationsEnabled,
                darkThemeEnabled = darkThemeEnabled
            ).onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Saved locally; cloud sync pending")
            }
        }
    }

    fun updateProfileDetails(
        name: String,
        mobile: String,
        designation: String,
        branchId: String,
        branchName: String,
        reportsTo: String,
        monthlyTarget: Long,
        photoBase64: String? = null,
        photoLocalPath: String? = null,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            repository.updateProfileDetails(
                userId = currentUserId,
                name = name,
                mobile = mobile,
                designation = designation,
                branchId = branchId,
                branchName = branchName,
                reportsTo = reportsTo,
                monthlyTarget = monthlyTarget,
                photoBase64 = photoBase64,
                photoLocalPath = photoLocalPath
            ).onSuccess {
                _events.tryEmit("Profile updated")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update profile")
            }
        }
    }

    fun updateProfilePhoto(photoBase64: String, photoLocalPath: String) {
        viewModelScope.launch {
            repository.updateProfilePhoto(
                userId = currentUserId,
                photoBase64 = photoBase64,
                photoLocalPath = photoLocalPath
            ).onSuccess {
                _events.tryEmit(if (photoBase64.isBlank()) "Profile photo removed" else "Profile photo updated")
            }.onFailure { err ->
                _events.tryEmit(err.localizedMessage ?: "Failed to update profile photo")
            }
        }
    }

    private fun <T> Flow<UiState<T>>.catchFirestoreError(tag: String): Flow<UiState<T>> =
        catch { error ->
            val firestoreError = generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val rootError = firestoreError ?: error
            Log.w(TAG, "Error observing $tag", rootError)
            emit(UiState.Error(rootError.localizedMessage ?: "Failed to load $tag"))
        }

    private fun unwrapStreamError(error: Throwable, tag: String) {
        val firestoreError = generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()
        if (firestoreError == null && error is CancellationException) throw error
        Log.w(TAG, "Stream warning for $tag", firestoreError ?: error)
    }

    private companion object {
        const val TAG = "FlmsVM"
        const val STOP_TIMEOUT_MILLIS = 5000L
    }
}
