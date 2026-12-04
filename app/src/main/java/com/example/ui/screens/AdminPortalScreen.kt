package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.LocationCity
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DateRangePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDateRangePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.auth.AdminProvisionResult
import com.example.data.model.EffectivePermissions
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.UiState
import com.example.data.model.buildLeadMigrationPreview
import com.example.data.repository.computeDashboardKpiComparison
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.LocalFlmsColors
import com.example.ui.viewmodel.AdminPortalViewModel
import com.example.util.MisReportExporter
import java.util.Locale

private enum class AdminPortalTab(val label: String) {
    LEADS("Team Leads & KYC"),
    SITE_VISITS("Site Visits & GPS"),
    TASKS("Team Tasks"),
    CATALOG("Branches, Geo & Config"),
    TEAM_AUTH("Team, DSAs & Access"),
    GOVERNANCE("Migration & Audit")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminPortalScreen(
    adminViewModel: AdminPortalViewModel,
    currentActorUid: String,
    currentActorName: String,
    isAdminAccount: Boolean,
    effectivePermissions: EffectivePermissions,
    onBack: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current

    val allLeadsState by adminViewModel.allLeadsState.collectAsStateWithLifecycle()
    val allUsers by adminViewModel.allUsers.collectAsStateWithLifecycle()
    val allTasks by adminViewModel.allTasks.collectAsStateWithLifecycle()
    val allSiteVisits by adminViewModel.allSiteVisits.collectAsStateWithLifecycle()
    val analyticsDateRange by adminViewModel.analyticsDateRange.collectAsStateWithLifecycle()
    val passwordResetRequests by adminViewModel.passwordResetRequests.collectAsStateWithLifecycle()
    val enterpriseAuditLogs by adminViewModel.enterpriseAuditLogs.collectAsStateWithLifecycle()
    val adminAuditLogs by adminViewModel.auditLogs.collectAsStateWithLifecycle()
    val authEvents by adminViewModel.authEvents.collectAsStateWithLifecycle()
    val branches by adminViewModel.branches.collectAsStateWithLifecycle()
    val areas by adminViewModel.areasForBranch.collectAsStateWithLifecycle()
    val geoCountries by adminViewModel.geoCountries.collectAsStateWithLifecycle()
    val geoStates by adminViewModel.geoStates.collectAsStateWithLifecycle()
    val geoDistricts by adminViewModel.geoDistricts.collectAsStateWithLifecycle()
    val masterOptions by adminViewModel.masterOptions.collectAsStateWithLifecycle()
    val uiFieldConfigs by adminViewModel.uiFieldConfigs.collectAsStateWithLifecycle()
    val permissionCatalog by adminViewModel.permissionCatalog.collectAsStateWithLifecycle()
    val formSchema by adminViewModel.formSchema.collectAsStateWithLifecycle()
    val loanCatalog by adminViewModel.loanCatalog.collectAsStateWithLifecycle()
    val dsaPartners by adminViewModel.dsaPartners.collectAsStateWithLifecycle()
    val selectedBranchId by adminViewModel.selectedBranchId.collectAsStateWithLifecycle()

    val visibleTabs = remember(effectivePermissions) {
        AdminPortalTab.entries.filter { tab ->
            when (tab) {
                AdminPortalTab.GOVERNANCE -> effectivePermissions.isGlobalScope || effectivePermissions.canViewAudit || effectivePermissions.canManageSettings
                else -> true
            }
        }
    }
    var selectedTab by remember { mutableStateOf(AdminPortalTab.LEADS) }
    var reviewingLead by remember { mutableStateOf<Lead?>(null) }
    var historyLead by remember { mutableStateOf<Lead?>(null) }
    var showExportDialog by remember { mutableStateOf(false) }
    var showAddBranch by remember { mutableStateOf(false) }
    var showAddArea by remember { mutableStateOf(false) }
    var showAddProduct by remember { mutableStateOf(false) }
    var editingCatalogItem by remember { mutableStateOf<com.example.data.model.LoanCatalogItem?>(null) }
    var showAddDsa by remember { mutableStateOf(false) }
    var showAddGeo by remember { mutableStateOf(false) }
    var showAddMasterOption by remember { mutableStateOf(false) }
    var showUiFieldEditor by remember { mutableStateOf(false) }
    var showFormBuilder by remember { mutableStateOf(false) }
    var showPermissionMatrix by remember { mutableStateOf(false) }
    var selectedMatrixRole by remember { mutableStateOf("RM") }
    var showAssignTask by remember { mutableStateOf(false) }
    var editingTask by remember { mutableStateOf<FieldTask?>(null) }
    var showProvisionDialog by remember { mutableStateOf(false) }
    var isProvisioning by remember { mutableStateOf(false) }
    var provisionResult by remember { mutableStateOf<AdminProvisionResult?>(null) }
    var showAnalyticsDatePicker by remember { mutableStateOf(false) }
    var editingUser by remember { mutableStateOf<EmployeeProfile?>(null) }

    BackHandler { onBack() }

    LaunchedEffect(adminViewModel) {
        adminViewModel.events.collect { msg -> onShowMessage(msg) }
    }
    LaunchedEffect(branches) {
        if (selectedBranchId.isBlank() && branches.isNotEmpty()) {
            adminViewModel.selectBranch(branches.first().id)
        }
    }

    val teamLeads = (allLeadsState as? UiState.Success)?.data.orEmpty()
    val totalDisbursed = remember(teamLeads) { teamLeads.sumOf { it.disbursedAmount ?: 0L } }
    val kpiComparison = remember(teamLeads, analyticsDateRange) {
        computeDashboardKpiComparison(teamLeads, analyticsDateRange)
    }
    val migrationPreview = remember(teamLeads) { buildLeadMigrationPreview(teamLeads) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    FlmsBackButton(onClick = onBack)
                    Spacer(modifier = Modifier.width(12.dp))
                    Column {
                        Text(
                            text = if (isAdminAccount) "Admin Control Portal" else "Manager Portal",
                            style = MaterialTheme.typography.titleLarge,
                            color = semantic.onHeader,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "${teamLeads.size} team leads · ${FlmsFormatters.formatCompactInr(totalDisbursed)} disbursed",
                            style = MaterialTheme.typography.bodySmall,
                            color = semantic.onHeaderMuted
                        )
                    }
                }

                if (effectivePermissions.canExportReports || isAdminAccount) {
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showExportDialog = true }
                            .testTag("admin_export_mis_button"),
                        shape = RoundedCornerShape(50),
                        color = semantic.headerGlass
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Outlined.Download, contentDescription = "Export MIS", tint = semantic.onHeader, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("MIS", style = MaterialTheme.typography.labelLarge, color = semantic.onHeader)
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                visibleTabs.forEach { tab ->
                    val selected = tab == selectedTab
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { selectedTab = tab }
                            .testTag("admin_tab_${tab.name.lowercase()}"),
                        shape = RoundedCornerShape(50),
                        color = if (selected) MaterialTheme.colorScheme.surface else semantic.headerGlass
                    ) {
                        Text(
                            text = tab.label,
                            style = MaterialTheme.typography.labelLarge,
                            color = if (selected) MaterialTheme.colorScheme.primary else semantic.onHeader,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }

        when (selectedTab) {
            AdminPortalTab.LEADS -> {
                when (allLeadsState) {
                    is UiState.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                    is UiState.Error -> Box(Modifier.fillMaxSize().padding(16.dp)) {
                        FlmsEmptyState(
                            icon = Icons.Outlined.AdminPanelSettings,
                            title = "Restricted portal",
                            subtitle = (allLeadsState as UiState.Error).message
                        )
                    }
                    is UiState.Success -> {
                        if (teamLeads.isEmpty()) {
                            Box(Modifier.fillMaxSize().padding(16.dp)) {
                                FlmsEmptyState(
                                    icon = Icons.Outlined.VerifiedUser,
                                    title = "No team leads yet",
                                    subtitle = "Leads created by field officers across your branch appear here for KYC review."
                                )
                            }
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(16.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                item {
                                    FlmsCard(cornerRadius = 18.dp) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = "Period Growth (${kpiComparison.dayCount}d)",
                                                    style = MaterialTheme.typography.titleSmall,
                                                    fontWeight = FontWeight.Bold
                                                )
                                                Text(
                                                    text = "${analyticsDateRange.startDateKey} → ${analyticsDateRange.endDateKey} vs ${kpiComparison.previousStartDateKey} → ${kpiComparison.previousEndDateKey}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                            TextButton(onClick = { showAnalyticsDatePicker = true }) {
                                                Text("Dates")
                                            }
                                        }
                                        Spacer(modifier = Modifier.height(8.dp))
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            listOf(
                                                Triple("Total Leads", "${kpiComparison.totalLeads.currentValue}", kpiComparison.totalLeads.growthPercent),
                                                Triple("Disbursed", FlmsFormatters.formatCompactInr(kpiComparison.disbursedVolume.currentValue), kpiComparison.disbursedVolume.growthPercent)
                                            ).forEach { (label, valText, pct) ->
                                                val isUp = pct > 0.05
                                                val isDown = pct < -0.05
                                                val sign = if (isUp) "+" else ""
                                                val arrow = when {
                                                    isUp -> "▲ "
                                                    isDown -> "▼ "
                                                    else -> ""
                                                }
                                                val badgeBg = when {
                                                    isUp -> semantic.successBg
                                                    isDown -> semantic.dangerBg
                                                    else -> semantic.infoBg
                                                }
                                                val badgeFg = when {
                                                    isUp -> semantic.successFg
                                                    isDown -> semantic.dangerFg
                                                    else -> semantic.infoFg
                                                }
                                                Column(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .clip(RoundedCornerShape(12.dp))
                                                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f))
                                                        .padding(10.dp)
                                                ) {
                                                    Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                                    Spacer(modifier = Modifier.height(2.dp))
                                                    Text(valText, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                                    Spacer(modifier = Modifier.height(4.dp))
                                                    StatusPill(
                                                        text = String.format(Locale.US, "%s%s%.1f%%", arrow, sign, pct),
                                                        bg = badgeBg,
                                                        fg = badgeFg
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                                items(teamLeads, key = { it.id }) { lead ->
                                    FlmsCard(
                                        onClick = { reviewingLead = lead },
                                        cornerRadius = 18.dp,
                                        modifier = Modifier.testTag("admin_lead_card_${lead.id}")
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            FlmsAvatarCircle(name = lead.customerName, size = 42.dp)
                                            Spacer(modifier = Modifier.width(12.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = lead.customerName,
                                                    style = MaterialTheme.typography.titleMedium,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                                Text(
                                                    text = "${lead.leadNumber} · Officer: ${lead.ownerName}",
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            LeadStatusBadge(status = LeadStatus.fromCode(lead.status))
                                        }
                                        HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text(
                                                text = "${FlmsFormatters.formatCompactInr(lead.loanAmount)} · ${lead.branchName}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                modifier = Modifier.weight(1f),
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Row(
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                Surface(
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(8.dp))
                                                        .clickable { historyLead = lead }
                                                        .testTag("admin_lead_history_button_${lead.id}"),
                                                    shape = RoundedCornerShape(8.dp),
                                                    color = semantic.infoBg
                                                ) {
                                                    Text(
                                                        text = "History",
                                                        style = MaterialTheme.typography.labelMedium,
                                                        color = semantic.infoFg,
                                                        fontWeight = FontWeight.SemiBold,
                                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                                    )
                                                }
                                                Text(
                                                    text = "Review →",
                                                    style = MaterialTheme.typography.labelLarge,
                                                    color = MaterialTheme.colorScheme.primary,
                                                    fontWeight = FontWeight.SemiBold
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            AdminPortalTab.SITE_VISITS -> {
                AdminSiteVisitsTabContent(
                    analyticsDateRange = analyticsDateRange,
                    allSiteVisits = allSiteVisits,
                    teamLeads = teamLeads,
                    onOpenDatePicker = { showAnalyticsDatePicker = true },
                    onSelectPresetDays = { adminViewModel.setAnalyticsPresetDays(it) }
                )
            }

            AdminPortalTab.TASKS -> {
                AdminTasksTabContent(
                    tasks = allTasks,
                    canAssignTasks = effectivePermissions.canAssignTask || effectivePermissions.canManageTasks || isAdminAccount,
                    onOpenAssignTask = { showAssignTask = true },
                    onEditTask = { editingTask = it }
                )
            }

            AdminPortalTab.CATALOG -> {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Branches (${branches.size})", style = MaterialTheme.typography.titleLarge)
                            if (effectivePermissions.canManageBranches) {
                                TextButton(onClick = { showAddBranch = true }) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add branch")
                                }
                            }
                        }
                    }
                    items(branches, key = { it.id }) { branch ->
                        val isSel = branch.id == selectedBranchId
                        FlmsCard(
                            onClick = { adminViewModel.selectBranch(branch.id) },
                            cornerRadius = 16.dp
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.LocationCity, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                    Spacer(modifier = Modifier.width(10.dp))
                                    Column {
                                        Text(branch.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                        Text("${branch.city}, ${branch.state} · ${branch.code}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                                StatusPill(
                                    text = if (isSel) "Selected" else "View areas",
                                    bg = if (isSel) semantic.successBg else semantic.infoBg,
                                    fg = if (isSel) semantic.successFg else semantic.infoFg
                                )
                            }
                        }
                    }

                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Areas (${areas.size})", style = MaterialTheme.typography.titleMedium)
                            if (effectivePermissions.canManageBranches) {
                                TextButton(onClick = { showAddArea = true }, enabled = branches.isNotEmpty()) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add area")
                                }
                            }
                        }
                    }
                    items(areas, key = { it.id }) { area ->
                        FlmsCard(cornerRadius = 14.dp) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(area.name, style = MaterialTheme.typography.titleSmall)
                                Text("PIN ${area.pinCode}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }

                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Geography (${geoCountries.size}C · ${geoStates.size}S · ${geoDistricts.size}D)", style = MaterialTheme.typography.titleMedium)
                            if (effectivePermissions.canManageGeo) {
                                TextButton(onClick = { showAddGeo = true }) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add geo")
                                }
                            }
                        }
                    }
                    if (geoCountries.isEmpty() && geoStates.isEmpty() && geoDistricts.isEmpty()) {
                        item {
                            FlmsCard(cornerRadius = 14.dp) {
                                Text(
                                    text = "No geography masters configured yet.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(geoCountries.take(8), key = { "geo_c_${it.id}" }) { country ->
                            FlmsCard(cornerRadius = 14.dp) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text("${country.name} (${country.code})", style = MaterialTheme.typography.titleSmall)
                                    StatusPill(
                                        text = if (country.active) "COUNTRY" else "INACTIVE",
                                        bg = if (country.active) semantic.infoBg else semantic.warningBg,
                                        fg = if (country.active) semantic.infoFg else semantic.warningFg
                                    )
                                }
                            }
                        }
                        items(geoStates.take(12), key = { "geo_s_${it.id}" }) { geoState ->
                            FlmsCard(cornerRadius = 14.dp) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text("${geoState.name} (${geoState.code})", style = MaterialTheme.typography.titleSmall)
                                    StatusPill(
                                        text = if (geoState.active) "STATE" else "INACTIVE",
                                        bg = if (geoState.active) semantic.successBg else semantic.warningBg,
                                        fg = if (geoState.active) semantic.successFg else semantic.warningFg
                                    )
                                }
                            }
                        }
                        items(geoDistricts.take(12), key = { "geo_d_${it.id}" }) { district ->
                            FlmsCard(cornerRadius = 14.dp) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(district.name, style = MaterialTheme.typography.titleSmall)
                                        if (district.stateName.isNotBlank()) {
                                            Text(district.stateName, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        }
                                    }
                                    StatusPill(
                                        text = if (district.active) "DISTRICT" else "INACTIVE",
                                        bg = semantic.skyBg,
                                        fg = semantic.skyFg
                                    )
                                }
                            }
                        }
                    }

                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Master Options (${masterOptions.size})", style = MaterialTheme.typography.titleMedium)
                            if (effectivePermissions.canManageSettings || isAdminAccount) {
                                TextButton(onClick = { showAddMasterOption = true }) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add option")
                                }
                            }
                        }
                    }
                    items(masterOptions.take(20), key = { it.id }) { opt ->
                        FlmsCard(cornerRadius = 14.dp) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(opt.label, style = MaterialTheme.typography.titleSmall)
                                Text("${opt.optionType} · ${opt.code}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }

                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Loan catalog (${loanCatalog.size})", style = MaterialTheme.typography.titleLarge)
                            if (effectivePermissions.canManageProducts) {
                                TextButton(onClick = { showAddProduct = true }) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add product")
                                }
                            }
                        }
                    }
                    items(loanCatalog.sortedBy { it.displayOrder }, key = { it.id }) { item ->
                        FlmsCard(
                            onClick = if (effectivePermissions.canManageProducts) ({
                                editingCatalogItem = item
                                showAddProduct = true
                            }) else null,
                            cornerRadius = 14.dp
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "${item.product} (${item.productCode})" + if (item.scheme.isNotBlank()) " · ${item.scheme}" else "",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                                if (effectivePermissions.canManageProducts) {
                                    Text("Edit", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                            Text(
                                text = "${item.productType} · ${item.productCategory} · ${item.purpose} / ${item.subPurpose}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "${FlmsFormatters.formatCompactInr(item.safeMinAmount)} - ${FlmsFormatters.formatCompactInr(item.safeMaxAmount)} · ${item.minInterestRate}%-${item.maxInterestRate}% · ${item.minTenureMonths}-${item.maxTenureMonths}m",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
            }

            AdminPortalTab.TEAM_AUTH -> {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    adminAccessGovernanceSection(
                        effectivePermissions = effectivePermissions,
                        resetRequests = passwordResetRequests,
                        permissionCatalog = permissionCatalog,
                        uiFieldConfigs = uiFieldConfigs,
                        formSchemaFieldsCount = formSchema?.fields?.size ?: 0,
                        onOpenProvisionDialog = { showProvisionDialog = true },
                        onResolveReset = { req, status ->
                            adminViewModel.resolvePasswordResetRequest(req, currentActorName, status, "Processed by $currentActorName")
                        },
                        onToggleFeatureKillSwitch = { key, enabled ->
                            adminViewModel.toggleFeatureKillSwitch(key, enabled, currentActorName)
                        },
                        onToggleRolePermission = { role, key, allow ->
                            adminViewModel.setRolePermission(role, key, allow, currentActorName)
                        },
                        onOpenUiFieldEditor = { showUiFieldEditor = true },
                        onOpenPermissionMatrix = { showPermissionMatrix = true },
                        onOpenFormBuilder = { showFormBuilder = true }
                    )

                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("DSA partners (${dsaPartners.size})", style = MaterialTheme.typography.titleLarge)
                            if (effectivePermissions.canManageDsa || effectivePermissions.canManageSettings || effectivePermissions.canManageProducts || isAdminAccount) {
                                TextButton(onClick = { showAddDsa = true }) {
                                    Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Text("Add DSA")
                                }
                            }
                        }
                    }
                    items(dsaPartners, key = { it.id }) { dsa ->
                        FlmsCard(cornerRadius = 16.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("${dsa.dsaCode} · ${dsa.name}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                    Text("${dsa.branchName} · ${FlmsFormatters.maskMobile(dsa.mobile)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                StatusPill(text = "${dsa.commissionRatePercent}% fee", bg = semantic.warningBg, fg = semantic.warningFg)
                            }
                        }
                    }

                    item {
                        Text("Field team (${allUsers.size})", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 8.dp))
                    }
                    items(allUsers, key = { it.userId }) { user ->
                        FlmsCard(
                            onClick = if (effectivePermissions.canManageEmployees || isAdminAccount) ({ editingUser = user }) else null,
                            cornerRadius = 16.dp
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                    FlmsAvatarCircle(name = user.name, size = 38.dp)
                                    Spacer(modifier = Modifier.width(10.dp))
                                    Column {
                                        Text(user.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                        Text("${user.designation} · ${user.branchName} · ${user.status}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                                StatusPill(text = user.role, bg = semantic.infoBg, fg = semantic.infoFg)
                            }
                        }
                    }
                }
            }

            AdminPortalTab.GOVERNANCE -> {
                AdminGovernanceTabContent(
                    migrationPreview = migrationPreview,
                    enterpriseAuditLogs = enterpriseAuditLogs,
                    adminAuditLogs = adminAuditLogs,
                    authEvents = authEvents,
                    canManageSettings = effectivePermissions.canManageSettings || isAdminAccount,
                    onRunMigration = { adminViewModel.runLegacyLeadMigration(currentActorName) }
                )
            }
        }
    }

    reviewingLead?.let { lead ->
        val docs by remember(lead.id) { adminViewModel.observeLeadDocuments(lead.id) }
            .collectAsStateWithLifecycle(initialValue = emptyList())
        AdminLeadReviewDialog(
            lead = lead,
            documents = docs,
            teamUsers = allUsers,
            reviewerName = currentActorName,
            onDismiss = { reviewingLead = null },
            onReviewDoc = { doc, status, reason ->
                adminViewModel.reviewDocument(lead, doc, currentActorName, status, reason)
            },
            onUpdateAndReassign = { status, owner, sanctioned, markDisbursed, remark ->
                adminViewModel.updateAndReassignLead(lead, currentActorName, status, owner, sanctioned, markDisbursed, remark) {
                    reviewingLead = null
                }
            }
        )
    }

    historyLead?.let { lead ->
        val historyEntries by remember(lead.id) { adminViewModel.observeLeadHistory(lead.id) }
            .collectAsStateWithLifecycle(initialValue = emptyList())
        AdminLeadHistoryModalDialog(
            lead = lead,
            history = historyEntries,
            onDismiss = { historyLead = null }
        )
    }

    if (showAddBranch) {
        AddBranchDialog(
            onDismiss = { showAddBranch = false },
            onSave = { name, code, city, state ->
                adminViewModel.upsertBranch(name, code, city, state) { showAddBranch = false }
            }
        )
    }

    if (showAddArea) {
        AddAreaDialog(
            branches = branches,
            onDismiss = { showAddArea = false },
            onSave = { branchId, name, pin ->
                adminViewModel.upsertArea(branchId, name, pin) { showAddArea = false }
            }
        )
    }

    if (showAddProduct) {
        AddCatalogItemDialog(
            existingItem = editingCatalogItem,
            onDismiss = {
                showAddProduct = false
                editingCatalogItem = null
            },
            onSave = { form ->
                adminViewModel.upsertLoanCatalogItem(
                    productType = form.productType,
                    productCategory = form.productCategory,
                    product = form.product,
                    productCode = form.productCode,
                    purpose = form.purpose,
                    subPurpose = form.subPurpose,
                    itemId = form.itemId,
                    scheme = form.scheme,
                    minLoanAmount = form.minLoanAmount,
                    maxLoanAmount = form.maxLoanAmount,
                    minInterestRate = form.minInterestRate,
                    maxInterestRate = form.maxInterestRate,
                    minTenureMonths = form.minTenureMonths,
                    maxTenureMonths = form.maxTenureMonths,
                    displayOrder = form.displayOrder,
                    applicableRoles = form.applicableRoles,
                    applicableBranches = form.applicableBranches
                ) {
                    showAddProduct = false
                    editingCatalogItem = null
                }
            }
        )
    }

    if (showAddDsa) {
        AddDsaDialog(
            branches = branches,
            onDismiss = { showAddDsa = false },
            onSave = { code, name, mobile, branchId, branchName, fee ->
                adminViewModel.upsertDsaPartner(code, name, mobile, branchId, branchName, fee) { showAddDsa = false }
            }
        )
    }

    if (showAddGeo) {
        AddGeoItemDialog(
            countries = geoCountries,
            states = geoStates,
            onDismiss = { showAddGeo = false },
            onAddCountry = { name, code -> adminViewModel.upsertGeoCountry(name, code) { showAddGeo = false } },
            onAddState = { countryId, name, code -> adminViewModel.upsertGeoState(countryId, name, code) { showAddGeo = false } },
            onAddDistrict = { stateId, stateName, name -> adminViewModel.upsertGeoDistrict(stateId, stateName, name) { showAddGeo = false } }
        )
    }

    if (showAddMasterOption) {
        AddMasterOptionDialog(
            onDismiss = { showAddMasterOption = false },
            onSave = { type, code, label ->
                adminViewModel.upsertMasterOption(type, code, label) { showAddMasterOption = false }
            }
        )
    }

    if (showUiFieldEditor) {
        EditUiFieldRuleDialog(
            uiFieldConfigs = uiFieldConfigs,
            onDismiss = { showUiFieldEditor = false },
            onSave = { tType, tId, key, rule ->
                adminViewModel.upsertUiFieldRule(tType, tId, key, rule) { showUiFieldEditor = false }
            }
        )
    }

    if (showFormBuilder) {
        FormSchemaBuilderDialog(
            formSchema = formSchema,
            onDismiss = { showFormBuilder = false },
            onPublish = { fields, nextVersion ->
                adminViewModel.saveFormSchema(fields, nextVersion, currentActorName) {
                    showFormBuilder = false
                }
            }
        )
    }

    if (showPermissionMatrix) {
        val rolePerms by remember(selectedMatrixRole) {
            adminViewModel.observeRolePermissions(selectedMatrixRole)
        }.collectAsStateWithLifecycle(initialValue = emptyMap())
        RolePermissionMatrixDialog(
            selectedRole = selectedMatrixRole,
            onSelectRole = { selectedMatrixRole = it },
            permissionCatalog = permissionCatalog,
            rolePermissions = rolePerms,
            onToggleRolePermission = { role, key, allow ->
                adminViewModel.setRolePermission(role, key, allow, currentActorName)
            },
            onToggleFeatureKillSwitch = { key, enabled ->
                adminViewModel.toggleFeatureKillSwitch(key, enabled, currentActorName)
            },
            onDismiss = { showPermissionMatrix = false }
        )
    }

    if (showAssignTask) {
        AssignTaskDialog(
            teamUsers = allUsers,
            leads = teamLeads,
            onDismiss = { showAssignTask = false },
            onSave = { assignee, title, desc, tType, prio, dueTs, dueLbl, lead ->
                adminViewModel.createOrAssignTeamTask(
                    assignee = assignee,
                    assignerName = currentActorName,
                    title = title,
                    description = desc,
                    taskType = tType,
                    priority = prio,
                    dueTimestamp = dueTs,
                    dueLabel = dueLbl,
                    lead = lead
                ) { showAssignTask = false }
            }
        )
    }

    editingTask?.let { task ->
        EditTaskAdminDialog(
            task = task,
            teamUsers = allUsers,
            onDismiss = { editingTask = null },
            onSave = { status, prio, assignee ->
                adminViewModel.updateTeamTask(task, currentActorName, status, prio, assignee) {
                    editingTask = null
                }
            }
        )
    }

    if (showProvisionDialog) {
        ProvisionEmployeeDialog(
            branches = branches,
            isSubmitting = isProvisioning,
            onDismiss = { showProvisionDialog = false },
            onSubmit = { input ->
                isProvisioning = true
                adminViewModel.provisionEmployeeAccount(
                    context = context,
                    adminUid = currentActorUid,
                    adminName = currentActorName,
                    loginId = input.loginId,
                    name = input.name,
                    mobile = input.mobile,
                    contactEmail = input.contactEmail,
                    role = input.role,
                    designation = input.designation,
                    department = input.department,
                    branchId = input.branchId,
                    branchName = input.branchName,
                    reportsTo = input.reportsTo,
                    monthlyTarget = input.monthlyTarget,
                    temporaryPassword = input.temporaryPassword
                ) { res ->
                    isProvisioning = false
                    res.onSuccess { created ->
                        showProvisionDialog = false
                        provisionResult = created
                    }
                }
            }
        )
    }

    provisionResult?.let { created ->
        ProvisionResultOnceDialog(
            result = created,
            onDismiss = { provisionResult = null },
            onCopied = onShowMessage
        )
    }

    editingUser?.let { targetUser ->
        ManageEmployeeAccessDialog(
            user = targetUser,
            currentActorUid = currentActorUid,
            canManageAdmins = effectivePermissions.canManageAdmins,
            onDismiss = { editingUser = null },
            onSaveRoleAndTarget = { role, target, volTarget ->
                adminViewModel.updateUserRoleAndTarget(targetUser, role, target, volTarget) {
                    editingUser = null
                }
            },
            onChangeStatus = { newStatus, reason ->
                adminViewModel.toggleEmployeeStatus(targetUser, newStatus, currentActorName, reason)
                editingUser = null
            },
            onToggleAdminPrivilege = { makeAdmin, reason ->
                adminViewModel.grantOrRevokeAdminPrivilege(targetUser, makeAdmin, currentActorName, reason)
                editingUser = null
            }
        )
    }

    if (showExportDialog) {
        MisExportDialog(
            onDismiss = { showExportDialog = false },
            onExportCsv = {
                showExportDialog = false
                MisReportExporter.exportLeadsCsv(context, teamLeads, "FLMS Team MIS Report")
                    .onSuccess { uri ->
                        MisReportExporter.shareExportedFile(context, uri, "text/csv", "FLMS Team MIS (CSV)")
                    }
            },
            onExportPdf = {
                showExportDialog = false
                MisReportExporter.exportLeadsPdf(
                    context = context,
                    leads = teamLeads,
                    reportTitle = "FLMS Team MIS Summary",
                    officerOrScope = "Manager Portal · $currentActorName"
                ).onSuccess { uri ->
                    MisReportExporter.shareExportedFile(context, uri, "application/pdf", "FLMS Team MIS (PDF)")
                }
            }
        )
    }

    if (showAnalyticsDatePicker) {
        val dateRangePickerState = rememberDateRangePickerState()
        DatePickerDialog(
            onDismissRequest = { showAnalyticsDatePicker = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        val start = dateRangePickerState.selectedStartDateMillis
                        val end = dateRangePickerState.selectedEndDateMillis ?: start
                        if (start != null && end != null) {
                            adminViewModel.setAnalyticsPickerRange(start, end)
                        }
                        showAnalyticsDatePicker = false
                    },
                    enabled = dateRangePickerState.selectedStartDateMillis != null
                ) {
                    Text("Apply")
                }
            },
            dismissButton = {
                TextButton(onClick = { showAnalyticsDatePicker = false }) {
                    Text("Cancel")
                }
            }
        ) {
            DateRangePicker(
                state = dateRangePickerState,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(420.dp)
            )
        }
    }
}
