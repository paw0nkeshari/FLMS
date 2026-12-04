package com.example.ui.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.OfflineTaskEntity
import com.example.data.local.PendingFormEntity
import com.example.data.model.AreaConfig
import com.example.data.model.BranchConfig
import com.example.data.model.DsaPartner
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.DynamicFormEvaluator
import com.example.data.model.EffectivePermissions
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FlmsAlert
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
import com.example.data.model.PermissionActionEntry
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.PermissionResolver
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskHistoryEntry
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldConfigDoc
import com.example.data.model.UiFieldEvaluator
import com.example.data.model.UiFieldRule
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

    val mustForcePasswordChange: StateFlow<Boolean> = profileState
        .map { state ->
            val p = (state as? UiState.Success)?.data
            p != null && p.isActive && p.mustChangePassword
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), false)

    val isTempPasswordExpired: StateFlow<Boolean> = profileState
        .map { state ->
            val p = (state as? UiState.Success)?.data
            p != null && p.isActive && p.isTempPasswordExpired
        }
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

    val branchPermissions: StateFlow<Map<String, PermissionActionEntry>> = profileState
        .map { state -> (state as? UiState.Success)?.data?.branchId.orEmpty() }
        .distinctUntilChanged()
        .flatMapLatest { branchId ->
            if (branchId.isBlank()) flowOf(emptyMap())
            else repository.observeBranchPermissions(branchId)
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyMap())

    val effectivePermissions: StateFlow<EffectivePermissions> = combine(
        profileState,
        _backendAdminProbe,
        permissionCatalog,
        rolePermissions,
        userPermissions,
        branchPermissions
    ) { values ->
        @Suppress("UNCHECKED_CAST")
        val pState = values[0] as UiState<EmployeeProfile?>
        val adminProbe = values[1] as Boolean
        @Suppress("UNCHECKED_CAST")
        val catalog = values[2] as Map<String, PermissionCatalogEntry>
        @Suppress("UNCHECKED_CAST")
        val rPerms = values[3] as Map<String, PermissionActionEntry>
        @Suppress("UNCHECKED_CAST")
        val uPerms = values[4] as Map<String, PermissionActionEntry>
        @Suppress("UNCHECKED_CAST")
        val bPerms = values[5] as Map<String, PermissionActionEntry>
        val profile = (pState as? UiState.Success)?.data
        PermissionResolver.resolve(
            profile = profile,
            backendAdminOrPortalOk = adminProbe,
            catalog = catalog,
            rolePerms = rPerms,
            userOverrides = uPerms,
            branchOverrides = bPerms
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), EffectivePermissions())

    val uiFieldConfigs: StateFlow<Map<String, UiFieldConfigDoc>> = repository.observeUiFieldConfigs()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyMap())

    val formSchema: StateFlow<FormSchemaDoc?> = repository.observeFormSchema()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), null)

    val geoCountries: StateFlow<List<GeoCountry>> = repository.observeGeoCountries()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val geoStates: StateFlow<List<GeoState>> = repository.observeGeoStates()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val geoDistricts: StateFlow<List<GeoDistrict>> = repository.observeGeoDistricts()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val masterOptions: StateFlow<List<MasterOption>> = repository.observeMasterOptions()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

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

    val offlineTasks: StateFlow<List<OfflineTaskEntity>> = repository.observeOfflineTasks(currentUserId)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val pendingForms: StateFlow<List<PendingFormEntity>> = repository.observePendingForms(currentUserId)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), emptyList())

    val lastSyncMillis: StateFlow<Long> = preferences.lastSyncMillis
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS), 0L)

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
                if (online && (offlineLeads.value.isNotEmpty() || offlineTasks.value.isNotEmpty()) && !_isSyncing.value) {
                    syncOfflineLeads(silent = true)
                }
            }
        }
        viewModelScope.launch {
            tasksState.collect { state ->
                val tasks = (state as? UiState.Success)?.data ?: return@collect
                val now = System.currentTimeMillis()
                tasks.filter { it.isOverdue(now) }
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

    fun resolvedUiField(fieldKey: String): UiFieldRule {
        val p = (profileState.value as? UiState.Success)?.data
        return UiFieldEvaluator.resolveField(
            fieldKey = fieldKey,
            role = p?.role.orEmpty(),
            branchId = p?.branchId.orEmpty(),
            uid = currentUserId,
            configsById = uiFieldConfigs.value
        )
    }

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

    fun observeTaskHistory(taskId: String): Flow<List<TaskHistoryEntry>> =
        repository.observeTaskHistory(taskId)

    fun syncOfflineLeads(silent: Boolean = false) {
        if (_isSyncing.value) return
        viewModelScope.launch {
            _isSyncing.value = true
            val leadsResult = repository.syncOfflineLeads(currentUserId)
            val tasksResult = repository.syncOfflineTasks(currentUserId)
            _isSyncing.value = false
            val leadCount = leadsResult.getOrDefault(0)
            val taskCount = tasksResult.getOrDefault(0)
            if (leadsResult.isSuccess || tasksResult.isSuccess) {
                preferences.setLastSyncMillis(System.currentTimeMillis())
            }
            val totalSynced = leadCount + taskCount
            val failure = leadsResult.exceptionOrNull() ?: tasksResult.exceptionOrNull()
            when {
                totalSynced > 0 -> {
                    val parts = buildList {
                        if (leadCount > 0) add("$leadCount lead${if (leadCount == 1) "" else "s"}")
                        if (taskCount > 0) add("$taskCount task${if (taskCount == 1) "" else "s"}")
                    }.joinToString(" and ")
                    _events.tryEmit("Synced $parts to cloud")
                }
                failure != null && !silent -> {
                    _events.tryEmit(FlmsErrorMapper.toUserMessage(failure, "Sync failed. Check connection and retry."))
                }
                !silent -> {
                    _events.tryEmit("All outbox items are already synced")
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
                preferences.setLastSyncMillis(System.currentTimeMillis())
                _events.tryEmit("Synced ${outcome.leadNumber} to Firestore")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to sync lead. Check connection and retry."))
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

    fun deleteOfflineTask(localId: String) {
        viewModelScope.launch {
            repository.deleteOfflineTask(localId)
                .onSuccess { _events.tryEmit("Removed offline task from outbox") }
                .onFailure { _events.tryEmit("Failed to remove offline task") }
        }
    }

    fun toggleTaskCompleted(task: FieldTask) {
        viewModelScope.launch {
            val next = if (task.completed) TaskProgressStatus.OPEN else TaskProgressStatus.COMPLETED
            repository.updateTaskProgress(task.id, next, currentActorName())
                .onFailure { err ->
                    _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update task"))
                }
        }
    }

    fun updateTaskProgress(task: FieldTask, newStatus: TaskProgressStatus, note: String = "") {
        viewModelScope.launch {
            repository.updateTaskProgress(task.id, newStatus, currentActorName(), note)
                .onSuccess { _events.tryEmit("Task marked ${newStatus.label}") }
                .onFailure { err -> _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update task")) }
        }
    }

    fun rescheduleOrSnoozeTask(
        task: FieldTask,
        newDueTs: Timestamp,
        newDueLabel: String,
        isSnooze: Boolean,
        reason: String = "",
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            repository.rescheduleOrSnoozeTask(
                taskId = task.id,
                actorName = currentActorName(),
                newDueTs = newDueTs,
                newDueLabel = newDueLabel,
                isSnooze = isSnooze,
                reason = reason
            ).onSuccess {
                _events.tryEmit(if (isSnooze) "Task snoozed until $newDueLabel" else "Task rescheduled to $newDueLabel")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update task schedule"))
            }
        }
    }

    fun createSelfTask(
        title: String,
        description: String,
        taskType: TaskType,
        priority: TaskPriority,
        dueTimestamp: Timestamp,
        dueLabel: String,
        leadId: String = "",
        leadNumber: String = "",
        customerName: String = "",
        onSuccess: () -> Unit = {}
    ) {
        val profile = (profileState.value as? UiState.Success)?.data
        viewModelScope.launch {
            repository.createTaskOrQueueOffline(
                ownerId = currentUserId,
                ownerName = currentActorName(),
                branchId = profile?.branchId.orEmpty(),
                branchName = profile?.branchName.orEmpty(),
                assignedByUid = currentUserId,
                assignedByName = currentActorName(),
                title = title,
                description = description,
                taskType = taskType,
                priority = priority,
                dueTimestamp = dueTimestamp,
                dueLabel = dueLabel,
                leadId = leadId,
                leadNumber = leadNumber,
                customerName = customerName
            ).onSuccess { savedId ->
                val isQueued = savedId.startsWith("offline_task_")
                _events.tryEmit(if (isQueued) "Offline: task queued for sync" else "Task created")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to create task"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update lead status"))
            }
        }
    }

    fun updateLeadEditableFields(
        lead: Lead,
        customerName: String?,
        mobile: String?,
        panNumber: String?,
        loanAmount: Long?,
        area: String?,
        pinCode: String?,
        addressLine: String?,
        scheme: String?,
        customFields: Map<String, String>? = null,
        onSuccess: () -> Unit = {}
    ) {
        viewModelScope.launch {
            fieldOpsRepository.updateLeadEditableFields(
                lead = lead,
                actorName = currentActorName(),
                customerName = customerName,
                mobile = mobile,
                panNumber = panNumber,
                loanAmount = loanAmount,
                area = area,
                pinCode = pinCode,
                addressLine = addressLine,
                scheme = scheme,
                customFields = customFields
            ).onSuccess {
                _events.tryEmit("Lead ${lead.leadNumber} updated")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update lead fields"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to add follow-up"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to attach estimate"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update document"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to log outcome"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update disbursement"))
            }
        }
    }

    fun logPanUnmasked(lead: Lead) {
        val perms = effectivePermissions.value
        val canAuditAdmin = perms.isAdmin || perms.isPortalEligible || perms.canExportReports
        viewModelScope.launch {
            fieldOpsRepository.logPanUnmaskedAudit(lead, currentActorName(), canAuditAdmin)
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
                notes = notes
            ).onSuccess {
                _events.tryEmit("Site visit logged for ${lead.customerName}")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to log site visit"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Saved locally; cloud sync pending"))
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
        val existing = (profileState.value as? UiState.Success)?.data
        val isAdmin = effectivePermissions.value.isAdmin
        val safeDesignation = if (isAdmin || existing == null) designation else existing.designation
        val safeBranchId = if (isAdmin || existing == null) branchId else existing.branchId
        val safeBranchName = if (isAdmin || existing == null) branchName else existing.branchName
        val safeReportsTo = if (isAdmin || existing == null) reportsTo else existing.reportsTo
        val safeMonthlyTarget = if (isAdmin || existing == null) monthlyTarget else existing.monthlyTarget

        viewModelScope.launch {
            repository.updateProfileDetails(
                userId = currentUserId,
                name = name,
                mobile = mobile,
                designation = safeDesignation,
                branchId = safeBranchId,
                branchName = safeBranchName,
                reportsTo = safeReportsTo,
                monthlyTarget = safeMonthlyTarget,
                photoBase64 = photoBase64,
                photoLocalPath = photoLocalPath
            ).onSuccess {
                _events.tryEmit("Profile updated")
                onSuccess()
            }.onFailure { err ->
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update profile"))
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
                _events.tryEmit(FlmsErrorMapper.toUserMessage(err, "Failed to update profile photo"))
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
            emit(UiState.Error(FlmsErrorMapper.toUserMessage(rootError, "Failed to load $tag")))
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
