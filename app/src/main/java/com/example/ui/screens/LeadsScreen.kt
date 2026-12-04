package com.example.ui.screens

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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Clear
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.FolderOff
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.PendingFormEntity
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.LoanCatalogItem
import com.example.data.model.UiState
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import com.example.util.MisReportExporter

private enum class LeadFilterTab(val label: String) {
    ALL("All"),
    DRAFTS("Drafts"),
    OPEN("Open"),
    PENDING("Pending"),
    APPROVED("Approved"),
    REJECTED("Rejected")
}

@Composable
fun LeadsScreen(
    leadsState: UiState<List<Lead>>,
    pendingForms: List<PendingFormEntity>,
    officerName: String = "Field Officer",
    offlineOutboxCount: Int = 0,
    loanCatalog: List<LoanCatalogItem> = emptyList(),
    initialStageFilter: String = "",
    onLeadClick: (String) -> Unit,
    onResumePendingForm: (PendingFormEntity) -> Unit,
    onDeletePendingForm: (String) -> Unit,
    onOpenOutbox: () -> Unit = {}
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    var searchQuery by rememberSaveable { mutableStateOf("") }
    var selectedTab by rememberSaveable { mutableStateOf(LeadFilterTab.ALL) }
    var selectedProductFilter by rememberSaveable { mutableStateOf("All") }
    var showFiltersDialog by remember { mutableStateOf(false) }
    var showExportDialog by remember { mutableStateOf(false) }

    LaunchedEffect(initialStageFilter) {
        when (initialStageFilter.uppercase()) {
            "OPEN" -> selectedTab = LeadFilterTab.OPEN
            "PENDING" -> selectedTab = LeadFilterTab.PENDING
            "APPROVED" -> selectedTab = LeadFilterTab.APPROVED
            "REJECTED" -> selectedTab = LeadFilterTab.REJECTED
        }
    }

    val allLeads = (leadsState as? UiState.Success)?.data.orEmpty()
    val filteredPendingForms = remember(pendingForms, searchQuery) {
        val q = searchQuery.trim()
        if (q.isEmpty()) pendingForms
        else pendingForms.filter {
            it.customerName.contains(q, ignoreCase = true) ||
                it.mobile.contains(q, ignoreCase = true) ||
                it.area.contains(q, ignoreCase = true) ||
                it.scheme.contains(q, ignoreCase = true)
        }
    }
    val filteredLeads = remember(allLeads, searchQuery, selectedTab, selectedProductFilter) {
        allLeads.filter { lead ->
            val st = LeadStatus.fromCode(lead.status)
            val tabMatches = when (selectedTab) {
                LeadFilterTab.ALL -> true
                LeadFilterTab.DRAFTS -> false
                LeadFilterTab.OPEN -> st == LeadStatus.OPEN
                LeadFilterTab.PENDING -> st == LeadStatus.PENDING
                LeadFilterTab.APPROVED -> st == LeadStatus.APPROVED
                LeadFilterTab.REJECTED -> st == LeadStatus.REJECTED
            }
            val productMatches = selectedProductFilter == "All" ||
                lead.product.contains(selectedProductFilter, ignoreCase = true)
            val q = searchQuery.trim()
            val queryMatches = q.isEmpty() ||
                lead.customerName.contains(q, ignoreCase = true) ||
                lead.mobile.contains(q, ignoreCase = true) ||
                lead.leadNumber.contains(q, ignoreCase = true) ||
                lead.area.contains(q, ignoreCase = true) ||
                lead.scheme.contains(q, ignoreCase = true)
            tabMatches && productMatches && queryMatches
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "Leads",
                        style = MaterialTheme.typography.headlineMedium,
                        color = semantic.onHeader
                    )
                    Text(
                        text = "${allLeads.size} leads · latest first",
                        style = MaterialTheme.typography.bodyMedium,
                        color = semantic.onHeaderMuted
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (offlineOutboxCount > 0) {
                        Surface(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .clickable(onClick = onOpenOutbox)
                                .testTag("leads_open_outbox_button"),
                            color = MaterialTheme.colorScheme.secondary,
                            shape = RoundedCornerShape(50)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.CloudSync,
                                    contentDescription = "Pending Outbox",
                                    tint = semantic.onHeader,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = "Outbox ($offlineOutboxCount)",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = semantic.onHeader
                                )
                            }
                        }
                    }

                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showExportDialog = true }
                            .testTag("leads_export_mis_button"),
                        color = semantic.headerGlass,
                        shape = RoundedCornerShape(50)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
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

                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showFiltersDialog = true }
                            .testTag("leads_filters_button"),
                        color = semantic.headerGlass,
                        shape = RoundedCornerShape(50)
                    ) {
                        Text(
                            text = if (selectedProductFilter == "All") "Filters" else "Filters •",
                            style = MaterialTheme.typography.labelLarge,
                            color = semantic.onHeader,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Rounded white search bar matching Page 3
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surface
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Search,
                        contentDescription = "Search leads",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Box(modifier = Modifier.weight(1f)) {
                        if (searchQuery.isEmpty()) {
                            Text(
                                text = "Search name, mobile, lead ID, area or scheme",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        BasicTextField(
                            value = searchQuery,
                            onValueChange = { searchQuery = it },
                            singleLine = true,
                            textStyle = MaterialTheme.typography.bodyMedium.copy(
                                color = MaterialTheme.colorScheme.onSurface
                            ),
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("leads_search_input")
                        )
                    }
                    if (searchQuery.isNotEmpty()) {
                        IconButton(
                            onClick = { searchQuery = "" },
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Clear,
                                contentDescription = "Clear search",
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Horizontal filter tabs matching Page 3
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                LeadFilterTab.entries.forEach { tab ->
                    val selected = tab == selectedTab
                    val title = when (tab) {
                        LeadFilterTab.ALL -> "All ${allLeads.size}"
                        LeadFilterTab.DRAFTS -> if (pendingForms.isNotEmpty()) "Drafts ${pendingForms.size}" else "Drafts"
                        else -> tab.label
                    }
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { selectedTab = tab }
                            .testTag("lead_tab_${tab.name.lowercase()}"),
                        shape = RoundedCornerShape(50),
                        color = if (selected) MaterialTheme.colorScheme.surface else semantic.headerGlass
                    ) {
                        Text(
                            text = title,
                            style = MaterialTheme.typography.labelLarge,
                            color = if (selected) MaterialTheme.colorScheme.primary else semantic.onHeader,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }

        if (selectedTab == LeadFilterTab.DRAFTS) {
            if (filteredPendingForms.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(16.dp),
                    contentAlignment = Alignment.TopCenter
                ) {
                    FlmsEmptyState(
                        icon = Icons.Outlined.EditNote,
                        title = "No pending forms",
                        subtitle = "Incomplete lead entries saved before finishing will appear here to resume and convert into leads."
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 110.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(filteredPendingForms, key = { it.pendingId }) { draft ->
                        PendingFormCard(
                            draft = draft,
                            onResume = { onResumePendingForm(draft) },
                            onDelete = { onDeletePendingForm(draft.pendingId) }
                        )
                    }
                }
            }
        } else {
            when (leadsState) {
                is UiState.Loading -> {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator()
                    }
                }
                is UiState.Error -> {
                    FlmsEmptyState(
                        icon = Icons.Outlined.FolderOff,
                        title = "Could not load leads",
                        subtitle = leadsState.message,
                        modifier = Modifier.padding(16.dp)
                    )
                }
                is UiState.Success -> {
                    if (filteredLeads.isEmpty() && (selectedTab != LeadFilterTab.ALL || filteredPendingForms.isEmpty())) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(16.dp),
                            contentAlignment = Alignment.TopCenter
                        ) {
                            FlmsEmptyState(
                                icon = Icons.Outlined.FolderOff,
                                title = if (allLeads.isEmpty()) "No leads yet" else "No matching leads",
                                subtitle = if (allLeads.isEmpty()) {
                                    "Tap the central + button to register your first customer lead."
                                } else {
                                    "Try clearing the search query or switching filter tabs."
                                }
                            )
                        }
                    } else {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(
                                start = 16.dp,
                                end = 16.dp,
                                top = 14.dp,
                                bottom = 110.dp
                            ),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            if (selectedTab == LeadFilterTab.ALL && filteredPendingForms.isNotEmpty()) {
                                items(filteredPendingForms, key = { "all_${it.pendingId}" }) { draft ->
                                    PendingFormCard(
                                        draft = draft,
                                        onResume = { onResumePendingForm(draft) },
                                        onDelete = { onDeletePendingForm(draft.pendingId) }
                                    )
                                }
                            }
                            items(filteredLeads, key = { it.id }) { lead ->
                                LeadListCard(
                                    lead = lead,
                                    onClick = { onLeadClick(lead.id) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showFiltersDialog) {
        val catalogProducts = remember(loanCatalog, allLeads) {
            loanCatalog.filter { it.active && !it.archived }
                .map { it.product }
                .filter { it.isNotBlank() }
                .ifEmpty { allLeads.map { it.product }.filter { it.isNotBlank() } }
                .distinct()
                .sorted()
        }
        val productOptions = listOf("All") + catalogProducts
        AlertDialog(
            onDismissRequest = { showFiltersDialog = false },
            title = { Text("Filter by Loan Product") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    productOptions.forEach { prod ->
                        FilterChip(
                            selected = selectedProductFilter == prod,
                            onClick = {
                                selectedProductFilter = prod
                                showFiltersDialog = false
                            },
                            label = { Text(prod) }
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showFiltersDialog = false }) {
                    Text("Close")
                }
            }
        )
    }

    if (showExportDialog) {
        val exportList = if (selectedTab == LeadFilterTab.DRAFTS) allLeads else filteredLeads
        MisExportDialog(
            onDismiss = { showExportDialog = false },
            onExportCsv = {
                showExportDialog = false
                MisReportExporter.exportLeadsCsv(context, exportList, "FLMS Leads MIS (${selectedTab.label})")
                    .onSuccess { uri ->
                        MisReportExporter.shareExportedFile(context, uri, "text/csv", "FLMS Leads MIS (CSV)")
                    }
            },
            onExportPdf = {
                showExportDialog = false
                MisReportExporter.exportLeadsPdf(
                    context = context,
                    leads = exportList,
                    reportTitle = "FLMS Leads MIS (${selectedTab.label})",
                    officerOrScope = officerName
                ).onSuccess { uri ->
                    MisReportExporter.shareExportedFile(context, uri, "application/pdf", "FLMS Leads MIS (PDF)")
                }
            }
        )
    }
}

@Composable
private fun LeadListCard(
    lead: Lead,
    onClick: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val status = LeadStatus.fromCode(lead.status)
    val rightNote = when {
        lead.isDisbursed -> "Disbursed"
        status == LeadStatus.APPROVED -> "Approved"
        status == LeadStatus.REJECTED -> "Rejected"
        status == LeadStatus.PENDING -> if (lead.nextFollowUpLabel.isNotBlank()) "Pending · ${lead.nextFollowUpLabel}" else "Under review"
        else -> if (lead.nextFollowUpLabel.isNotBlank()) "Follow-up: ${lead.nextFollowUpLabel}" else "Follow-up: Open"
    }

    FlmsCard(
        onClick = onClick,
        cornerRadius = 20.dp,
        modifier = Modifier.testTag("lead_card_${lead.id}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            FlmsAvatarCircle(name = lead.customerName, size = 44.dp)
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
                    text = buildString {
                        append(lead.leadNumber)
                        append(" · ")
                        append(lead.productCode.ifBlank { "BL" })
                        if (lead.scheme.isNotBlank()) {
                            append(" · ")
                            append(lead.scheme)
                        }
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.width(8.dp))
            LeadStatusBadge(status = status)
        }

        HorizontalDivider(
            color = semantic.cardBorder,
            modifier = Modifier.padding(vertical = 12.dp)
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "${FlmsFormatters.formatInr(lead.loanAmount)} · ${lead.area.ifBlank { lead.city }}",
                style = MaterialTheme.typography.bodyMedium.merge(FlmsNumericStyle.copy(fontWeight = FontWeight.Medium)),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = rightNote,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1
            )
        }
    }
}

@Composable
private fun PendingFormCard(
    draft: PendingFormEntity,
    onResume: () -> Unit,
    onDelete: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val displayName = draft.customerName.ifBlank { "Unnamed pending form" }
    val amountLong = draft.loanAmountInput.toLongOrNull()

    FlmsCard(
        onClick = onResume,
        cornerRadius = 20.dp,
        modifier = Modifier.testTag("pending_form_card_${draft.pendingId}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            FlmsAvatarCircle(name = displayName, size = 44.dp)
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
                    text = "Step ${draft.currentStep} of 4 · ${draft.product.ifBlank { "Incomplete form" }}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.width(8.dp))
            StatusPill(
                text = "Pending form",
                bg = semantic.warningBg,
                fg = semantic.warningFg
            )
        }

        HorizontalDivider(
            color = semantic.cardBorder,
            modifier = Modifier.padding(vertical = 10.dp)
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = buildString {
                    if (amountLong != null && amountLong > 0L) {
                        append(FlmsFormatters.formatInr(amountLong))
                    } else {
                        append("Draft saved")
                    }
                    if (draft.area.isNotBlank() || draft.city.isNotBlank()) {
                        append(" · ")
                        append(draft.area.ifBlank { draft.city })
                    }
                },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = onDelete,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        imageVector = Icons.Outlined.DeleteOutline,
                        contentDescription = "Delete pending form",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = "Complete →",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}
