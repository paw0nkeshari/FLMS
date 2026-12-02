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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.DsaPartner
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.UiState
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.LocalFlmsColors
import com.example.util.MisReportExporter

private enum class DisbursementFilter(val label: String) {
    ALL("All"),
    APPROVED("Sanctioned / Approved"),
    DISBURSED("Disbursed"),
    DSA_PENDING("DSA Payout Due"),
    DSA_PAID("DSA Paid")
}

@Composable
fun DisbursementTrackerScreen(
    profile: EmployeeProfile?,
    leadsState: UiState<List<Lead>>,
    dsaPartners: List<DsaPartner>,
    onBack: () -> Unit,
    onOpenLeadDetails: (String) -> Unit,
    onRecordDisbursementAndPayout: (
        lead: Lead,
        sanctionedAmount: Long,
        disbursedAmount: Long,
        dsaCommissionPercent: Double,
        dsaPayoutStatus: DsaPayoutStatus,
        markDisbursed: Boolean,
        remark: String,
        onDone: () -> Unit
    ) -> Unit
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    val leads = (leadsState as? UiState.Success)?.data.orEmpty()

    var filter by remember { mutableStateOf(DisbursementFilter.ALL) }
    var editingLead by remember { mutableStateOf<Lead?>(null) }
    var showExportDialog by remember { mutableStateOf(false) }

    BackHandler { onBack() }

    val volumeTarget = (profile?.monthlyVolumeTarget ?: 5_000_000L).coerceAtLeast(100_000L)
    val totalSanctioned = remember(leads) { leads.sumOf { it.sanctionedAmount ?: 0L } }
    val totalDisbursed = remember(leads) { leads.sumOf { it.disbursedAmount ?: 0L } }
    val totalCommission = remember(leads) { leads.sumOf { it.dsaCommissionAmount ?: 0L } }
    val volumePct = ((totalDisbursed.toDouble() / volumeTarget.toDouble()) * 100.0).toInt().coerceIn(0, 100)

    val filteredLeads = remember(leads, filter) {
        leads.filter { lead ->
            val st = LeadStatus.fromCode(lead.status)
            val payout = DsaPayoutStatus.fromCode(lead.dsaPayoutStatus)
            when (filter) {
                DisbursementFilter.ALL -> true
                DisbursementFilter.APPROVED -> st == LeadStatus.APPROVED || (lead.sanctionedAmount ?: 0L) > 0L
                DisbursementFilter.DISBURSED -> lead.isDisbursed
                DisbursementFilter.DSA_PENDING -> payout == DsaPayoutStatus.PENDING || payout == DsaPayoutStatus.APPROVED
                DisbursementFilter.DSA_PAID -> payout == DsaPayoutStatus.PAID
            }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 32.dp)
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
                                text = "Disbursements & DSA",
                                style = MaterialTheme.typography.headlineSmall,
                                color = semantic.onHeader
                            )
                            Text(
                                text = "Volume target & partner payouts",
                                style = MaterialTheme.typography.bodyMedium,
                                color = semantic.onHeaderMuted
                            )
                        }
                    }

                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showExportDialog = true }
                            .testTag("disbursement_export_mis_button"),
                        shape = RoundedCornerShape(50),
                        color = semantic.headerGlass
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
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(
                                    text = "Disbursed volume vs target",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = semantic.onHeaderMuted
                                )
                                Text(
                                    text = "${FlmsFormatters.formatCompactInr(totalDisbursed)} / ${FlmsFormatters.formatCompactInr(volumeTarget)}",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = semantic.onHeader,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                            Text(
                                text = "$volumePct%",
                                style = MaterialTheme.typography.headlineSmall,
                                color = semantic.onHeader,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(8.dp)
                                .clip(RoundedCornerShape(50))
                                .background(semantic.progressTrack)
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth((volumePct / 100f).coerceIn(0.02f, 1f))
                                    .height(8.dp)
                                    .clip(RoundedCornerShape(50))
                                    .background(semantic.progressAmber)
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))
            }
        }

        // Summary KPI Row
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .offset(y = (-14).dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsCard(modifier = Modifier.weight(1f), cornerRadius = 18.dp) {
                    Text(
                        text = "Sanctioned",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = FlmsFormatters.formatCompactInr(totalSanctioned),
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.Bold
                    )
                }
                FlmsCard(modifier = Modifier.weight(1f), cornerRadius = 18.dp) {
                    Text(
                        text = "DSA commissions",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = FlmsFormatters.formatCompactInr(totalCommission),
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.secondary,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        // Filter Chips
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                DisbursementFilter.entries.forEach { tab ->
                    val selected = tab == filter
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { filter = tab },
                        shape = RoundedCornerShape(50),
                        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(
                            1.dp,
                            if (selected) MaterialTheme.colorScheme.primary else semantic.cardBorder
                        )
                    ) {
                        Text(
                            text = tab.label,
                            style = MaterialTheme.typography.labelLarge,
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
        }

        if (filteredLeads.isEmpty()) {
            item {
                FlmsEmptyState(
                    icon = Icons.Outlined.AccountBalance,
                    title = "No leads in this view",
                    subtitle = "Sanction, disburse, or track DSA commission payouts directly on any lead.",
                    modifier = Modifier.padding(16.dp)
                )
            }
        } else {
            items(filteredLeads, key = { it.id }) { lead ->
                val payoutStatus = DsaPayoutStatus.fromCode(lead.dsaPayoutStatus)
                val (pBg, pFg) = when (payoutStatus) {
                    DsaPayoutStatus.PAID -> semantic.successBg to semantic.successFg
                    DsaPayoutStatus.APPROVED -> semantic.infoBg to semantic.infoFg
                    DsaPayoutStatus.PENDING -> semantic.warningBg to semantic.warningFg
                    DsaPayoutStatus.NOT_APPLICABLE -> semantic.skyBg to semantic.skyFg
                }
                FlmsCard(
                    onClick = { onOpenLeadDetails(lead.id) },
                    cornerRadius = 18.dp,
                    modifier = Modifier
                        .padding(horizontal = 16.dp, vertical = 6.dp)
                        .testTag("disbursement_card_${lead.id}")
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = lead.customerName,
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${lead.leadNumber} · ${lead.product}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        LeadStatusBadge(status = LeadStatus.fromCode(lead.status))
                    }

                    HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column {
                            Text("Requested", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(FlmsFormatters.formatCompactInr(lead.loanAmount), style = MaterialTheme.typography.titleSmall)
                        }
                        Column {
                            Text("Sanctioned", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                text = lead.sanctionedAmount?.let { FlmsFormatters.formatCompactInr(it) } ?: "—",
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("Disbursed", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                text = lead.disbursedAmount?.let { FlmsFormatters.formatCompactInr(it) } ?: "—",
                                style = MaterialTheme.typography.titleSmall,
                                color = semantic.successFg,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StatusPill(
                                text = if (lead.dsaId.isNotBlank()) {
                                    "${lead.dsaId} · ${payoutStatus.label}"
                                } else {
                                    "Direct · ${payoutStatus.label}"
                                },
                                bg = pBg,
                                fg = pFg
                            )
                            if ((lead.dsaCommissionAmount ?: 0L) > 0L) {
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    text = FlmsFormatters.formatInr(lead.dsaCommissionAmount ?: 0L),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.secondary,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }

                        if (!lead.status.equals(LeadStatus.REJECTED.code, ignoreCase = true)) {
                            TextButton(
                                onClick = { editingLead = lead },
                                modifier = Modifier.testTag("edit_disbursement_${lead.id}")
                            ) {
                                Icon(Icons.Outlined.Payments, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("Update")
                            }
                        }
                    }
                }
            }
        }
    }

    editingLead?.let { target ->
        val matchedDsa = dsaPartners.firstOrNull { it.dsaCode.equals(target.dsaId, ignoreCase = true) }
        DisbursementPayoutDialog(
            lead = target,
            defaultCommissionRate = target.dsaCommissionPercent ?: matchedDsa?.commissionRatePercent ?: 1.5,
            onDismiss = { editingLead = null },
            onSubmit = { sanctioned, disbursed, pct, payoutStatus, markDisbursed, remark ->
                onRecordDisbursementAndPayout(
                    target,
                    sanctioned,
                    disbursed,
                    pct,
                    payoutStatus,
                    markDisbursed,
                    remark
                ) {
                    editingLead = null
                }
            }
        )
    }

    if (showExportDialog) {
        MisExportDialog(
            onDismiss = { showExportDialog = false },
            onExportCsv = {
                showExportDialog = false
                MisReportExporter.exportLeadsCsv(context, filteredLeads, "FLMS Disbursement & Payout MIS")
                    .onSuccess { uri ->
                        MisReportExporter.shareExportedFile(context, uri, "text/csv", "FLMS Disbursement MIS (CSV)")
                    }
            },
            onExportPdf = {
                showExportDialog = false
                MisReportExporter.exportLeadsPdf(
                    context = context,
                    leads = filteredLeads,
                    reportTitle = "Disbursement & DSA Payout MIS",
                    officerOrScope = profile?.name?.ifBlank { "Field Officer" } ?: "Field Officer"
                ).onSuccess { uri ->
                    MisReportExporter.shareExportedFile(context, uri, "application/pdf", "FLMS Disbursement MIS (PDF)")
                }
            }
        )
    }
}

@Composable
fun DisbursementPayoutDialog(
    lead: Lead,
    defaultCommissionRate: Double,
    onDismiss: () -> Unit,
    onSubmit: (Long, Long, Double, DsaPayoutStatus, Boolean, String) -> Unit
) {
    var sanctionedText by remember { mutableStateOf((lead.sanctionedAmount ?: lead.loanAmount).toString()) }
    var disbursedText by remember { mutableStateOf((lead.disbursedAmount ?: lead.sanctionedAmount ?: lead.loanAmount).toString()) }
    var commissionText by remember { mutableStateOf(defaultCommissionRate.toString()) }
    var payoutStatus by remember {
        mutableStateOf(
            DsaPayoutStatus.fromCode(lead.dsaPayoutStatus).let {
                if (it == DsaPayoutStatus.NOT_APPLICABLE && lead.dsaId.isNotBlank()) DsaPayoutStatus.PENDING else it
            }
        )
    }
    var markDisbursed by remember { mutableStateOf(lead.isDisbursed) }
    var remark by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Disbursement & DSA Payout") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "${lead.customerName} (${lead.leadNumber})",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                FlmsLabeledTextField(
                    label = "Sanctioned amount (₹)",
                    value = sanctionedText,
                    onValueChange = { sanctionedText = it.filter { c -> c.isDigit() }.take(9) },
                    placeholder = "1000000",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                FlmsLabeledTextField(
                    label = "Disbursed amount (₹)",
                    value = disbursedText,
                    onValueChange = { disbursedText = it.filter { c -> c.isDigit() }.take(9) },
                    placeholder = "1000000",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                FlmsLabeledTextField(
                    label = "DSA commission (%)",
                    value = commissionText,
                    onValueChange = { commissionText = it.filter { c -> c.isDigit() || c == '.' }.take(5) },
                    placeholder = "1.5",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal)
                )
                FlmsDropdownField(
                    label = "DSA payout status",
                    selectedValue = payoutStatus.label,
                    placeholder = "Select status",
                    options = DsaPayoutStatus.entries.map { it.label },
                    onOptionSelected = { label ->
                        payoutStatus = DsaPayoutStatus.entries.firstOrNull { it.label == label } ?: payoutStatus
                    }
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { markDisbursed = !markDisbursed }
                ) {
                    Checkbox(checked = markDisbursed, onCheckedChange = { markDisbursed = it })
                    Text("Mark lead as Approved (disbursed)", style = MaterialTheme.typography.bodySmall)
                }
                FlmsLabeledTextField(
                    label = "Note (optional)",
                    value = remark,
                    onValueChange = { remark = it },
                    placeholder = "UTR / tranche / payout remarks"
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSubmit(
                    sanctionedText.toLongOrNull() ?: 0L,
                    disbursedText.toLongOrNull() ?: 0L,
                    commissionText.toDoubleOrNull() ?: 0.0,
                    payoutStatus,
                    markDisbursed,
                    remark
                )
            }) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}

@Composable
fun MisExportDialog(
    onDismiss: () -> Unit,
    onExportCsv: () -> Unit,
    onExportPdf: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Export MIS Report") },
        text = { Text("Choose format to export and share via email, WhatsApp, or Drive.") },
        confirmButton = {
            TextButton(onClick = onExportPdf) {
                Text("Export PDF")
            }
        },
        dismissButton = {
            Row {
                TextButton(onClick = onDismiss) { Text("Cancel") }
                TextButton(onClick = onExportCsv) { Text("Export CSV") }
            }
        }
    )
}
