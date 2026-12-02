package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Surface
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import com.example.data.model.BranchConfig
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.ui.components.DocumentThumbnailTile
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.KycDocumentViewerDialog
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.LocalFlmsColors
import java.text.SimpleDateFormat
import java.util.Locale

@Composable
fun AdminLeadReviewDialog(
    lead: Lead,
    documents: List<LeadDocumentMeta>,
    teamUsers: List<EmployeeProfile>,
    reviewerName: String,
    onDismiss: () -> Unit,
    onReviewDoc: (LeadDocumentMeta, DocVerificationStatus, String) -> Unit,
    onUpdateAndReassign: (LeadStatus, EmployeeProfile?, Long?, Boolean, String) -> Unit
) {
    val semantic = LocalFlmsColors.current
    var selectedStatus by remember(lead.id) { mutableStateOf(LeadStatus.fromCode(lead.status)) }
    val officerOptions = remember(teamUsers) {
        teamUsers.map { "${it.name} (${it.role} · ${it.branchName})" }
    }
    var selectedOfficerLabel by remember(lead.ownerId, teamUsers) {
        val current = teamUsers.firstOrNull { it.userId == lead.ownerId }
        mutableStateOf(
            current?.let { "${it.name} (${it.role} · ${it.branchName})" }
                ?: lead.ownerName
        )
    }
    var sanctionedInput by remember(lead.id) {
        mutableStateOf((lead.sanctionedAmount ?: lead.loanAmount).toString())
    }
    var markDisbursed by remember(lead.id) { mutableStateOf(lead.isDisbursed) }
    var remark by remember { mutableStateOf("") }
    var inspectingDoc by remember { mutableStateOf<Pair<DocType, LeadDocumentMeta?>?>(null) }
    var rejectingDoc by remember { mutableStateOf<LeadDocumentMeta?>(null) }
    var rejectionReason by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(lead.customerName, style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "${lead.leadNumber} · ${FlmsFormatters.formatInr(lead.loanAmount)} · ${lead.branchName}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (lead.mediaRetentionStatus.isNotBlank() || lead.legalHold || lead.appealActive) {
                    val fmt = remember { SimpleDateFormat("dd MMM yyyy", Locale.getDefault()) }
                    val deleteLabel = lead.mediaDeleteAfter?.toDate()?.let { fmt.format(it) }
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        color = if (lead.legalHold || lead.appealActive) semantic.warningBg else semantic.infoBg
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = "Media Retention: ${lead.mediaRetentionStatus.ifBlank { "NONE" }}" +
                                    (if (lead.legalHold) " · LEGAL HOLD" else "") +
                                    (if (lead.appealActive) " · APPEAL ACTIVE" else ""),
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = if (lead.legalHold || lead.appealActive) semantic.warningFg else semantic.infoFg
                            )
                            if (deleteLabel != null) {
                                Text(
                                    text = "Scheduled cleanup after $deleteLabel · Op: ${lead.operationId}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (lead.legalHold || lead.appealActive) semantic.warningFg else semantic.infoFg
                                )
                            }
                        }
                    }
                }

                Text(
                    text = "KYC & Live Photos (${documents.size} uploaded)",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold
                )

                if (documents.isEmpty()) {
                    Text(
                        text = "No documents attached yet.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    documents.chunked(2).forEach { pair ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            pair.forEach { doc ->
                                val dType = DocType.fromCode(doc.docType)
                                Column(modifier = Modifier.weight(1f)) {
                                    DocumentThumbnailTile(
                                        docType = dType,
                                        docMeta = doc,
                                        onClick = { inspectingDoc = dType to doc }
                                    )
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween
                                    ) {
                                        TextButton(
                                            onClick = {
                                                onReviewDoc(doc, DocVerificationStatus.VERIFIED, "Verified by $reviewerName")
                                            }
                                        ) {
                                            Text("Verify", color = semantic.successFg, style = MaterialTheme.typography.labelSmall)
                                        }
                                        TextButton(
                                            onClick = {
                                                rejectionReason = ""
                                                rejectingDoc = doc
                                            }
                                        ) {
                                            Text("Reject", color = semantic.dangerFg, style = MaterialTheme.typography.labelSmall)
                                        }
                                    }
                                }
                            }
                            if (pair.size == 1) {
                                Spacer(modifier = Modifier.weight(1f))
                            }
                        }
                    }
                }

                HorizontalDivider(color = semantic.cardBorder)

                FlmsDropdownField(
                    label = "Lead decision / status",
                    selectedValue = selectedStatus.label,
                    placeholder = "Select status",
                    options = LeadStatus.entries.map { it.label },
                    onOptionSelected = { label ->
                        selectedStatus = LeadStatus.entries.firstOrNull { it.label == label } ?: selectedStatus
                    }
                )

                if (officerOptions.isNotEmpty()) {
                    FlmsDropdownField(
                        label = "Assigned field officer",
                        selectedValue = selectedOfficerLabel,
                        placeholder = "Select officer",
                        options = officerOptions,
                        onOptionSelected = { selectedOfficerLabel = it }
                    )
                }

                FlmsLabeledTextField(
                    label = "Sanctioned amount (₹)",
                    value = sanctionedInput,
                    onValueChange = { sanctionedInput = it.filter { c -> c.isDigit() }.take(9) },
                    placeholder = "1000000",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )

                if (selectedStatus == LeadStatus.APPROVED || lead.isDisbursed) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = markDisbursed,
                            onCheckedChange = { markDisbursed = it },
                            enabled = selectedStatus == LeadStatus.APPROVED && !lead.isDisbursed
                        )
                        Text(
                            text = if (lead.isDisbursed) "Already disbursed" else "Mark loan as Disbursed upon Approval",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                }

                FlmsLabeledTextField(
                    label = "Manager remark",
                    value = remark,
                    onValueChange = { remark = it },
                    placeholder = "Approval note, condition, or reassignment reason"
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val chosenOfficer = teamUsers.firstOrNull {
                    "${it.name} (${it.role} · ${it.branchName})" == selectedOfficerLabel
                }
                onUpdateAndReassign(
                    selectedStatus,
                    chosenOfficer,
                    sanctionedInput.toLongOrNull(),
                    markDisbursed && selectedStatus == LeadStatus.APPROVED,
                    remark
                )
            }) {
                Text("Save & Notify")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )

    inspectingDoc?.let { (docType, docMeta) ->
        KycDocumentViewerDialog(
            docType = docType,
            docMeta = docMeta,
            canReupload = false,
            onDismiss = { inspectingDoc = null },
            onReuploadClick = {}
        )
    }

    rejectingDoc?.let { doc ->
        AlertDialog(
            onDismissRequest = { rejectingDoc = null },
            title = { Text("Reject ${DocType.fromCode(doc.docType).label}") },
            text = {
                FlmsLabeledTextField(
                    label = "Rejection reason",
                    value = rejectionReason,
                    onValueChange = { rejectionReason = it },
                    placeholder = "Blurry photo / cropped PAN / mismatched name"
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    onReviewDoc(
                        doc,
                        DocVerificationStatus.REJECTED,
                        rejectionReason.ifBlank { "Document unclear, please re-upload" }
                    )
                    rejectingDoc = null
                }) {
                    Text("Reject & Alert Officer", color = semantic.dangerFg)
                }
            },
            dismissButton = {
                TextButton(onClick = { rejectingDoc = null }) { Text("Cancel") }
            }
        )
    }
}

