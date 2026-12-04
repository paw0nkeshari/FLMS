package com.example.ui.navigation

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.example.auth.AuthHelper
import com.example.auth.SessionTimeoutManager
import com.example.data.model.UiFieldCatalog
import com.example.data.model.UiFieldEvaluator
import com.example.data.model.UiState
import com.example.data.network.ConnectivityObserver
import com.example.data.preferences.UserPreferencesRepository
import com.example.data.repository.FlmsAdminRepository
import com.example.data.repository.FlmsFieldOpsRepository
import com.example.data.repository.FlmsRepository
import com.example.data.repository.LeadSaveOutcome
import com.example.ui.components.FlmsBottomNavBar
import com.example.ui.components.MainNavTab
import com.example.ui.screens.AddLeadFlowScreen
import com.example.ui.screens.AdminPortalScreen
import com.example.ui.screens.AlertsScreen
import com.example.ui.screens.CalculatorsScreen
import com.example.ui.screens.DisbursementTrackerScreen
import com.example.ui.screens.ForcePasswordChangeScreen
import com.example.ui.screens.HomeDashboardScreen
import com.example.ui.screens.LeadDetailsScreen
import com.example.ui.screens.LeadPipelineScreen
import com.example.ui.screens.LeadsScreen
import com.example.ui.screens.PendingOutboxScreen
import com.example.ui.screens.ProfileScreen
import com.example.ui.screens.SiteVisitsScreen
import com.example.ui.screens.TasksScreen
import com.example.ui.viewmodel.AddLeadViewModel
import com.example.ui.viewmodel.AdminPortalViewModel
import com.example.ui.viewmodel.FlmsViewModel
import com.example.util.FlmsNotificationHelper
import kotlinx.coroutines.launch

object FlmsRoutes {
    const val HOME = "home"
    const val LEADS = "leads"
    const val LEADS_ROUTE = "leads?stage={stage}"
    const val TASKS = "tasks"
    const val PROFILE = "profile"
    const val PIPELINE = "pipeline"
    const val ADD_LEAD = "add_lead"
    const val ALERTS = "alerts"
    const val DISBURSEMENTS = "disbursements"
    const val SITE_VISITS = "site_visits"
    const val ADMIN_PORTAL = "admin_portal"
    const val PENDING_OUTBOX = "pending_outbox"
    const val LEAD_DETAILS = "lead_details/{leadId}"
    const val CALCULATORS = "calculators?leadId={leadId}&amount={amount}"

    fun leads(stage: String = ""): String =
        if (stage.isBlank()) LEADS else "leads?stage=${Uri.encode(stage)}"

    fun leadDetails(leadId: String): String = "lead_details/${Uri.encode(leadId)}"

    fun calculators(leadId: String = "", amount: Long = 1_000_000L): String =
        "calculators?leadId=${Uri.encode(leadId)}&amount=$amount"
}

