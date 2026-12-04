package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.PendingFormEntity
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.UiState
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import com.example.util.MisReportExporter

enum class PipelineFilter(val label: String) {
    DRAFT_FORMS("Draft forms"),
    OPEN_LEAD("Open lead"),
    PENDING_LEAD("Pending lead"),
    APPROVED("Approved lead"),
    REJECTED("Rejected lead"),
    DISBURSED("Disbursed")
}

@Composable
fun LeadPipelineScreen(
    leadsState: UiState<List<Lead>>,
    pendingForms: List<PendingFormEntity>,
    officerName: String = "Field Officer",
    onBack: () -> Unit,
    onOpenLeadDetails: (String) -> Unit,
    onResumePendingForm: (PendingFormEntity) -> Unit,
    onDrillDownToLeads: (LeadStatus) -> Unit = {}
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    val leads = (leadsState as? UiState.Success)?.data.orEmpty()
    var selectedFilter by rememberSaveable { mutableStateOf(PipelineFilter.OPEN_LEAD) }
    var showExportDialog by remember { mutableStateOf(false) }

    val draftFormsCount = pendingForms.size
    val openLeads = remember(leads) { leads.filter { LeadStatus.fromCode(it.status) == LeadStatus.OPEN } }
    val pendingLeads = remember(leads) { leads.filter { LeadStatus.fromCode(it.status) == LeadStatus.PENDING } }
    val approvedLeads = remember(leads) { leads.filter { LeadStatus.fromCode(it.status) == LeadStatus.APPROVED } }
    val rejectedLeads = remember(leads) { leads.filter { LeadStatus.fromCode(it.status) == LeadStatus.REJECTED } }
    val disbursedLeads = remember(leads) { leads.filter { it.isDisbursed } }

    val totalRecords = leads.size + draftFormsCount
    fun pct(numerator: Int, denominator: Int): Int =
        if (denominator <= 0) 0 else ((numerator.toFloat() / denominator.toFloat()) * 100f).toInt().coerceIn(0, 100)

    val filteredLeads = when (selectedFilter) {
        PipelineFilter.DRAFT_FORMS -> emptyList()
        PipelineFilter.OPEN_LEAD -> openLeads
        PipelineFilter.PENDING_LEAD -> pendingLeads
        PipelineFilter.APPROVED -> approvedLeads
        PipelineFilter.REJECTED -> rejectedLeads
        PipelineFilter.DISBURSED -> disbursedLeads
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 110.dp)
    ) {
        item {
            FlmsHeaderContainer(bottomCornerRadius = 28.dp) {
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
                                text = "Lead pipeline",
                                style = MaterialTheme.typography.headlineSmall,
                                color = semantic.onHeader
                            )
                            Text(
                                text = "$totalRecords total · ${openLeads.size} open",
                                style = MaterialTheme.typography.bodyMedium,
                                color = semantic.onHeaderMuted
                            )
                        }
                    }

                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showExportDialog = true }
                            .testTag("pipeline_export_mis_button"),
                        color = semantic.headerGlass,
                        shape = RoundedCornerShape(50)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Download,
                                contentDescription = "Export MIS",
                                tint = semantic.onHeader,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "MIS",
                                style = MaterialTheme.typography.labelLarge,
                                color = semantic.onHeader
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))

                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = semantic.headerGlass
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Approval rate",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.onHeaderMuted
                            )
                            Text(
                                text = "${pct(approvedLeads.size, leads.size)}%",
                                style = MaterialTheme.typography.headlineMedium.merge(FlmsNumericStyle),
                                color = semantic.onHeader,
                                modifier = Modifier.testTag("pipeline_approval_rate")
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Disbursement rate",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.onHeaderMuted
                            )
                            Text(
                                text = "${pct(disbursedLeads.size, leads.size)}%",
                                style = MaterialTheme.typography.headlineMedium.merge(FlmsNumericStyle),
                                color = semantic.onHeader,
                                modifier = Modifier.testTag("pipeline_disbursed_share")
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))
            }
        }

        // Standardized 4 Lead Statuses + Disbursed + Draft forms
        item {
            Column(
                modifier = Modifier
                    .padding(horizontal = 16.dp)
                    .offset(y = (-14).dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    PipelineStageCard(
                        icon = Icons.Outlined.PersonOutline,
                        iconBg = semantic.infoBg,
                        iconFg = semantic.infoFg,
                        percentText = "${pct(openLeads.size, totalRecords)}%",
                        badgeBg = semantic.infoBg,
                        badgeFg = semantic.infoFg,
                        count = openLeads.size,
                        label = PipelineFilter.OPEN_LEAD.label,
                        selected = selectedFilter == PipelineFilter.OPEN_LEAD,
                        onClick = { selectedFilter = PipelineFilter.OPEN_LEAD },
                        testTag = "pipeline_filter_open_lead",
                        modifier = Modifier.weight(1f)
                    )
                    PipelineStageCard(
                        icon = Icons.Outlined.Description,
                        iconBg = semantic.warningBg,
                        iconFg = semantic.warningFg,
                        percentText = "${pct(pendingLeads.size, totalRecords)}%",
                        badgeBg = semantic.warningBg,
                        badgeFg = semantic.warningFg,
                        count = pendingLeads.size,
                        label = PipelineFilter.PENDING_LEAD.label,
                        selected = selectedFilter == PipelineFilter.PENDING_LEAD,
                        onClick = { selectedFilter = PipelineFilter.PENDING_LEAD },
                        testTag = "pipeline_filter_pending_lead",
                        modifier = Modifier.weight(1f)
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    PipelineStageCard(
                        icon = Icons.Outlined.Check,
                        iconBg = semantic.successBg,
                        iconFg = semantic.successFg,
                        percentText = "${pct(approvedLeads.size, totalRecords)}%",
                        badgeBg = semantic.successBg,
                        badgeFg = semantic.successFg,
                        count = approvedLeads.size,
                        label = PipelineFilter.APPROVED.label,
                        selected = selectedFilter == PipelineFilter.APPROVED,
                        onClick = { selectedFilter = PipelineFilter.APPROVED },
                        testTag = "pipeline_filter_approved",
                        modifier = Modifier.weight(1f)
                    )
                    PipelineStageCard(
                        icon = Icons.Outlined.Close,
                        iconBg = semantic.dangerBg,
                        iconFg = semantic.dangerFg,
                        percentText = "${pct(rejectedLeads.size, totalRecords)}%",
                        badgeBg = semantic.dangerBg,
                        badgeFg = semantic.dangerFg,
                        count = rejectedLeads.size,
                        label = PipelineFilter.REJECTED.label,
                        selected = selectedFilter == PipelineFilter.REJECTED,
                        onClick = { selectedFilter = PipelineFilter.REJECTED },
                        testTag = "pipeline_filter_rejected",
                        modifier = Modifier.weight(1f)
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    PipelineStageCard(
                        icon = Icons.Outlined.StarOutline,
                        iconBg = semantic.skyBg,
                        iconFg = semantic.skyFg,
                        percentText = "${pct(disbursedLeads.size, totalRecords)}%",
                        badgeBg = semantic.skyBg,
                        badgeFg = semantic.skyFg,
                        count = disbursedLeads.size,
                        label = PipelineFilter.DISBURSED.label,
                        selected = selectedFilter == PipelineFilter.DISBURSED,
                        onClick = { selectedFilter = PipelineFilter.DISBURSED },
                        testTag = "pipeline_filter_disbursed",
                        modifier = Modifier.weight(1f)
                    )
                    PipelineStageCard(
                        icon = Icons.Outlined.EditNote,
                        iconBg = semantic.warningBg,
                        iconFg = semantic.warningFg,
                        percentText = "${pct(draftFormsCount, totalRecords)}%",
                        badgeBg = semantic.warningBg,
                        badgeFg = semantic.warningFg,
                        count = draftFormsCount,
                        label = PipelineFilter.DRAFT_FORMS.label,
                        selected = selectedFilter == PipelineFilter.DRAFT_FORMS,
                        onClick = { selectedFilter = PipelineFilter.DRAFT_FORMS },
                        testTag = "pipeline_filter_draft_forms",
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }

        item {
            val mappedStatus = when (selectedFilter) {
                PipelineFilter.OPEN_LEAD -> LeadStatus.OPEN
                PipelineFilter.PENDING_LEAD -> LeadStatus.PENDING
                PipelineFilter.APPROVED -> LeadStatus.APPROVED
                PipelineFilter.REJECTED -> LeadStatus.REJECTED
                else -> null
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "${selectedFilter.label} (${if (selectedFilter == PipelineFilter.DRAFT_FORMS) pendingForms.size else filteredLeads.size})",
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                if (mappedStatus != null) {
                    TextButton(
                        onClick = { onDrillDownToLeads(mappedStatus) },
                        modifier = Modifier.testTag("pipeline_view_in_leads_button")
                    ) {
                        Text("View in Leads →", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        if (selectedFilter == PipelineFilter.DRAFT_FORMS) {
            if (pendingForms.isEmpty()) {
                item {
                    FlmsEmptyState(
                        icon = Icons.Outlined.EditNote,
                        title = "No draft forms",
                        subtitle = "Incomplete lead entries saved before submission appear here.",
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                }
            } else {
                items(pendingForms, key = { it.pendingId }) { draft ->
                    val displayName = draft.customerName.ifBlank { "Unnamed open lead" }
                    FlmsCard(
                        onClick = { onResumePendingForm(draft) },
                        cornerRadius = 18.dp,
                        modifier = Modifier
                            .padding(horizontal = 16.dp, vertical = 5.dp)
                            .testTag("pipeline_open_lead_${draft.pendingId}")
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FlmsAvatarCircle(name = displayName, size = 42.dp)
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = displayName,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "Step ${draft.currentStep} of 4 · ${draft.product.ifBlank { "Pending completion" }}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            StatusPill(
                                text = "Complete →",
                                bg = semantic.warningBg,
                                fg = semantic.warningFg
                            )
                        }
                    }
                }
            }
        } else if (filteredLeads.isEmpty()) {
            item {
                FlmsEmptyState(
                    icon = Icons.Outlined.PersonOutline,
                    title = "No ${selectedFilter.label.lowercase()} leads",
                    subtitle = "Tap another pipeline stage above to inspect leads in that stage.",
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            }
        } else {
            items(filteredLeads, key = { it.id }) { lead ->
                FlmsCard(
                    onClick = { onOpenLeadDetails(lead.id) },
                    cornerRadius = 18.dp,
                    modifier = Modifier
                        .padding(horizontal = 16.dp, vertical = 5.dp)
                        .testTag("pipeline_lead_${lead.id}")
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
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${lead.leadNumber} · ${lead.productCode.ifBlank { "BL" }}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        LeadStatusBadge(status = LeadStatus.fromCode(lead.status))
                    }
                    HorizontalDivider(
                        color = semantic.cardBorder,
                        modifier = Modifier.padding(vertical = 10.dp)
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = FlmsFormatters.formatInr(lead.loanAmount),
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.primary,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            text = lead.area.ifBlank { lead.city },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }

    if (showExportDialog) {
        val exportList = if (selectedFilter == PipelineFilter.DRAFT_FORMS) leads else filteredLeads
        MisExportDialog(
            onDismiss = { showExportDialog = false },
            onExportCsv = {
                showExportDialog = false
                MisReportExporter.exportLeadsCsv(context, exportList, "FLMS Pipeline MIS (${selectedFilter.label})")
                    .onSuccess { uri ->
                        MisReportExporter.shareExportedFile(context, uri, "text/csv", "FLMS Pipeline MIS (CSV)")
                    }
            },
            onExportPdf = {
                showExportDialog = false
                MisReportExporter.exportLeadsPdf(
                    context = context,
                    leads = exportList,
                    reportTitle = "FLMS Pipeline MIS (${selectedFilter.label})",
                    officerOrScope = officerName
                ).onSuccess { uri ->
                    MisReportExporter.shareExportedFile(context, uri, "application/pdf", "FLMS Pipeline MIS (PDF)")
                }
            }
        )
    }
}

@Composable
private fun PipelineStageCard(
    icon: ImageVector,
    iconBg: Color,
    iconFg: Color,
    percentText: String,
    badgeBg: Color,
    badgeFg: Color,
    count: Int,
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val semantic = LocalFlmsColors.current
    Surface(
        modifier = modifier
            .clip(RoundedCornerShape(20.dp))
            .clickable(onClick = onClick)
            .testTag(testTag),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            width = if (selected) 2.dp else 1.dp,
            color = if (selected) MaterialTheme.colorScheme.secondary else semantic.cardBorder
        ),
        shadowElevation = if (selected) 4.dp else 2.dp
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(iconBg),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = label,
                        tint = iconFg,
                        modifier = Modifier.size(20.dp)
                    )
                }
                StatusPill(text = percentText, bg = badgeBg, fg = badgeFg)
            }
            Spacer(modifier = Modifier.height(14.dp))
            Text(
                text = count.toString(),
                style = MaterialTheme.typography.displaySmall.merge(FlmsNumericStyle),
                color = MaterialTheme.colorScheme.onSurface
            )
            Spacer(modifier = Modifier.height(2.dp))
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                color = if (selected) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurfaceVariant,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