@Composable
fun AddBranchDialog(
    onDismiss: () -> Unit,
    onSave: (String, String, String, String) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var city by remember { mutableStateOf("") }
    var state by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Branch") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsLabeledTextField(label = "Branch name", value = name, onValueChange = { name = it }, placeholder = "Pune Central")
                FlmsLabeledTextField(label = "Code", value = code, onValueChange = { code = it }, placeholder = "BR_PUNE")
                FlmsLabeledTextField(label = "City", value = city, onValueChange = { city = it }, placeholder = "Pune")
                FlmsLabeledTextField(label = "State", value = state, onValueChange = { state = it }, placeholder = "Maharashtra")
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank() && code.isNotBlank() && city.isNotBlank() && state.isNotBlank(),
                onClick = { onSave(name, code, city, state) }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun AddAreaDialog(
    branches: List<BranchConfig>,
    onDismiss: () -> Unit,
    onSave: (String, String, String) -> Unit
) {
    var selectedBranch by remember(branches) { mutableStateOf(branches.firstOrNull()) }
    var areaName by remember { mutableStateOf("") }
    var pinCode by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Service Area") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsDropdownField(
                    label = "Branch",
                    selectedValue = selectedBranch?.name.orEmpty(),
                    placeholder = "Select branch",
                    options = branches.map { it.name },
                    onOptionSelected = { n -> selectedBranch = branches.firstOrNull { it.name == n } }
                )
                FlmsLabeledTextField(label = "Area name", value = areaName, onValueChange = { areaName = it }, placeholder = "Kothrud")
                FlmsLabeledTextField(
                    label = "Default PIN code",
                    value = pinCode,
                    onValueChange = { pinCode = it.filter { c -> c.isDigit() }.take(6) },
                    placeholder = "411038",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = selectedBranch != null && areaName.isNotBlank() && pinCode.length >= 4,
                onClick = { selectedBranch?.let { onSave(it.id, areaName, pinCode) } }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun AddCatalogItemDialog(
    onDismiss: () -> Unit,
    onSave: (String, String, String, String, String, String) -> Unit
) {
    var productType by remember { mutableStateOf("Unsecured") }
    var category by remember { mutableStateOf("MSME Finance") }
    var product by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var purpose by remember { mutableStateOf("") }
    var subPurpose by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Loan Product") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FlmsDropdownField(
                    label = "Product type",
                    selectedValue = productType,
                    placeholder = "Select",
                    options = listOf("Unsecured", "Secured"),
                    onOptionSelected = { productType = it }
                )
                FlmsLabeledTextField(label = "Category", value = category, onValueChange = { category = it }, placeholder = "MSME Finance")
                FlmsLabeledTextField(label = "Product name", value = product, onValueChange = { product = it }, placeholder = "Machinery Loan")
                FlmsLabeledTextField(label = "Short code", value = code, onValueChange = { code = it }, placeholder = "ML")
                FlmsLabeledTextField(label = "Purpose", value = purpose, onValueChange = { purpose = it }, placeholder = "Equipment Purchase")
                FlmsLabeledTextField(label = "Sub-purpose", value = subPurpose, onValueChange = { subPurpose = it }, placeholder = "CNC Upgrade")
            }
        },
        confirmButton = {
            TextButton(
                enabled = product.isNotBlank() && code.isNotBlank() && purpose.isNotBlank() && subPurpose.isNotBlank(),
                onClick = { onSave(productType, category, product, code, purpose, subPurpose) }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun AddDsaDialog(
    branches: List<BranchConfig>,
    onDismiss: () -> Unit,
    onSave: (String, String, String, String, String, Double) -> Unit
) {
    var dsaCode by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var mobile by remember { mutableStateOf("") }
    var selectedBranch by remember(branches) { mutableStateOf(branches.firstOrNull()) }
    var rateText by remember { mutableStateOf("1.5") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add DSA Partner") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FlmsLabeledTextField(label = "DSA Code", value = dsaCode, onValueChange = { dsaCode = it.uppercase() }, placeholder = "DSA-305")
                FlmsLabeledTextField(label = "Partner / Firm name", value = name, onValueChange = { name = it }, placeholder = "Apex FinServe")
                FlmsLabeledTextField(
                    label = "Mobile",
                    value = mobile,
                    onValueChange = { mobile = it.filter { c -> c.isDigit() }.take(10) },
                    placeholder = "9876543210",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone)
                )
                FlmsDropdownField(
                    label = "Branch",
                    selectedValue = selectedBranch?.name.orEmpty(),
                    placeholder = "Select branch",
                    options = branches.map { it.name },
                    onOptionSelected = { n -> selectedBranch = branches.firstOrNull { it.name == n } }
                )
                FlmsLabeledTextField(
                    label = "Default commission (%)",
                    value = rateText,
                    onValueChange = { rateText = it.filter { c -> c.isDigit() || c == '.' }.take(5) },
                    placeholder = "1.5",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal)
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = dsaCode.isNotBlank() && name.isNotBlank() && mobile.length == 10 && selectedBranch != null,
                onClick = {
                    val b = selectedBranch!!
                    onSave(dsaCode, name, mobile, b.id, b.name, rateText.toDoubleOrNull() ?: 1.5)
                }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun EditUserRoleTargetDialog(
    user: EmployeeProfile,
    onDismiss: () -> Unit,
    onSave: (String, Long, Long) -> Unit
) {
    var role by remember { mutableStateOf(user.role) }
    var monthlyTarget by remember { mutableStateOf(user.monthlyTarget.toString()) }
    var volumeTarget by remember { mutableStateOf(user.monthlyVolumeTarget.toString()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Manage ${user.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsDropdownField(
                    label = "Role",
                    selectedValue = role,
                    placeholder = "RM",
                    options = listOf("RM", "LO", "BM", "CPA", "COO", "CEO", "ADMIN"),
                    onOptionSelected = { role = it }
                )
                FlmsLabeledTextField(
                    label = "Monthly lead target",
                    value = monthlyTarget,
                    onValueChange = { monthlyTarget = it.filter { c -> c.isDigit() }.take(4) },
                    placeholder = "20",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                FlmsLabeledTextField(
                    label = "Monthly volume target (₹)",
                    value = volumeTarget,
                    onValueChange = { volumeTarget = it.filter { c -> c.isDigit() }.take(10) },
                    placeholder = "5000000",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSave(
                    role,
                    monthlyTarget.toLongOrNull() ?: user.monthlyTarget,
                    volumeTarget.toLongOrNull() ?: user.monthlyVolumeTarget
                )
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun AdminLeadHistoryModalDialog(
    lead: Lead,
    history: List<LeadHistoryEntry>,
    onDismiss: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val fmt = remember { SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.getDefault()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("Lead History · ${lead.customerName}", style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "${lead.leadNumber} · Officer: ${lead.ownerName}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (history.isEmpty()) {
                    Text(
                        text = lead.lastRemark.ifBlank { "No history entries recorded yet." },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    history.forEachIndexed { idx, entry ->
                        val entryStatus = LeadStatus.fromCode(entry.status)
                        val timeText = entry.createdAt?.toDate()?.let { fmt.format(it) } ?: "Pending timestamp"
                        val dotColor = when (entryStatus) {
                            LeadStatus.REJECTED -> semantic.dangerFg
                            LeadStatus.APPROVED -> semantic.successFg
                            LeadStatus.PENDING -> semantic.warningFg
                            LeadStatus.OPEN -> MaterialTheme.colorScheme.primary
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.Top
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Box(
                                    modifier = Modifier
                                        .padding(top = 6.dp)
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(dotColor)
                                )
                                if (idx < history.lastIndex) {
                                    Box(
                                        modifier = Modifier
                                            .width(2.dp)
                                            .height(34.dp)
                                            .background(semantic.cardBorder)
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.width(10.dp))
                            Surface(
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
                            ) {
                                Column(modifier = Modifier.padding(10.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        LeadStatusBadge(status = entryStatus)
                                        StatusPill(
                                            text = entry.type.replace("_", " "),
                                            bg = semantic.infoBg,
                                            fg = semantic.infoFg
                                        )
                                    }
                                    Spacer(modifier = Modifier.height(6.dp))
                                    Text(
                                        text = entry.remark.ifBlank { "Status updated" },
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = "$timeText · By ${entry.actorName.ifBlank { "System" }}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )
}

