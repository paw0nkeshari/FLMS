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
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.LocationCity
import androidx.compose.material.icons.outlined.PeopleOutline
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
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.UiState
import com.example.data.repository.computeDashboardKpiComparison
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.SiteVisitsMapPanel
import com.example.ui.components.StatusPill
import com.example.ui.components.resolveSiteVisitLeadStatus
import com.example.ui.theme.LocalFlmsColors
import com.example.ui.viewmodel.AdminPortalViewModel
import com.example.util.MisReportExporter
import java.util.Locale

private enum class AdminPortalTab(val label: String) {
    LEADS("Team Leads & KYC"),
    CATALOG("Branches & Products"),
    DSA_TEAM("DSAs & Team"),
    ATTENDANCE("Field Attendance")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminPortalScreen(
    adminViewModel: AdminPortalViewModel,
    currentActorName: String,
    isAdminAccount: Boolean,
    onBack: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current

    val allLeadsState by adminViewModel.allLeadsState.collectAsStateWithLifecycle()
    val allUsers by adminViewModel.allUsers.collectAsStateWithLifecycle()
    val allAttendance by adminViewModel.allAttendance.collectAsStateWithLifecycle()
    val allSiteVisits by adminViewModel.allSiteVisits.collectAsStateWithLifecycle()
    val attendanceDateRange by adminViewModel.attendanceDateRange.collectAsStateWithLifecycle()
    val branches by adminViewModel.branches.collectAsStateWithLifecycle()
    val areas by adminViewModel.areasForBranch.collectAsStateWithLifecycle()
    val loanCatalog by adminViewModel.loanCatalog.collectAsStateWithLifecycle()
    val dsaPartners by adminViewModel.dsaPartners.collectAsStateWithLifecycle()
    val selectedBranchId by adminViewModel.selectedBranchId.collectAsStateWithLifecycle()

    var selectedTab by remember { mutableStateOf(AdminPortalTab.LEADS) }
    var reviewingLead by remember { mutableStateOf<Lead?>(null) }
    var historyLead by remember { mutableStateOf<Lead?>(null) }
    var showExportDialog by remember { mutableStateOf(false) }
    var showAddBranch by remember { mutableStateOf(false) }
    var showAddArea by remember { mutableStateOf(false) }
    var showAddProduct by remember { mutableStateOf(false) }
    var showAddDsa by remember { mutableStateOf(false) }
    var showAttendanceDatePicker by remember { mutableStateOf(false) }
    var editingUser by remember { mutableStateOf<com.example.data.model.EmployeeProfile?>(null) }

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
    val kpiComparison = remember(teamLeads, attendanceDateRange) {
        computeDashboardKpiComparison(teamLeads, attendanceDateRange)
    }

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
                            text = "Manager & Admin Portal",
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

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                AdminPortalTab.entries.forEach { tab ->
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
                                                    text = "${attendanceDateRange.startDateKey} → ${attendanceDateRange.endDateKey} vs ${kpiComparison.previousStartDateKey} → ${kpiComparison.previousEndDateKey}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                            TextButton(onClick = { showAttendanceDatePicker = true }) {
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
                            TextButton(onClick = { showAddBranch = true }) {
                                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Text("Add branch")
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
                            TextButton(onClick = { showAddArea = true }, enabled = branches.isNotEmpty()) {
                                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Text("Add area")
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
                            Text("Loan catalog (${loanCatalog.size})", style = MaterialTheme.typography.titleLarge)
                            TextButton(onClick = { showAddProduct = true }) {
                                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Text("Add product")
                            }
                        }
                    }
                    items(loanCatalog, key = { it.id }) { item ->
                        FlmsCard(cornerRadius = 14.dp) {
                            Text("${item.product} (${item.productCode})", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            Text("${item.productType} · ${item.productCategory} · ${item.purpose} / ${item.subPurpose}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }

            AdminPortalTab.DSA_TEAM -> {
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
                            Text("DSA partners (${dsaPartners.size})", style = MaterialTheme.typography.titleLarge)
                            TextButton(onClick = { showAddDsa = true }) {
                                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                                Text("Add DSA")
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
                            onClick = if (isAdminAccount) ({ editingUser = user }) else null,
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
                                        Text("${user.designation} · ${user.branchName}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                                StatusPill(text = user.role, bg = semantic.infoBg, fg = semantic.infoFg)
                            }
                        }
                    }
                }
            }

            AdminPortalTab.ATTENDANCE -> {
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
                                        text = "Date Range Filter",
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = "${attendanceDateRange.startDateKey} → ${attendanceDateRange.endDateKey}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                Surface(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(12.dp))
                                        .clickable { showAttendanceDatePicker = true }
                                        .testTag("attendance_custom_date_range_button"),
                                    shape = RoundedCornerShape(12.dp),
                                    color = MaterialTheme.colorScheme.primaryContainer
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.DateRange,
                                            contentDescription = "Select custom date range",
                                            tint = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.size(16.dp)
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = "Pick Dates",
                                            style = MaterialTheme.typography.labelLarge,
                                            color = MaterialTheme.colorScheme.primary,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                            Spacer(modifier = Modifier.height(10.dp))
                            Row(
                                modifier = Modifier.horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                listOf(1 to "Today", 7 to "7 Days", 30 to "30 Days").forEach { (days, label) ->
                                    val isSelected = attendanceDateRange.presetDays == days
                                    Surface(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .clickable { adminViewModel.setAttendancePresetDays(days) }
                                            .testTag("attendance_preset_${days}d"),
                                        shape = RoundedCornerShape(50),
                                        color = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
                                    ) {
                                        Text(
                                            text = label,
                                            style = MaterialTheme.typography.labelMedium,
                                            color = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }

                    item { Text("Team attendance (${allAttendance.size})", style = MaterialTheme.typography.titleLarge) }
                    if (allAttendance.isEmpty()) {
                        item {
                            FlmsEmptyState(
                                icon = Icons.Outlined.PeopleOutline,
                                title = "No shift check-ins in range",
                                subtitle = "No attendance records matched ${attendanceDateRange.startDateKey} to ${attendanceDateRange.endDateKey}."
                            )
                        }
                    } else {
                        items(allAttendance.take(25), key = { it.id }) { rec ->
                            FlmsCard(cornerRadius = 16.dp) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Column {
                                        Text(rec.employeeName, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                        Text("${rec.dateKey} · ${rec.branchName} · ${rec.visitCount} visit(s)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                    StatusPill(
                                        text = if (rec.status == "CHECKED_OUT") "Checked out" else "Active",
                                        bg = if (rec.status == "CHECKED_OUT") semantic.successBg else semantic.infoBg,
                                        fg = if (rec.status == "CHECKED_OUT") semantic.successFg else semantic.infoFg
                                    )
                                }
                            }
                        }
                    }

                    item { Text("Recent site visits (${allSiteVisits.size})", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 6.dp)) }
                    item {
                        SiteVisitsMapPanel(
                            siteVisits = allSiteVisits,
                            leads = teamLeads,
                            title = "Team Site Visits Map"
                        )
                    }
                    items(allSiteVisits.take(20), key = { it.id }) { visit ->
                        FlmsCard(cornerRadius = 16.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "${visit.ownerName} → ${visit.customerName} (${visit.leadNumber})",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                LeadStatusBadge(status = resolveSiteVisitLeadStatus(visit, teamLeads))
                            }
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(visit.notes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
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
            onUpdateAndReassign = { status, owner, sanctioned, remark ->
                adminViewModel.updateAndReassignLead(lead, currentActorName, status, owner, sanctioned, remark) {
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
            onDismiss = { showAddProduct = false },
            onSave = { pType, cat, prod, code, purp, sub ->
                adminViewModel.upsertLoanCatalogItem(pType, cat, prod, code, purp, sub) { showAddProduct = false }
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

    editingUser?.let { targetUser ->
        EditUserRoleTargetDialog(
            user = targetUser,
            onDismiss = { editingUser = null },
            onSave = { role, target, volTarget ->
                adminViewModel.updateUserRoleAndTarget(targetUser, role, target, volTarget) {
                    editingUser = null
                }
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

    if (showAttendanceDatePicker) {
        val dateRangePickerState = rememberDateRangePickerState()
        DatePickerDialog(
            onDismissRequest = { showAttendanceDatePicker = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        val start = dateRangePickerState.selectedStartDateMillis
                        val end = dateRangePickerState.selectedEndDateMillis ?: start
                        if (start != null && end != null) {
                            adminViewModel.setAttendancePickerRange(start, end)
                        }
                        showAttendanceDatePicker = false
                    },
                    enabled = dateRangePickerState.selectedStartDateMillis != null
                ) {
                    Text("Apply")
                }
            },
            dismissButton = {
                TextButton(onClick = { showAttendanceDatePicker = false }) {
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
