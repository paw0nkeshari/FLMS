package com.example.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AssignmentTurnedIn
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.LockReset
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Rule
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.AdminAuditLogEntry
import com.example.data.model.AuditLogEntry
import com.example.data.model.AuthEventEntry
import com.example.data.model.EffectivePermissions
import com.example.data.model.FieldTask
import com.example.data.model.Lead
import com.example.data.model.LeadMigrationPreview
import com.example.data.model.PasswordResetRequest
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.SiteVisitLog
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.UiFieldCatalog
import com.example.data.model.UiFieldConfigDoc
import com.example.data.repository.AnalyticsDateRange
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.SiteVisitsMapPanel
import com.example.ui.components.StatusPill
import com.example.ui.components.resolveSiteVisitLeadStatus
import com.example.ui.theme.LocalFlmsColors
import java.text.SimpleDateFormat
import java.util.Locale

@Composable
fun AdminSiteVisitsTabContent(
    analyticsDateRange: AnalyticsDateRange,
    allSiteVisits: List<SiteVisitLog>,
    teamLeads: List<Lead>,
    onOpenDatePicker: () -> Unit,
    onSelectPresetDays: (Int) -> Unit
) {
    val semantic = LocalFlmsColors.current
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
                            text = "Analytics & Site Visit Window",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "${analyticsDateRange.startDateKey} → ${analyticsDateRange.endDateKey}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .clickable(onClick = onOpenDatePicker)
                            .testTag("site_visits_custom_date_range_button"),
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
                        val isSelected = analyticsDateRange.presetDays == days
                        Surface(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .clickable { onSelectPresetDays(days) }
                                .testTag("analytics_preset_${days}d"),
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

        item {
            SiteVisitsMapPanel(
                siteVisits = allSiteVisits,
                leads = teamLeads,
                title = "Customer GPS Site Visits (${allSiteVisits.size})"
            )
        }

        if (allSiteVisits.isEmpty()) {
            item {
                FlmsEmptyState(
                    icon = Icons.Outlined.LocationOn,
                    title = "No GPS site visits in range",
                    subtitle = "Verified customer visit check-ins logged by field officers appear here."
                )
            }
        } else {
            items(allSiteVisits.take(40), key = { it.id }) { visit ->
                FlmsCard(cornerRadius = 16.dp) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "${visit.ownerName} → ${visit.customerName} (${visit.leadNumber})",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = buildString {
                                    append("${"%.5f".format(visit.latitude)}, ${"%.5f".format(visit.longitude)}")
                                    visit.distanceFromLeadMeters?.let { append(" · ${it}m from lead GPS") }
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = semantic.infoFg
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        LeadStatusBadge(status = resolveSiteVisitLeadStatus(visit, teamLeads))
                    }
                    if (visit.notes.isNotBlank()) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(visit.notes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
fun AdminTasksTabContent(
    tasks: List<FieldTask>,
    canAssignTasks: Boolean,
    onOpenAssignTask: () -> Unit,
    onEditTask: (FieldTask) -> Unit
) {
    val semantic = LocalFlmsColors.current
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
                Text("Team Tasks (${tasks.size})", style = MaterialTheme.typography.titleLarge)
                if (canAssignTasks) {
                    TextButton(
                        onClick = onOpenAssignTask,
                        modifier = Modifier.testTag("admin_assign_task_button")
                    ) {
                        Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Text("Assign task")
                    }
                }
            }
        }

        if (tasks.isEmpty()) {
            item {
                FlmsEmptyState(
                    icon = Icons.Outlined.AssignmentTurnedIn,
                    title = "No team tasks yet",
                    subtitle = "Assign follow-ups, KYC checks, or site visit tasks to branch officers."
                )
            }
        } else {
            items(tasks, key = { it.id }) { task ->
                val overdue = task.isOverdue()
                val status = task.resolvedStatus
                val priority = TaskPriority.fromCode(task.priority)
                FlmsCard(
                    onClick = if (canAssignTasks) ({ onEditTask(task) }) else null,
                    cornerRadius = 16.dp
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(task.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(
                                text = "${task.ownerName} · ${task.branchName.ifBlank { "Branch" }} · Due ${task.dueLabel.ifBlank { "—" }}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (overdue) {
                                StatusPill(text = "OVERDUE", bg = semantic.dangerBg, fg = semantic.dangerFg)
                            }
                            StatusPill(
                                text = status.label,
                                bg = when (status) {
                                    TaskProgressStatus.COMPLETED -> semantic.successBg
                                    TaskProgressStatus.IN_PROGRESS -> semantic.infoBg
                                    TaskProgressStatus.OPEN -> semantic.warningBg
                                },
                                fg = when (status) {
                                    TaskProgressStatus.COMPLETED -> semantic.successFg
                                    TaskProgressStatus.IN_PROGRESS -> semantic.infoFg
                                    TaskProgressStatus.OPEN -> semantic.warningFg
                                }
                            )
                        }
                    }
                    if (task.description.isNotBlank() || task.leadNumber.isNotBlank()) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = listOfNotNull(
                                task.leadNumber.takeIf { it.isNotBlank() }?.let { "Lead $it (${task.customerName})" },
                                "Priority: ${priority.label}",
                                task.description.takeIf { it.isNotBlank() }
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }
}

fun LazyListScope.adminAccessGovernanceSection(
    effectivePermissions: EffectivePermissions,
    resetRequests: List<PasswordResetRequest>,
    permissionCatalog: Map<String, PermissionCatalogEntry>,
    uiFieldConfigs: Map<String, UiFieldConfigDoc>,
    formSchemaFieldsCount: Int = 0,
    onOpenProvisionDialog: () -> Unit,
    onResolveReset: (PasswordResetRequest, String) -> Unit,
    onToggleFeatureKillSwitch: (String, Boolean) -> Unit,
    onToggleRolePermission: (String, String, Boolean) -> Unit,
    onOpenUiFieldEditor: () -> Unit,
    onOpenPermissionMatrix: () -> Unit = {},
    onOpenFormBuilder: () -> Unit = {}
) {
    if (effectivePermissions.canManageEmployees) {
        item {
            FlmsCard(cornerRadius = 18.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Employee Account Provisioning", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(
                            text = "Provision employee accounts from an authorized Admin workstation via the Web Admin Control Panel.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Button(
                        onClick = onOpenProvisionDialog,
                        modifier = Modifier.testTag("admin_open_provision_button")
                    ) {
                        Icon(Icons.Outlined.PersonAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Setup Guide")
                    }
                }
            }
        }
    }

    if (effectivePermissions.isGlobalScope && resetRequests.isNotEmpty()) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
                Icon(Icons.Outlined.LockReset, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Password Reset Requests (${resetRequests.size})", style = MaterialTheme.typography.titleLarge)
            }
        }
        items(resetRequests.take(20), key = { it.id }) { req ->
            val isPending = req.status.equals("PENDING", ignoreCase = true)
            FlmsCard(cornerRadius = 16.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("${req.loginId} · ${req.employeeName.ifBlank { "Employee" }}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Text(req.contactNote.ifBlank { "Via ${req.portal}" }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    StatusPill(
                        text = req.status,
                        bg = if (isPending) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
                        fg = if (isPending) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSecondaryContainer
                    )
                }
                if (isPending && effectivePermissions.canManageEmployees) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { onResolveReset(req, "RESOLVED") }) { Text("Mark Resolved") }
                        TextButton(onClick = { onResolveReset(req, "REJECTED") }) { Text("Reject") }
                    }
                }
            }
        }
    }

    if (effectivePermissions.canManagePermissions) {
        item {
            FlmsCard(cornerRadius = 18.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Outlined.Rule, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(modifier = Modifier.width(8.dp))
                        Column {
                            Text("Dynamic Form Builder ($formSchemaFieldsCount fields)", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text("Add, reorder & validate dynamic lead/KYC fields across Android & Web", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    TextButton(
                        onClick = onOpenFormBuilder,
                        modifier = Modifier.testTag("admin_open_form_builder_button")
                    ) { Text("Builder") }
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Outlined.Rule, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(modifier = Modifier.width(8.dp))
                        Column {
                            Text("UI Field Rules (${uiFieldConfigs.size} targets)", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text("${UiFieldCatalog.items.size} core lead/KYC fields configurable per role", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    TextButton(onClick = onOpenUiFieldEditor) { Text("Edit Rules") }
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Outlined.Security, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(modifier = Modifier.width(8.dp))
                        Column {
                            Text("Role Permission Matrix", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text("Configure per-role ALLOW/DENY for RM, LO, BM, CPA, COO, CEO", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    TextButton(
                        onClick = onOpenPermissionMatrix,
                        modifier = Modifier.testTag("admin_open_permission_matrix_button")
                    ) { Text("Matrix") }
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp))

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Security, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Global Feature Kill Switches", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                }
                Spacer(modifier = Modifier.height(6.dp))
                val keySwitches = listOf(
                    "leads.create" to "Lead Creation",
                    "kyc.upload" to "KYC Document Upload",
                    "kyc.pan_unmask" to "PAN Unmasking",
                    "calculators.use" to "EMI & FOIR Calculators",
                    "reports.export" to "MIS Report Export"
                )
                keySwitches.forEach { (permKey, label) ->
                    val enabled = permissionCatalog[permKey]?.featureEnabled ?: true
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(label, style = MaterialTheme.typography.bodyMedium)
                            Text(permKey, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(
                            checked = enabled,
                            onCheckedChange = { onToggleFeatureKillSwitch(permKey, it) }
                        )
                    }
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                Text("Quick Role Permission Actions (BM)", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    TextButton(onClick = { onToggleRolePermission("BM", "leads.reassign", true) }) { Text("Allow BM Reassign") }
                    TextButton(onClick = { onToggleRolePermission("BM", "kyc.pan_unmask", false) }) { Text("Deny BM PAN Unmask") }
                    TextButton(onClick = { onToggleRolePermission("RM", "reports.export", true) }) { Text("Allow RM Export") }
                }
            }
        }
    }
}

@Composable
fun AdminGovernanceTabContent(
    migrationPreview: LeadMigrationPreview,
    enterpriseAuditLogs: List<AuditLogEntry>,
    adminAuditLogs: List<AdminAuditLogEntry>,
    authEvents: List<AuthEventEntry>,
    canManageSettings: Boolean,
    onRunMigration: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val fmt = remember { SimpleDateFormat("dd MMM HH:mm", Locale.getDefault()) }
    var auditFilter by remember { mutableStateOf("AUDIT_LOG") }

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
                        Text("4-Status Lead Governance", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(
                            text = if (migrationPreview.legacyCount == 0) {
                                "All ${migrationPreview.totalScanned} scanned leads use canonical statuses (OPEN, PENDING, APPROVED, REJECTED)."
                            } else {
                                "${migrationPreview.legacyCount} of ${migrationPreview.totalScanned} leads have legacy statuses awaiting safe normalization."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (canManageSettings && migrationPreview.legacyCount > 0) {
                        Button(onClick = onRunMigration) {
                            Icon(Icons.Outlined.Sync, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Normalize")
                        }
                    }
                }
                if (migrationPreview.legacyCount > 0) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = migrationPreview.countByCurrentStatus.entries.joinToString(" · ") { "${it.key}: ${it.value}" },
                        style = MaterialTheme.typography.labelSmall,
                        color = semantic.warningFg
                    )
                }
            }
        }

        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(
                    "AUDIT_LOG" to "AuditLog (${enterpriseAuditLogs.size})",
                    "ADMIN_AUDIT" to "Admin Audit (${adminAuditLogs.size})",
                    "AUTH_EVENTS" to "Auth Events (${authEvents.size})"
                ).forEach { (key, label) ->
                    val selected = auditFilter == key
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { auditFilter = key },
                        shape = RoundedCornerShape(50),
                        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelMedium,
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }

        when (auditFilter) {
            "AUDIT_LOG" -> {
                if (enterpriseAuditLogs.isEmpty()) {
                    item {
                        FlmsEmptyState(
                            icon = Icons.Outlined.History,
                            title = "No AuditLog entries yet",
                            subtitle = "Critical actions across Android, Staff Web, and Admin Panel are recorded here."
                        )
                    }
                } else {
                    items(enterpriseAuditLogs, key = { it.id }) { log ->
                        val timeText = log.timestamp?.toDate()?.let { fmt.format(it) } ?: "Pending"
                        FlmsCard(cornerRadius = 16.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                StatusPill(text = log.portal, bg = semantic.infoBg, fg = semantic.infoFg)
                                Text(timeText, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(log.actionDescription, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Actor: ${log.actorName.ifBlank { log.userId }} (${log.userId.take(10)}) · ${log.category}/${log.action}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            "ADMIN_AUDIT" -> {
                items(adminAuditLogs, key = { it.id }) { log ->
                    val timeText = log.createdAt?.toDate()?.let { fmt.format(it) } ?: "Pending"
                    FlmsCard(cornerRadius = 16.dp) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${log.targetType} · ${log.action}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(timeText, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(log.reason, style = MaterialTheme.typography.bodySmall)
                        Text("By ${log.actorName}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }

            else -> {
                items(authEvents, key = { it.id }) { ev ->
                    val timeText = ev.createdAt?.toDate()?.let { fmt.format(it) } ?: "Pending"
                    FlmsCard(cornerRadius = 16.dp) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${ev.outcome} · ${ev.loginId.ifBlank { ev.email }}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text("$timeText · ${ev.portal}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (ev.detail.isNotBlank()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(ev.detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}