@Composable
fun FlmsAuthenticatedShell(
    uid: String,
    displayName: String,
    email: String,
    repository: FlmsRepository,
    fieldOpsRepository: FlmsFieldOpsRepository,
    adminRepository: FlmsAdminRepository,
    preferences: UserPreferencesRepository,
    connectivityObserver: ConnectivityObserver,
    sessionTimeoutManager: SessionTimeoutManager,
    biometricEnabled: Boolean,
    notificationsEnabled: Boolean,
    darkThemeEnabled: Boolean,
    onSignOut: () -> Unit
) {
    val context = LocalContext.current
    val factory = remember(
        uid,
        displayName,
        email,
        repository,
        fieldOpsRepository,
        adminRepository,
        preferences,
        connectivityObserver
    ) {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return when {
                    modelClass.isAssignableFrom(FlmsViewModel::class.java) -> {
                        FlmsViewModel(
                            repository = repository,
                            fieldOpsRepository = fieldOpsRepository,
                            preferences = preferences,
                            connectivityObserver = connectivityObserver,
                            currentUserId = uid,
                            authDisplayName = displayName,
                            authEmail = email
                        ) as T
                    }
                    modelClass.isAssignableFrom(AddLeadViewModel::class.java) -> {
                        AddLeadViewModel(
                            repository = repository,
                            currentUserId = uid
                        ) as T
                    }
                    modelClass.isAssignableFrom(AdminPortalViewModel::class.java) -> {
                        AdminPortalViewModel(
                            adminRepository = adminRepository,
                            flmsRepository = repository
                        ) as T
                    }
                    else -> throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
                }
            }
        }
    }

    val flmsViewModel: FlmsViewModel = viewModel(key = "flms_$uid", factory = factory)
    val addLeadViewModel: AddLeadViewModel = viewModel(key = "addlead_$uid", factory = factory)

    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route
    val snackbarHostState = remember { SnackbarHostState() }
    val coroutineScope = rememberCoroutineScope()

    val profileState by flmsViewModel.profileState.collectAsStateWithLifecycle()
    val leadsState by flmsViewModel.leadsState.collectAsStateWithLifecycle()
    val tasksState by flmsViewModel.tasksState.collectAsStateWithLifecycle()
    val offlineLeads by flmsViewModel.offlineLeads.collectAsStateWithLifecycle()
    val offlineTasks by flmsViewModel.offlineTasks.collectAsStateWithLifecycle()
    val pendingForms by flmsViewModel.pendingForms.collectAsStateWithLifecycle()
    val lastSyncMillis by flmsViewModel.lastSyncMillis.collectAsStateWithLifecycle()
    val isOnline by flmsViewModel.isOnline.collectAsStateWithLifecycle()
    val isSyncing by flmsViewModel.isSyncing.collectAsStateWithLifecycle()
    val syncingLeadId by flmsViewModel.syncingLeadId.collectAsStateWithLifecycle()
    val branches by flmsViewModel.branches.collectAsStateWithLifecycle()
    val areas by flmsViewModel.areasForSelectedBranch.collectAsStateWithLifecycle()
    val loanCatalog by flmsViewModel.loanCatalog.collectAsStateWithLifecycle()
    val dsaPartners by flmsViewModel.dsaPartners.collectAsStateWithLifecycle()
    val alerts by flmsViewModel.alerts.collectAsStateWithLifecycle()
    val unreadAlertCount by flmsViewModel.unreadAlertCount.collectAsStateWithLifecycle()
    val siteVisits by flmsViewModel.siteVisits.collectAsStateWithLifecycle()
    val effectivePermissions by flmsViewModel.effectivePermissions.collectAsStateWithLifecycle()
    val isAccountDeactivated by flmsViewModel.isAccountDeactivated.collectAsStateWithLifecycle()
    val mustForcePasswordChange by flmsViewModel.mustForcePasswordChange.collectAsStateWithLifecycle()
    val isTempPasswordExpired by flmsViewModel.isTempPasswordExpired.collectAsStateWithLifecycle()
    val uiFieldConfigs by flmsViewModel.uiFieldConfigs.collectAsStateWithLifecycle()
    val formSchema by flmsViewModel.formSchema.collectAsStateWithLifecycle()
    val geoCountries by flmsViewModel.geoCountries.collectAsStateWithLifecycle()
    val geoStates by flmsViewModel.geoStates.collectAsStateWithLifecycle()
    val geoDistricts by flmsViewModel.geoDistricts.collectAsStateWithLifecycle()
    val masterOptions by flmsViewModel.masterOptions.collectAsStateWithLifecycle()
    val timeoutState by sessionTimeoutManager.state.collectAsStateWithLifecycle()

    val profile = (profileState as? UiState.Success)?.data
    val ownerName = profile?.name?.ifBlank { displayName } ?: displayName.ifBlank { "Relationship Manager" }
    val activeLeads = (leadsState as? UiState.Success)?.data.orEmpty()
    val resolvedUiFields = remember(profile?.role, profile?.branchId, uid, uiFieldConfigs) {
        UiFieldCatalog.items.associate { item ->
            item.key to UiFieldEvaluator.resolveField(
                fieldKey = item.key,
                role = profile?.role.orEmpty(),
                branchId = profile?.branchId.orEmpty(),
                uid = uid,
                configsById = uiFieldConfigs
            )
        }
    }

    LaunchedEffect(profile?.loginId, profile?.email, email) {
        val pairedEmail = profile?.email?.ifBlank { email } ?: email
        val pairedId = profile?.loginId.orEmpty()
        if (pairedId.isNotBlank() && pairedEmail.isNotBlank()) {
            preferences.rememberPairedLogin(pairedId, pairedEmail)
        }
    }

    if (isAccountDeactivated) {
        Scaffold(
            modifier = Modifier
                .fillMaxSize()
                .testTag("account_deactivated_screen")
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(24.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    modifier = Modifier.widthIn(max = 420.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Lock,
                        contentDescription = "Account deactivated",
                        tint = MaterialTheme.colorScheme.error,
                        modifier = Modifier.size(56.dp)
                    )
                    Spacer(modifier = Modifier.height(16.dp))
                    Text(
                        text = "Account Deactivated",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Your FLMS access has been deactivated by an Administrator. Please contact your Branch Manager or Admin if this is unexpected.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(24.dp))
                    Button(
                        onClick = onSignOut,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("deactivated_sign_out_button")
                    ) {
                        Text("Sign Out")
                    }
                }
            }
        }
        return
    }

    if (mustForcePasswordChange || isTempPasswordExpired) {
        ForcePasswordChangeScreen(
            employeeName = ownerName,
            loginId = profile?.loginId.orEmpty(),
            isTempPasswordExpired = isTempPasswordExpired,
            preferences = preferences,
            onCompleted = {
                coroutineScope.launch {
                    snackbarHostState.showSnackbar("Password updated. Welcome to FLMS.")
                }
            },
            onSignOut = onSignOut
        )
        return
    }

    LaunchedEffect(flmsViewModel) {
        flmsViewModel.events.collect { message ->
            snackbarHostState.showSnackbar(message)
        }
    }

    LaunchedEffect(flmsViewModel, notificationsEnabled) {
        flmsViewModel.osNotifications.collect { payload ->
            if (notificationsEnabled) {
                FlmsNotificationHelper.showAlertNotification(
                    context = context,
                    notificationId = payload.id,
                    title = payload.title,
                    message = payload.message,
                    isOverdue = payload.isOverdue
                )
            }
        }
    }

    fun navigateTopTab(route: String) {
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    val showBottomBar = currentRoute == FlmsRoutes.HOME ||
        currentRoute?.startsWith(FlmsRoutes.LEADS) == true ||
        currentRoute in setOf(
            FlmsRoutes.TASKS,
            FlmsRoutes.PROFILE,
            FlmsRoutes.PIPELINE
        )

    val selectedTab = when {
        currentRoute?.startsWith(FlmsRoutes.LEADS) == true -> MainNavTab.LEADS
        currentRoute == FlmsRoutes.TASKS -> MainNavTab.TASKS
        currentRoute == FlmsRoutes.PROFILE -> MainNavTab.PROFILE
        else -> MainNavTab.HOME
    }

    Box(modifier = Modifier.fillMaxSize()) {
        NavHost(
            navController = navController,
            startDestination = FlmsRoutes.HOME,
            modifier = Modifier.fillMaxSize()
        ) {
            composable(FlmsRoutes.HOME) {
                HomeDashboardScreen(
                    profileState = profileState,
                    fallbackDisplayName = displayName,
                    leadsState = leadsState,
                    offlineLeads = offlineLeads,
                    pendingForms = pendingForms,
                    isOnline = isOnline,
                    isSyncing = isSyncing,
                    alertsUnreadCount = unreadAlertCount,
                    siteVisitsCount = siteVisits.size,
                    lastSyncMillis = lastSyncMillis,
                    offlineTasksCount = offlineTasks.size,
                    onRetrySync = { flmsViewModel.syncOfflineLeads(silent = false) },
                    onResumePendingForm = { draft ->
                        addLeadViewModel.loadPendingForm(draft)
                        if (draft.branchId.isNotBlank()) {
                            flmsViewModel.selectBranchForAreas(draft.branchId)
                        }
                        navController.navigate(FlmsRoutes.ADD_LEAD) {
                            launchSingleTop = true
                        }
                    },
                    onOpenPipeline = {
                        navController.navigate(FlmsRoutes.PIPELINE) {
                            launchSingleTop = true
                        }
                    },
                    onOpenCalculators = {
                        if (effectivePermissions.canUseCalculators) {
                            navController.navigate(FlmsRoutes.calculators()) {
                                launchSingleTop = true
                            }
                        } else {
                            coroutineScope.launch {
                                snackbarHostState.showSnackbar("EMI Calculator access is currently disabled by Admin.")
                            }
                        }
                    },
                    onOpenLeadDetails = { leadId ->
                        navController.navigate(FlmsRoutes.leadDetails(leadId)) {
                            launchSingleTop = true
                        }
                    },
                    onOpenLeads = {
                        navigateTopTab(FlmsRoutes.LEADS)
                    },
                    onOpenTasks = {
                        navigateTopTab(FlmsRoutes.TASKS)
                    },
                    onOpenProfile = {
                        navigateTopTab(FlmsRoutes.PROFILE)
                    },
                    onOpenAlerts = {
                        navController.navigate(FlmsRoutes.ALERTS) {
                            launchSingleTop = true
                        }
                    },
                    onOpenDisbursements = {
                        navController.navigate(FlmsRoutes.DISBURSEMENTS) {
                            launchSingleTop = true
                        }
                    },
                    onOpenSiteVisits = {
                        navController.navigate(FlmsRoutes.SITE_VISITS) {
                            launchSingleTop = true
                        }
                    },
                    onOpenAdminPortal = {
                        if (effectivePermissions.isPortalEligible) {
                            navController.navigate(FlmsRoutes.ADMIN_PORTAL) {
                                launchSingleTop = true
                            }
                        } else {
                            coroutineScope.launch {
                                snackbarHostState.showSnackbar("Manager or Admin access is required.")
                            }
                        }
                    },
                    onOpenOutbox = {
                        navController.navigate(FlmsRoutes.PENDING_OUTBOX) {
                            launchSingleTop = true
                        }
                    }
                )
            }

            composable(
                route = FlmsRoutes.LEADS_ROUTE,
                arguments = listOf(
                    navArgument("stage") {
                        type = NavType.StringType
                        defaultValue = ""
                    }
                )
            ) { entry ->
                val stageArg = entry.arguments?.getString("stage").orEmpty()
                LeadsScreen(
                    leadsState = leadsState,
                    pendingForms = pendingForms,
                    officerName = ownerName,
                    offlineOutboxCount = offlineLeads.size + offlineTasks.size,
                    loanCatalog = loanCatalog,
                    initialStageFilter = stageArg,
                    onLeadClick = { leadId ->
                        navController.navigate(FlmsRoutes.leadDetails(leadId)) {
                            launchSingleTop = true
                        }
                    },
                    onResumePendingForm = { draft ->
                        addLeadViewModel.loadPendingForm(draft)
                        if (draft.branchId.isNotBlank()) {
                            flmsViewModel.selectBranchForAreas(draft.branchId)
                        }
                        navController.navigate(FlmsRoutes.ADD_LEAD) {
                            launchSingleTop = true
                        }
                    },
                    onDeletePendingForm = { pendingId ->
                        flmsViewModel.deletePendingForm(pendingId)
                    },
                    onOpenOutbox = {
                        navController.navigate(FlmsRoutes.PENDING_OUTBOX) {
                            launchSingleTop = true
                        }
                    }
                )
            }

            composable(FlmsRoutes.TASKS) {
                TasksScreen(
                    tasksState = tasksState,
                    offlineLeads = offlineLeads,
                    offlineTasks = offlineTasks,
                    availableLeads = activeLeads,
                    canCreateTask = effectivePermissions.canCreateTask,
                    canEditTask = effectivePermissions.canEditTask,
                    onToggleTask = { task -> flmsViewModel.toggleTaskCompleted(task) },
                    onUpdateTaskProgress = { task, newStatus, note ->
                        flmsViewModel.updateTaskProgress(task, newStatus, note)
                    },
                    onCreateTask = { title, description, taskType, priority, dueTs, dueLabel, onDone ->
                        flmsViewModel.createSelfTask(
                            title = title,
                            description = description,
                            taskType = taskType,
                            priority = priority,
                            dueTimestamp = dueTs,
                            dueLabel = dueLabel,
                            onSuccess = onDone
                        )
                    },
                    onCreateTaskWithLead = { title, description, taskType, priority, dueTs, dueLabel, linkedLead, onDone ->
                        flmsViewModel.createSelfTask(
                            title = title,
                            description = description,
                            taskType = taskType,
                            priority = priority,
                            dueTimestamp = dueTs,
                            dueLabel = dueLabel,
                            leadId = linkedLead?.id.orEmpty(),
                            leadNumber = linkedLead?.leadNumber.orEmpty(),
                            customerName = linkedLead?.customerName.orEmpty(),
                            onSuccess = onDone
                        )
                    },
                    onRescheduleTask = { task, dueTs, dueLabel, isSnooze, reason, onDone ->
                        flmsViewModel.rescheduleOrSnoozeTask(task, dueTs, dueLabel, isSnooze, reason, onDone)
                    },
                    onDeleteOfflineTask = { localId ->
                        flmsViewModel.deleteOfflineTask(localId)
                    },
                    observeTaskHistory = { taskId -> flmsViewModel.observeTaskHistory(taskId) },
                    onRetrySync = { flmsViewModel.syncOfflineLeads(silent = false) },
                    onOpenLead = { leadId ->
                        navController.navigate(FlmsRoutes.leadDetails(leadId)) {
                            launchSingleTop = true
                        }
                    },
                    onOpenOutbox = {
                        navController.navigate(FlmsRoutes.PENDING_OUTBOX) {
                            launchSingleTop = true
                        }
                    }
                )
            }

            composable(FlmsRoutes.PIPELINE) {
                LeadPipelineScreen(
                    leadsState = leadsState,
                    pendingForms = pendingForms,
                    officerName = ownerName,
                    onBack = { navController.popBackStack() },
                    onOpenLeadDetails = { leadId ->
                        navController.navigate(FlmsRoutes.leadDetails(leadId)) {
                            launchSingleTop = true
                        }
                    },
                    onResumePendingForm = { draft ->
                        addLeadViewModel.loadPendingForm(draft)
                        if (draft.branchId.isNotBlank()) {
                            flmsViewModel.selectBranchForAreas(draft.branchId)
                        }
                        navController.navigate(FlmsRoutes.ADD_LEAD) {
                            launchSingleTop = true
                        }
                    },
                    onDrillDownToLeads = { stage ->
                        navController.navigate(FlmsRoutes.leads(stage.code)) {
                            launchSingleTop = true
                        }
                    }
                )
            }

            composable(FlmsRoutes.PROFILE) {
                ProfileScreen(
                    profileState = profileState,
                    fallbackDisplayName = displayName,
                    branches = branches,
                    leadsState = leadsState,
                    tasksState = tasksState,
                    biometricEnabled = biometricEnabled,
                    notificationsEnabled = notificationsEnabled,
                    darkThemeEnabled = darkThemeEnabled,
                    onUpdatePreferences = { bio, notif, dark ->
                        flmsViewModel.updatePreferences(bio, notif, dark)
                    },
                    onUpdateProfileDetails = { name, mobile, designation, branchId, branchName, reportsTo, target, onSuccess ->
                        flmsViewModel.updateProfileDetails(
                            name = name,
                            mobile = mobile,
                            designation = designation,
                            branchId = branchId,
                            branchName = branchName,
                            reportsTo = reportsTo,
                            monthlyTarget = target,
                            onSuccess = onSuccess
                        )
                    },
                    onUpdateProfilePhoto = { base64, localPath ->
                        flmsViewModel.updateProfilePhoto(base64, localPath)
                    },
                    onChangePassword = { currentPw, newPw, confirmPw ->
                        AuthHelper.reauthenticateAndUpdatePassword(
                            context = context,
                            preferences = preferences,
                            currentPassword = currentPw,
                            newPassword = newPw,
                            confirmPassword = confirmPw
                        )
                    },
                    onEnrollBiometricLogin = { currentPw, onDone ->
                        AuthHelper.enrollBiometricPasswordLogin(
                            context = context,
                            currentPassword = currentPw,
                            preferences = preferences,
                            scope = coroutineScope,
                            onResult = { res ->
                                if (res.isSuccess) {
                                    coroutineScope.launch {
                                        snackbarHostState.showSnackbar("Hardware biometric login enabled.")
                                    }
                                }
                                onDone(res)
                            }
                        )
                    },
                    onSignOut = onSignOut
                )
            }

            composable(FlmsRoutes.ALERTS) {
                AlertsScreen(
                    alerts = alerts,
                    onBack = { navController.popBackStack() },
                    onAlertClick = { alert ->
                        flmsViewModel.markAlertRead(alert.id)
                        if (alert.leadId.isNotBlank()) {
                            navController.navigate(FlmsRoutes.leadDetails(alert.leadId)) {
                                launchSingleTop = true
                            }
                        }
                    },
                    onMarkAllRead = { flmsViewModel.markAllAlertsRead() }
                )
            }

            composable(FlmsRoutes.DISBURSEMENTS) {
                DisbursementTrackerScreen(
                    profile = profile,
                    leadsState = leadsState,
                    dsaPartners = dsaPartners,
                    onBack = { navController.popBackStack() },
                    onOpenLeadDetails = { leadId ->
                        navController.navigate(FlmsRoutes.leadDetails(leadId)) {
                            launchSingleTop = true
                        }
                    },
                    onRecordDisbursementAndPayout = { lead, sanctioned, disbursed, pct, payoutStatus, markDisbursed, remark, onDone ->
                        flmsViewModel.recordDisbursementAndPayout(
                            lead = lead,
                            sanctionedAmount = sanctioned,
                            disbursedAmount = disbursed,
                            dsaCommissionPercent = pct,
                            dsaPayoutStatus = payoutStatus,
                            markDisbursed = markDisbursed,
                            remark = remark,
                            onSuccess = onDone
                        )
                    }
                )
            }

            composable(FlmsRoutes.SITE_VISITS) {
                SiteVisitsScreen(
                    siteVisits = siteVisits,
                    leadsState = leadsState,
                    onBack = { navController.popBackStack() },
                    onLogSiteVisit = { lead, lat, lng, acc, notes, onDone ->
                        flmsViewModel.logSiteVisit(lead, lat, lng, acc, notes, onDone)
                    }
                )
            }

            composable(FlmsRoutes.ADMIN_PORTAL) {
                val adminViewModel: AdminPortalViewModel = viewModel(
                    key = "admin_$uid",
                    factory = factory
                )
                LaunchedEffect(effectivePermissions.isGlobalScope, profile?.branchId, profile?.branchName) {
                    adminViewModel.setBranchScope(
                        isGlobal = effectivePermissions.isGlobalScope,
                        branchId = profile?.branchId.orEmpty(),
                        branchName = profile?.branchName.orEmpty()
                    )
                }
                AdminPortalScreen(
                    adminViewModel = adminViewModel,
                    currentActorUid = uid,
                    currentActorName = ownerName,
                    isAdminAccount = effectivePermissions.isAdmin,
                    effectivePermissions = effectivePermissions,
                    onBack = { navController.popBackStack() },
                    onShowMessage = { msg ->
                        coroutineScope.launch { snackbarHostState.showSnackbar(msg) }
                    }
                )
            }

            composable(FlmsRoutes.PENDING_OUTBOX) {
                PendingOutboxScreen(
                    offlineLeads = offlineLeads,
                    offlineTasks = offlineTasks,
                    isOnline = isOnline,
                    isSyncing = isSyncing,
                    syncingLeadId = syncingLeadId,
                    onBack = { navController.popBackStack() },
                    onSyncAll = { flmsViewModel.syncOfflineLeads(silent = false) },
                    onSyncSingle = { localId -> flmsViewModel.syncSingleOfflineLead(localId) },
                    onDeleteOfflineLead = { localId -> flmsViewModel.deleteOfflineLead(localId) },
                    onDeleteOfflineTask = { localId -> flmsViewModel.deleteOfflineTask(localId) }
                )
            }

            composable(FlmsRoutes.ADD_LEAD) {
                AddLeadFlowScreen(
                    addLeadViewModel = addLeadViewModel,
                    branches = branches,
                    areas = areas,
                    loanCatalog = loanCatalog,
                    dsaPartners = dsaPartners,
                    geoCountries = geoCountries,
                    geoStates = geoStates,
                    geoDistricts = geoDistricts,
                    masterOptions = masterOptions,
                    resolvedUiFields = resolvedUiFields,
                    formSchema = formSchema,
                    userRole = profile?.role.orEmpty(),
                    userBranchId = profile?.branchId.orEmpty(),
                    ownerName = ownerName,
                    onBranchSelected = { branch -> flmsViewModel.selectBranchForAreas(branch.id) },
                    onLeadSaved = { outcome ->
                        navController.popBackStack()
                        when (outcome) {
                            is LeadSaveOutcome.SyncedOnline -> {
                                coroutineScope.launch {
                                    snackbarHostState.showSnackbar("Lead ${outcome.leadNumber} created")
                                }
                                navController.navigate(FlmsRoutes.leadDetails(outcome.leadId)) {
                                    launchSingleTop = true
                                }
                            }
                            is LeadSaveOutcome.QueuedOffline -> {
                                coroutineScope.launch {
                                    snackbarHostState.showSnackbar("Offline: lead queued safely for sync")
                                }
                            }
                        }
                    },
                    onSavedPending = {
                        navController.popBackStack()
                        coroutineScope.launch {
                            snackbarHostState.showSnackbar("Saved as pending form")
                        }
                    },
                    onExitFlow = { navController.popBackStack() }
                )
            }

            composable(
                route = FlmsRoutes.LEAD_DETAILS,
                arguments = listOf(navArgument("leadId") { type = NavType.StringType })
            ) { entry ->
                val leadId = entry.arguments?.getString("leadId").orEmpty()
                val leadDetailState by remember(leadId) {
                    flmsViewModel.observeLeadDetail(leadId)
                }.collectAsStateWithLifecycle(initialValue = UiState.Loading)
                val history by remember(leadId) {
                    flmsViewModel.observeLeadHistory(leadId)
                }.collectAsStateWithLifecycle(initialValue = emptyList())
                val documents by remember(leadId) {
                    flmsViewModel.observeLeadDocuments(leadId)
                }.collectAsStateWithLifecycle(initialValue = emptyList())

                LeadDetailsScreen(
                    leadState = leadDetailState,
                    history = history,
                    documents = documents,
                    dsaPartners = dsaPartners,
                    resolvedUiFields = resolvedUiFields,
                    canUnmaskPan = effectivePermissions.canUnmaskPan,
                    panSectionVisible = resolvedUiFields["kyc.panUnmaskSection"]?.visible ?: true,
                    canEditLead = effectivePermissions.canEditLead,
                    canUploadKyc = effectivePermissions.canUploadKyc,
                    onUnmaskPan = { lead -> flmsViewModel.logPanUnmasked(lead) },
                    onBack = { navController.popBackStack() },
                    onOpenCalculatorForLead = { lead ->
                        navController.navigate(
                            FlmsRoutes.calculators(
                                leadId = lead.id,
                                amount = lead.loanAmount.takeIf { it > 0L } ?: 1_000_000L
                            )
                        ) {
                            launchSingleTop = true
                        }
                    },
                    onAddFollowUp = { lead, type, dueTs, dueLabel, remark, onDone ->
                        flmsViewModel.addLeadFollowUp(lead, type, dueTs, dueLabel, remark, onDone)
                    },
                    onUpdateStatus = { lead, status, remark, onDone ->
                        flmsViewModel.updateLeadStatus(lead, status, remark, onDone)
                    },
                    onEditLead = { lead, name, mobile, pan, amount, area, pin, address, scheme, onDone ->
                        flmsViewModel.updateLeadEditableFields(
                            lead = lead,
                            customerName = name,
                            mobile = mobile,
                            panNumber = pan,
                            loanAmount = amount,
                            area = area,
                            pinCode = pin,
                            addressLine = address,
                            scheme = scheme,
                            onSuccess = onDone
                        )
                    },
                    onReuploadDocument = { lead, existingDocId, docDraft ->
                        flmsViewModel.reuploadLeadDocument(lead, existingDocId, docDraft)
                    },
                    onLogCommunication = { lead, channel, outcome, remark, scheduleFollowUp, nextType, nextDueTs, nextDueLabel, onDone ->
                        flmsViewModel.logCommunicationFollowUp(
                            lead = lead,
                            channel = channel,
                            outcome = outcome,
                            remark = remark,
                            scheduleFollowUp = scheduleFollowUp,
                            nextTaskType = nextType,
                            nextDueTs = nextDueTs,
                            nextDueLabel = nextDueLabel,
                            onSuccess = onDone
                        )
                    },
                    onRecordDisbursement = { lead, sanctioned, disbursed, pct, payoutStatus, markDisbursed, remark, onDone ->
                        flmsViewModel.recordDisbursementAndPayout(
                            lead = lead,
                            sanctionedAmount = sanctioned,
                            disbursedAmount = disbursed,
                            dsaCommissionPercent = pct,
                            dsaPayoutStatus = payoutStatus,
                            markDisbursed = markDisbursed,
                            remark = remark,
                            onSuccess = onDone
                        )
                    },
                    onLogSiteVisit = { lead, lat, lng, acc, notes, onDone ->
                        flmsViewModel.logSiteVisit(lead, lat, lng, acc, notes, onDone)
                    },
                    onShowMessage = { msg ->
                        coroutineScope.launch { snackbarHostState.showSnackbar(msg) }
                    }
                )
            }

            composable(
                route = FlmsRoutes.CALCULATORS,
                arguments = listOf(
                    navArgument("leadId") {
                        type = NavType.StringType
                        defaultValue = ""
                    },
                    navArgument("amount") {
                        type = NavType.LongType
                        defaultValue = 1_000_000L
                    }
                )
            ) { entry ->
                val targetLeadId = entry.arguments?.getString("leadId").orEmpty()
                val initialAmount = entry.arguments?.getLong("amount") ?: 1_000_000L
                val preselectedLead = remember(activeLeads, targetLeadId) {
                    if (targetLeadId.isBlank()) null else activeLeads.firstOrNull { it.id == targetLeadId }
                }

                CalculatorsScreen(
                    initialLoanAmount = initialAmount,
                    preselectedLead = preselectedLead,
                    availableLeads = activeLeads,
                    onBack = { navController.popBackStack() },
                    onAttachToLead = { lead, emi, rate, tenure, foir ->
                        flmsViewModel.attachCalculatorEstimate(
                            lead = lead,
                            emiAmount = emi,
                            interestRate = rate,
                            tenureMonths = tenure,
                            foirPercent = foir,
                            onSuccess = { navController.popBackStack() }
                        )
                    }
                )
            }
        }

        if (showBottomBar) {
            FlmsBottomNavBar(
                selectedTab = selectedTab,
                onSelectTab = { tab ->
                    when (tab) {
                        MainNavTab.HOME -> navigateTopTab(FlmsRoutes.HOME)
                        MainNavTab.LEADS -> navigateTopTab(FlmsRoutes.LEADS)
                        MainNavTab.TASKS -> navigateTopTab(FlmsRoutes.TASKS)
                        MainNavTab.PROFILE -> navigateTopTab(FlmsRoutes.PROFILE)
                    }
                },
                onAddLeadClick = {
                    if (effectivePermissions.canCreateLead) {
                        addLeadViewModel.resetForm()
                        navController.navigate(FlmsRoutes.ADD_LEAD) {
                            launchSingleTop = true
                        }
                    } else {
                        coroutineScope.launch {
                            snackbarHostState.showSnackbar("Lead creation is currently disabled for your account.")
                        }
                    }
                },
                modifier = Modifier.align(Alignment.BottomCenter)
            )
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = if (showBottomBar) 90.dp else 16.dp, start = 16.dp, end = 16.dp)
        )

        if (timeoutState.showWarning) {
            AlertDialog(
                onDismissRequest = {},
                title = { Text("Session Expiring Soon") },
                text = {
                    Text(
                        "You have been inactive for 4 minutes. For enterprise security, FLMS will sign you out automatically in ${timeoutState.warningSecondsLeft}s.",
                        style = MaterialTheme.typography.bodyMedium
                    )
                },
                confirmButton = {
                    TextButton(
                        onClick = { sessionTimeoutManager.extendSession() },
                        modifier = Modifier.testTag("stay_signed_in_button")
                    ) {
                        Text("Stay Signed In", fontWeight = FontWeight.Bold)
                    }
                },
                dismissButton = {
                    TextButton(
                        onClick = {
                            sessionTimeoutManager.stop()
                            onSignOut()
                        },
                        modifier = Modifier.testTag("timeout_sign_out_button")
                    ) {
                        Text("Sign Out Now", color = MaterialTheme.colorScheme.error)
                    }
                }
            )
        }
    }
}
