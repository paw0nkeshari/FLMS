package com.example.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Calculate
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Chat
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.outlined.WhereToVote
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.model.DocType
import com.example.data.model.DsaPartner
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadDocumentMeta
import com.example.data.model.LeadHistoryEntry
import com.example.data.model.LeadStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldRule
import com.example.data.model.UiState
import com.example.data.repository.PendingDocumentDraft
import com.example.ui.components.CommunicationOutcomeDialog
import com.example.ui.components.DocumentThumbnailTile
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsBannerCard
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.components.KycDocumentViewerDialog
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.StatusPill
import com.example.ui.components.WhatsAppTemplateDialog
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import com.example.util.LocationHelper
import com.example.util.MediaFileHelper
import com.google.firebase.Timestamp
import kotlinx.coroutines.launch
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun LeadDetailsScreen(
    leadState: UiState<Lead?>,
    history: List<LeadHistoryEntry>,
    documents: List<LeadDocumentMeta>,
    dsaPartners: List<DsaPartner> = emptyList(),
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    canUnmaskPan: Boolean = false,
    panSectionVisible: Boolean = true,
    canEditLead: Boolean = true,
    canUploadKyc: Boolean = true,
    onUnmaskPan: (Lead) -> Unit = {},
    onBack: () -> Unit,
    onOpenCalculatorForLead: (Lead) -> Unit,
    onAddFollowUp: (Lead, TaskType, Timestamp, String, String, () -> Unit) -> Unit,
    onUpdateStatus: (Lead, LeadStatus, String, () -> Unit) -> Unit,
    onEditLead: (Lead, String?, String?, String?, Long?, String?, String?, String?, String?, () -> Unit) -> Unit = { _, _, _, _, _, _, _, _, _, d -> d() },
    onReuploadDocument: (Lead, String?, PendingDocumentDraft) -> Unit = { _, _, _ -> },
    onLogCommunication: (Lead, String, String, String, Boolean, TaskType, Timestamp?, String, () -> Unit) -> Unit = { _, _, _, _, _, _, _, _, done -> done() },
    onRecordDisbursement: (Lead, Long, Long, Double, DsaPayoutStatus, Boolean, String, () -> Unit) -> Unit = { _, _, _, _, _, _, _, done -> done() },
    onLogSiteVisit: (Lead, Double, Double, Double?, String, () -> Unit) -> Unit = { _, _, _, _, _, done -> done() },
    onShowMessage: (String) -> Unit = {}
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current

    var showFollowUpDialog by remember { mutableStateOf(false) }
    var showStatusDialog by remember { mutableStateOf(false) }
    var showEditLeadDialog by remember { mutableStateOf(false) }
    var showWhatsAppDialog by remember { mutableStateOf(false) }
    var showDisbursementDialog by remember { mutableStateOf(false) }
    var showSiteVisitDialog by remember { mutableStateOf(false) }

    // One-tap Call / WhatsApp auto-resume logger state
    var pendingCommChannel by remember { mutableStateOf<String?>(null) }
    var pendingCommStartedAt by remember { mutableLongStateOf(0L) }
    var promptOutcomeForChannel by remember { mutableStateOf<Pair<String, Long>?>(null) }

    // KYC Viewer & Re-upload state
    var viewingDocPair by remember { mutableStateOf<Pair<DocType, LeadDocumentMeta?>?>(null) }
    var reuploadChoiceDocType by remember { mutableStateOf<DocType?>(null) }
    var activePickerDocType by remember { mutableStateOf<DocType?>(null) }
    var activeCameraDocType by remember { mutableStateOf<DocType?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }

    BackHandler { onBack() }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && pendingCommChannel != null) {
                val ch = pendingCommChannel!!
                val elapsedSec = ((System.currentTimeMillis() - pendingCommStartedAt) / 1000L).coerceAtLeast(1L)
                pendingCommChannel = null
                promptOutcomeForChannel = ch to elapsedSec
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    when (leadState) {
        is UiState.Loading -> {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
        }
        is UiState.Error -> {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
            ) {
                FlmsHeaderContainer { FlmsBackButton(onClick = onBack) }
                Text(
                    text = leadState.message,
                    color = semantic.dangerFg,
                    modifier = Modifier.padding(20.dp)
                )
            }
        }
        is UiState.Success -> {
            val lead = leadState.data
            if (lead == null) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.background)
                ) {
                    FlmsHeaderContainer { FlmsBackButton(onClick = onBack) }
                    Text(text = "Lead not found or access restricted.", modifier = Modifier.padding(20.dp))
                }
                return
            }

            val currentStatus = LeadStatus.fromCode(lead.status)
            val isRejected = currentStatus == LeadStatus.REJECTED
            val isTerminal = lead.isDisbursed || currentStatus == LeadStatus.REJECTED
            var panUnmasked by remember(lead.id) { mutableStateOf(false) }
            var panAuditSent by remember(lead.id) { mutableStateOf(false) }

            val cameraLauncher = rememberLauncherForActivityResult(
                contract = ActivityResultContracts.TakePicture()
            ) { success ->
                val file = pendingCameraFile
                val docType = activeCameraDocType
                if (success && file != null && docType != null) {
                    MediaFileHelper.finalizeCameraPhoto(file, docType)
                        .onSuccess { draft ->
                            val existing = documents.firstOrNull { it.docType == docType.code }
                            onReuploadDocument(lead, existing?.id, draft)
                            viewingDocPair = null
                        }
                        .onFailure { onShowMessage(FlmsErrorMapper.toUserMessage(it, "Failed to save captured photo")) }
                }
            }

            fun launchCameraCapture(docType: DocType) {
                val (file, uri) = MediaFileHelper.createCameraPhotoTarget(context, docType)
                activeCameraDocType = docType
                pendingCameraFile = file
                cameraLauncher.launch(uri)
            }

            val cameraPermissionLauncher = rememberLauncherForActivityResult(
                contract = ActivityResultContracts.RequestPermission()
            ) { granted ->
                val target = activeCameraDocType
                if (granted && target != null) {
                    launchCameraCapture(target)
                } else {
                    onShowMessage("Camera permission is required for live photo verification.")
                }
            }

            fun handlePickedDoc(uri: Uri?) {
                val docType = activePickerDocType ?: return
                if (uri == null) return
                MediaFileHelper.copyPickedKycDocument(context, uri, docType)
                    .onSuccess { draft ->
                        val existing = documents.firstOrNull { it.docType == docType.code }
                        onReuploadDocument(lead, existing?.id, draft)
                        viewingDocPair = null
                    }
                    .onFailure { onShowMessage(FlmsErrorMapper.toUserMessage(it, "Selected file invalid or >5MB")) }
            }

            val photoPickerLauncher = rememberLauncherForActivityResult(
                contract = ActivityResultContracts.PickVisualMedia(),
                onResult = ::handlePickedDoc
            )

            val docPickerLauncher = rememberLauncherForActivityResult(
                contract = ActivityResultContracts.OpenDocument(),
                onResult = ::handlePickedDoc
            )

            fun triggerReupload(docType: DocType) {
                if (docType.cameraOnly) {
                    activeCameraDocType = docType
                    val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                    if (granted) launchCameraCapture(docType)
                    else cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                } else {
                    reuploadChoiceDocType = docType
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
            ) {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(bottom = 24.dp)
                ) {
                    item {
                        FlmsHeaderContainer(bottomCornerRadius = 30.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    FlmsBackButton(onClick = onBack)
                                    Spacer(modifier = Modifier.width(12.dp))
                                    Text(
                                        text = "Lead details",
                                        style = MaterialTheme.typography.titleLarge,
                                        color = semantic.onHeader
                                    )
                                }
                                if (canEditLead && !isTerminal) {
                                    Surface(
                                        shape = RoundedCornerShape(50),
                                        color = semantic.headerGlass
                                    ) {
                                        TextButton(
                                            onClick = { showEditLeadDialog = true },
                                            modifier = Modifier.testTag("lead_edit_button")
                                        ) {
                                            Icon(Icons.Outlined.Edit, contentDescription = "Edit lead", tint = semantic.onHeader, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.width(4.dp))
                                            Text("Edit", color = semantic.onHeader, fontWeight = FontWeight.SemiBold)
                                        }
                                    }
                                }
                            }

                            Spacer(modifier = Modifier.height(18.dp))

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(54.dp)
                                        .clip(CircleShape)
                                        .background(semantic.headerGlass),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = FlmsFormatters.initialsFor(lead.customerName).take(1),
                                        style = MaterialTheme.typography.titleLarge,
                                        color = semantic.onHeader,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                                Spacer(modifier = Modifier.width(14.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = lead.customerName,
                                        style = MaterialTheme.typography.headlineSmall,
                                        color = semantic.onHeader,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = "${lead.leadNumber} · ${lead.product}",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = semantic.onHeaderMuted
                                    )
                                }
                            }

                            Spacer(modifier = Modifier.height(22.dp))
                        }
                    }

                    // Status + Next Follow-up Card
                    item {
                        FlmsCard(
                            modifier = Modifier
                                .padding(horizontal = 16.dp)
                                .offset(y = (-22).dp),
                            cornerRadius = 18.dp
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                LeadStatusBadge(status = currentStatus)
                                Text(
                                    text = if (lead.nextFollowUpLabel.isNotBlank()) "Next: ${lead.nextFollowUpLabel}" else "No follow-up set",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }

                    // One-Tap Call, WhatsApp & Navigate Buttons
                    item {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp)
                                .offset(y = (-8).dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            FlmsPrimaryButton(
                                text = "Call",
                                icon = Icons.Outlined.Call,
                                onClick = {
                                    pendingCommChannel = "Call"
                                    pendingCommStartedAt = System.currentTimeMillis()
                                    val dialIntent = Intent(Intent.ACTION_DIAL).apply {
                                        data = Uri.parse("tel:${lead.mobile}")
                                    }
                                    runCatching { context.startActivity(dialIntent) }
                                        .onFailure {
                                            pendingCommChannel = null
                                            promptOutcomeForChannel = "Call" to 1L
                                        }
                                },
                                modifier = Modifier.weight(1f),
                                testTag = "lead_call_button"
                            )

                            FlmsOutlinedButton(
                                text = "WhatsApp",
                                icon = Icons.Outlined.Chat,
                                onClick = { showWhatsAppDialog = true },
                                modifier = Modifier.weight(1.1f),
                                testTag = "lead_whatsapp_button"
                            )

                            FlmsOutlinedButton(
                                text = "Maps",
                                icon = Icons.Outlined.LocationOn,
                                onClick = {
                                    val uri = if (lead.latitude != null && lead.longitude != null) {
                                        Uri.parse("geo:${lead.latitude},${lead.longitude}?q=${lead.latitude},${lead.longitude}(${Uri.encode(lead.customerName)})")
                                    } else {
                                        Uri.parse("geo:0,0?q=${Uri.encode("${lead.addressLine}, ${lead.city}, ${lead.state} ${lead.pinCode}")}")
                                    }
                                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                                },
                                modifier = Modifier.weight(0.95f),
                                testTag = "lead_navigate_button"
                            )
                        }
                    }

                    // Customer key details card
                    item {
                        FlmsCard(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            cornerRadius = 20.dp
                        ) {
                            DetailKeyValueRow(label = "Mobile", value = FlmsFormatters.maskMobile(lead.mobile))
                            if (panSectionVisible) {
                                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = "PAN",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            text = if (panUnmasked && canUnmaskPan) {
                                                lead.panNumber.ifBlank { "Not provided" }
                                            } else {
                                                FlmsFormatters.maskPan(lead.panNumber)
                                            },
                                            style = MaterialTheme.typography.titleSmall,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.testTag("lead_pan_value")
                                        )
                                        if (canUnmaskPan && lead.panNumber.isNotBlank()) {
                                            IconButton(
                                                onClick = {
                                                    val next = !panUnmasked
                                                    panUnmasked = next
                                                    if (next && !panAuditSent) {
                                                        panAuditSent = true
                                                        onUnmaskPan(lead)
                                                    }
                                                },
                                                modifier = Modifier
                                                    .size(48.dp)
                                                    .testTag("lead_pan_unmask_toggle")
                                            ) {
                                                Icon(
                                                    imageVector = if (panUnmasked) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                                    contentDescription = if (panUnmasked) "Mask PAN" else "Unmask PAN",
                                                    modifier = Modifier.size(18.dp)
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                            DetailKeyValueRow(
                                label = "Required amount",
                                value = FlmsFormatters.formatInr(lead.loanAmount),
                                numericValue = true
                            )

                            if (lead.scheme.isNotBlank()) {
                                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                                DetailKeyValueRow(label = "Scheme", value = lead.scheme)
                            }

                            if (lead.attachedEmiAmount != null) {
                                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                                DetailKeyValueRow(
                                    label = "Estimated EMI",
                                    value = "${FlmsFormatters.formatInr(lead.attachedEmiAmount)}/mo (${lead.attachedTenureMonths ?: 60}m @ ${lead.attachedInterestRate ?: 12.0}%)",
                                    numericValue = true
                                )
                            }

                            val customEntries = remember(lead.customFields) {
                                lead.customFields.entries
                                    .filter { it.value != null && it.value.toString().isNotBlank() }
                                    .sortedBy { it.key }
                            }
                            if (customEntries.isNotEmpty()) {
                                customEntries.forEach { (k, v) ->
                                    HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                                    val prettyKey = k.replace('_', ' ').replaceFirstChar { c -> c.uppercaseChar() }
                                    DetailKeyValueRow(label = prettyKey, value = v.toString())
                                }
                            }

                            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                TextButton(
                                    onClick = { showSiteVisitDialog = true },
                                    modifier = Modifier.testTag("lead_site_visit_button")
                                ) {
                                    Icon(Icons.Outlined.WhereToVote, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("Site Check-In")
                                }
                                TextButton(
                                    onClick = { onOpenCalculatorForLead(lead) },
                                    modifier = Modifier.testTag("lead_open_calc_button")
                                ) {
                                    Icon(Icons.Outlined.Calculate, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("EMI Calculator")
                                }
                            }
                        }
                    }

                    // Disbursement & DSA Commission Card
                    item {
                        Spacer(modifier = Modifier.height(14.dp))
                        val payoutStatus = DsaPayoutStatus.fromCode(lead.dsaPayoutStatus)
                        FlmsCard(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            cornerRadius = 20.dp
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text(
                                        text = "Disbursement & DSA payout",
                                        style = MaterialTheme.typography.titleMedium,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = if (lead.dsaId.isNotBlank()) "Partner: ${lead.dsaId} · ${payoutStatus.label}" else "Direct sourcing · ${payoutStatus.label}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                if (!isRejected && canEditLead) {
                                    TextButton(
                                        onClick = { showDisbursementDialog = true },
                                        modifier = Modifier.testTag("lead_disbursement_button")
                                    ) {
                                        Icon(Icons.Outlined.Payments, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(modifier = Modifier.width(4.dp))
                                        Text("Manage")
                                    }
                                }
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column {
                                    Text("Sanctioned", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(
                                        text = lead.sanctionedAmount?.let { FlmsFormatters.formatInr(it) } ?: "—",
                                        style = MaterialTheme.typography.titleSmall.merge(FlmsNumericStyle)
                                    )
                                }
                                Column {
                                    Text("Disbursed", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(
                                        text = lead.disbursedAmount?.let { FlmsFormatters.formatInr(it) } ?: "—",
                                        style = MaterialTheme.typography.titleSmall.merge(FlmsNumericStyle),
                                        color = semantic.successFg,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text("Commission", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(
                                        text = lead.dsaCommissionAmount?.let { FlmsFormatters.formatInr(it) } ?: "—",
                                        style = MaterialTheme.typography.titleSmall.merge(FlmsNumericStyle),
                                        color = MaterialTheme.colorScheme.secondary
                                    )
                                }
                            }
                        }
                    }

                    // KYC & Live Photos Inspection & Re-upload Gallery
                    item {
                        Text(
                            text = "KYC & verification photos (${documents.size})",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 18.dp, bottom = 10.dp)
                        )
                        FlmsCard(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            cornerRadius = 20.dp
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                DocType.entries.chunked(2).forEach { pair ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        pair.forEach { dType ->
                                            val meta = documents.firstOrNull { it.docType == dType.code }
                                            DocumentThumbnailTile(
                                                docType = dType,
                                                docMeta = meta,
                                                onClick = {
                                                    if (meta != null) {
                                                        viewingDocPair = dType to meta
                                                    } else if (!isRejected && canUploadKyc) {
                                                        triggerReupload(dType)
                                                    } else if (!canUploadKyc) {
                                                        onShowMessage("KYC upload is disabled for your role.")
                                                    }
                                                },
                                                modifier = Modifier.weight(1f)
                                            )
                                        }
                                        if (pair.size == 1) Spacer(modifier = Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                    }

                    // Status history section
                    item {
                        Text(
                            text = "Status & activity history",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 18.dp, bottom = 10.dp)
                        )
                    }

                    item {
                        FlmsCard(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            cornerRadius = 20.dp
                        ) {
                            if (history.isEmpty()) {
                                Text(
                                    text = lead.lastRemark.ifBlank { "No remarks recorded yet." },
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            } else {
                                history.forEachIndexed { idx, entry ->
                                    val timeStr = entry.createdAt?.toDate()?.let { date ->
                                        SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(date)
                                    } ?: "Just now"
                                    val entryStatus = LeadStatus.fromCode(entry.status)
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(vertical = 8.dp),
                                        verticalAlignment = Alignment.Top
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .padding(top = 5.dp)
                                                .size(10.dp)
                                                .clip(CircleShape)
                                                .background(
                                                    if (idx == 0) MaterialTheme.colorScheme.primary
                                                    else MaterialTheme.colorScheme.primary.copy(alpha = 0.35f)
                                                )
                                        )
                                        Spacer(modifier = Modifier.width(12.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Text(
                                                    text = entryStatus.label,
                                                    style = MaterialTheme.typography.titleSmall,
                                                    color = MaterialTheme.colorScheme.onSurface
                                                )
                                                if (entry.type != "STATUS_CHANGE") {
                                                    StatusPill(
                                                        text = entry.type.replace("_", " "),
                                                        bg = semantic.infoBg,
                                                        fg = semantic.infoFg
                                                    )
                                                }
                                            }
                                            Text(
                                                text = "$timeStr · ${entry.remark}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Bottom action row
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .navigationBarsPadding()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        FlmsOutlinedButton(
                            text = "Add follow-up",
                            onClick = { showFollowUpDialog = true },
                            enabled = !isTerminal && canEditLead,
                            modifier = Modifier.weight(1f),
                            testTag = "add_followup_button"
                        )
                        FlmsPrimaryButton(
                            text = "Update status",
                            onClick = { showStatusDialog = true },
                            enabled = !isTerminal && canEditLead,
                            modifier = Modifier.weight(1f),
                            testTag = "update_status_button"
                        )
                    }
                }
            }

            viewingDocPair?.let { (docType, docMeta) ->
                KycDocumentViewerDialog(
                    docType = docType,
                    docMeta = docMeta,
                    canReupload = !isRejected && canUploadKyc,
                    onDismiss = { viewingDocPair = null },
                    onReuploadClick = { triggerReupload(docType) }
                )
            }

            reuploadChoiceDocType?.let { docType ->
                AlertDialog(
                    onDismissRequest = { reuploadChoiceDocType = null },
                    title = { Text("Upload ${docType.label}") },
                    text = { Text("Choose Photo Picker or PDF document (max 5 MB).") },
                    confirmButton = {
                        TextButton(onClick = {
                            activePickerDocType = docType
                            reuploadChoiceDocType = null
                            photoPickerLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        }) { Text("Photo") }
                    },
                    dismissButton = {
                        TextButton(onClick = {
                            activePickerDocType = docType
                            reuploadChoiceDocType = null
                            docPickerLauncher.launch(arrayOf("application/pdf", "image/*"))
                        }) { Text("PDF / File") }
                    }
                )
            }

            if (showWhatsAppDialog) {
                WhatsAppTemplateDialog(
                    lead = lead,
                    onDismiss = { showWhatsAppDialog = false },
                    onSendMessage = { message ->
                        showWhatsAppDialog = false
                        val digits = lead.mobile.filter { it.isDigit() }
                        val e164 = if (digits.length == 10) "91$digits" else digits
                        val waUri = Uri.parse("https://wa.me/$e164?text=${Uri.encode(message)}")
                        pendingCommChannel = "WhatsApp"
                        pendingCommStartedAt = System.currentTimeMillis()
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, waUri)) }
                            .onFailure {
                                pendingCommChannel = null
                                promptOutcomeForChannel = "WhatsApp" to 1L
                            }
                    }
                )
            }

            promptOutcomeForChannel?.let { (channel, elapsed) ->
                CommunicationOutcomeDialog(
                    lead = lead,
                    channel = channel,
                    elapsedSeconds = elapsed,
                    onDismiss = { promptOutcomeForChannel = null },
                    onSubmit = { outcome, remark, sched, type, offsetHrs, dueLabel ->
                        val dueTs = if (sched) Timestamp(Date(System.currentTimeMillis() + offsetHrs * 3600L * 1000L)) else null
                        onLogCommunication(lead, channel, outcome, remark, sched, type, dueTs, dueLabel) {
                            promptOutcomeForChannel = null
                        }
                    }
                )
            }

            if (showDisbursementDialog) {
                val matchedDsa = dsaPartners.firstOrNull { it.dsaCode.equals(lead.dsaId, ignoreCase = true) }
                DisbursementPayoutDialog(
                    lead = lead,
                    defaultCommissionRate = lead.dsaCommissionPercent ?: matchedDsa?.commissionRatePercent ?: 1.5,
                    onDismiss = { showDisbursementDialog = false },
                    onSubmit = { sanctioned, disbursed, pct, payoutStatus, markDisbursed, remark ->
                        onRecordDisbursement(
                            lead,
                            sanctioned,
                            disbursed,
                            pct,
                            payoutStatus,
                            markDisbursed,
                            remark
                        ) {
                            showDisbursementDialog = false
                        }
                    }
                )
            }

            if (showSiteVisitDialog) {
                var notes by remember { mutableStateOf("") }
                var capturing by remember { mutableStateOf(false) }
                val locLauncher = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.RequestMultiplePermissions()
                ) { perms ->
                    val ok = perms[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                        perms[Manifest.permission.ACCESS_COARSE_LOCATION] == true
                    if (ok) {
                        capturing = true
                        scope.launch {
                            LocationHelper.fetchCurrentLocation(context)
                                .onSuccess { gps ->
                                    capturing = false
                                    onLogSiteVisit(lead, gps.latitude, gps.longitude, gps.accuracyMeters, notes) {
                                        showSiteVisitDialog = false
                                    }
                                }
                                .onFailure { err ->
                                    capturing = false
                                    onShowMessage(FlmsErrorMapper.toUserMessage(err, "Location unavailable"))
                                }
                        }
                    } else {
                        onShowMessage("Location permission required for site visit check-in.")
                    }
                }
                AlertDialog(
                    onDismissRequest = { showSiteVisitDialog = false },
                    title = { Text("Customer Site Check-In") },
                    text = {
                        Column(
                            modifier = Modifier.imePadding(),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            FlmsLabeledTextField(
                                label = "Visit notes",
                                value = notes,
                                onValueChange = { notes = it },
                                placeholder = "Verified premises, met proprietor..."
                            )
                            if (capturing) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text("Capturing GPS...", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    },
                    confirmButton = {
                        TextButton(
                            enabled = !capturing,
                            onClick = {
                                val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                                val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                                if (fine || coarse) {
                                    capturing = true
                                    scope.launch {
                                        LocationHelper.fetchCurrentLocation(context)
                                            .onSuccess { gps ->
                                                capturing = false
                                                onLogSiteVisit(lead, gps.latitude, gps.longitude, gps.accuracyMeters, notes) {
                                                    showSiteVisitDialog = false
                                                }
                                            }
                                            .onFailure { err ->
                                                capturing = false
                                                onShowMessage(FlmsErrorMapper.toUserMessage(err, "Location unavailable"))
                                            }
                                    }
                                } else {
                                    locLauncher.launch(
                                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                                    )
                                }
                            }
                        ) { Text("Capture GPS & Check In") }
                    },
                    dismissButton = {
                        TextButton(onClick = { showSiteVisitDialog = false }) { Text("Cancel") }
                    }
                )
            }

            if (showFollowUpDialog) {
                AddFollowUpDialog(
                    onDismiss = { showFollowUpDialog = false },
                    onSubmit = { type, offsetHours, label, remark ->
                        val dueDate = Date(System.currentTimeMillis() + offsetHours * 3600L * 1000L)
                        onAddFollowUp(lead, type, Timestamp(dueDate), label, remark) {
                            showFollowUpDialog = false
                        }
                    }
                )
            }

            if (showStatusDialog) {
                UpdateStatusDialog(
                    currentStatus = currentStatus,
                    onDismiss = { showStatusDialog = false },
                    onSubmit = { newStatus, remark ->
                        onUpdateStatus(lead, newStatus, remark) {
                            showStatusDialog = false
                        }
                    }
                )
            }

            if (showEditLeadDialog) {
                EditLeadDetailsDialog(
                    lead = lead,
                    resolvedUiFields = resolvedUiFields,
                    onDismiss = { showEditLeadDialog = false },
                    onSave = { name, mobile, pan, amount, area, pin, address, scheme ->
                        onEditLead(lead, name, mobile, pan, amount, area, pin, address, scheme) {
                            showEditLeadDialog = false
                        }
                    }
                )
            }
        }
    }
}

@Composable
private fun DetailKeyValueRow(label: String, value: String, numericValue: Boolean = false) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text = label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            text = value,
            style = if (numericValue) MaterialTheme.typography.titleMedium.merge(FlmsNumericStyle) else MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            fontWeight = FontWeight.SemiBold
        )
    }
}

@Composable
private fun EditLeadDetailsDialog(
    lead: Lead,
    resolvedUiFields: Map<String, UiFieldRule>,
    onDismiss: () -> Unit,
    onSave: (String?, String?, String?, Long?, String?, String?, String?, String?) -> Unit
) {
    val nameRule = resolvedUiFields["lead.customerName"] ?: UiFieldRule()
    val mobileRule = resolvedUiFields["lead.mobile"] ?: UiFieldRule()
    val panRule = resolvedUiFields["lead.panNumber"] ?: UiFieldRule()
    val amountRule = resolvedUiFields["lead.loanAmount"] ?: UiFieldRule()
    val geoRule = resolvedUiFields["lead.geography"] ?: UiFieldRule()

    var customerName by remember(lead.id) { mutableStateOf(lead.customerName) }
    var mobile by remember(lead.id) { mutableStateOf(lead.mobile) }
    var panNumber by remember(lead.id) { mutableStateOf(lead.panNumber) }
    var loanAmountInput by remember(lead.id) { mutableStateOf(lead.loanAmount.toString()) }
    var area by remember(lead.id) { mutableStateOf(lead.area) }
    var pinCode by remember(lead.id) { mutableStateOf(lead.pinCode) }
    var addressLine by remember(lead.id) { mutableStateOf(lead.addressLine) }
    var scheme by remember(lead.id) { mutableStateOf(lead.scheme) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit Lead ${lead.leadNumber}") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (nameRule.visible) {
                    FlmsLabeledTextField(
                        label = "Customer / Entity Name",
                        value = customerName,
                        onValueChange = { customerName = it; errorMsg = null },
                        placeholder = "Customer Name",
                        enabled = nameRule.editable,
                        testTag = "edit_lead_name_input"
                    )
                }
                if (mobileRule.visible) {
                    FlmsLabeledTextField(
                        label = "Mobile (10 digits)",
                        value = mobile,
                        onValueChange = { mobile = it.filter { c -> c.isDigit() }.take(10); errorMsg = null },
                        placeholder = "9876543210",
                        enabled = mobileRule.editable,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        testTag = "edit_lead_mobile_input"
                    )
                }
                if (panRule.visible) {
                    FlmsLabeledTextField(
                        label = if (panRule.required) "PAN Number *" else "PAN Number",
                        value = panNumber,
                        onValueChange = { panNumber = it.uppercase().filter { c -> c.isLetterOrDigit() }.take(10); errorMsg = null },
                        placeholder = "ABCDE1234F",
                        enabled = panRule.editable,
                        testTag = "edit_lead_pan_input"
                    )
                }
                if (amountRule.visible) {
                    FlmsLabeledTextField(
                        label = "Loan Amount (₹)",
                        value = loanAmountInput,
                        onValueChange = { loanAmountInput = it.filter { c -> c.isDigit() }.take(10); errorMsg = null },
                        placeholder = "1000000",
                        enabled = amountRule.editable,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        testTag = "edit_lead_amount_input"
                    )
                }
                FlmsLabeledTextField(
                    label = "Scheme (optional)",
                    value = scheme,
                    onValueChange = { scheme = it },
                    placeholder = "MSME Growth Scheme",
                    testTag = "edit_lead_scheme_input"
                )
                if (geoRule.visible) {
                    FlmsLabeledTextField(
                        label = "Area",
                        value = area,
                        onValueChange = { area = it },
                        placeholder = "Area",
                        enabled = geoRule.editable
                    )
                    FlmsLabeledTextField(
                        label = "PIN Code (6 digits)",
                        value = pinCode,
                        onValueChange = { pinCode = it.filter { c -> c.isDigit() }.take(6); errorMsg = null },
                        placeholder = "400001",
                        enabled = geoRule.editable,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                    )
                }
                FlmsLabeledTextField(
                    label = "Address Line",
                    value = addressLine,
                    onValueChange = { addressLine = it },
                    placeholder = "Full address"
                )
                if (errorMsg != null) {
                    FlmsBannerCard(message = errorMsg.orEmpty(), isError = true)
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val cleanName = customerName.trim()
                    val cleanMobile = mobile.filter { it.isDigit() }
                    val cleanPan = panNumber.trim().uppercase()
                    val parsedAmount = loanAmountInput.toLongOrNull() ?: 0L
                    when {
                        nameRule.visible && nameRule.editable && cleanName.length < 2 ->
                            errorMsg = "Enter a valid customer name (min 2 chars)"
                        mobileRule.visible && mobileRule.editable && cleanMobile.length != 10 ->
                            errorMsg = "Enter a valid 10-digit mobile number"
                        panRule.visible && panRule.editable && (panRule.required || cleanPan.isNotEmpty()) && !Regex("^[A-Z]{5}[0-9]{4}[A-Z]$").matches(cleanPan) ->
                            errorMsg = "Enter a valid 10-character PAN (e.g. ABCDE1234F)"
                        amountRule.visible && amountRule.editable && parsedAmount < 10_000L ->
                            errorMsg = "Loan amount must be at least ₹10,000"
                        geoRule.visible && geoRule.editable && pinCode.isNotBlank() && pinCode.length != 6 ->
                            errorMsg = "PIN code must be 6 digits"
                        else -> onSave(
                            cleanName.takeIf { nameRule.visible && nameRule.editable },
                            cleanMobile.takeIf { mobileRule.visible && mobileRule.editable },
                            cleanPan.takeIf { panRule.visible && panRule.editable },
                            parsedAmount.takeIf { amountRule.visible && amountRule.editable },
                            area.trim().takeIf { geoRule.visible && geoRule.editable },
                            pinCode.trim().takeIf { geoRule.visible && geoRule.editable },
                            addressLine.trim(),
                            scheme.trim()
                        )
                    }
                },
                modifier = Modifier.testTag("edit_lead_save_button")
            ) {
                Text("Save Changes", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun AddFollowUpDialog(
    onDismiss: () -> Unit,
    onSubmit: (TaskType, Long, String, String) -> Unit
) {
    var selectedType by remember { mutableStateOf(TaskType.CALL) }
    var selectedSlot by remember { mutableStateOf("Tomorrow, 11:00 AM" to 24L) }
    var remark by remember { mutableStateOf("") }
    var err by remember { mutableStateOf<String?>(null) }

    val slotOptions = listOf("Today, 4:00 PM" to 4L, "Tomorrow, 11:00 AM" to 24L, "In 3 days" to 72L)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Schedule Follow-up") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = "Follow-up type",
                    selectedValue = selectedType.label,
                    placeholder = "Select",
                    options = listOf(TaskType.CALL, TaskType.VISIT, TaskType.DOCS, TaskType.KYC).map { it.label },
                    onOptionSelected = { label -> selectedType = TaskType.entries.firstOrNull { it.label == label } ?: TaskType.CALL }
                )
                FlmsDropdownField(
                    label = "When",
                    selectedValue = selectedSlot.first,
                    placeholder = "Select",
                    options = slotOptions.map { it.first },
                    onOptionSelected = { label -> selectedSlot = slotOptions.firstOrNull { it.first == label } ?: slotOptions[1] }
                )
                FlmsLabeledTextField(
                    label = "Remark",
                    value = remark,
                    onValueChange = { remark = it; err = null },
                    placeholder = "Enter follow-up notes"
                )
                if (err != null) {
                    Text(err.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                if (remark.isBlank()) err = "Enter a remark"
                else onSubmit(selectedType, selectedSlot.second, selectedSlot.first, remark)
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun UpdateStatusDialog(
    currentStatus: LeadStatus,
    onDismiss: () -> Unit,
    onSubmit: (LeadStatus, String) -> Unit
) {
    var selectedStatus by remember { mutableStateOf(currentStatus) }
    var remark by remember { mutableStateOf("") }
    var err by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Update Lead Status") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = "New status",
                    selectedValue = selectedStatus.label,
                    placeholder = "Select status",
                    options = LeadStatus.entries.map { it.label },
                    onOptionSelected = { label -> selectedStatus = LeadStatus.entries.firstOrNull { it.label == label } ?: currentStatus }
                )
                FlmsLabeledTextField(
                    label = "Status remark",
                    value = remark,
                    onValueChange = { remark = it; err = null },
                    placeholder = "Reason or update details"
                )
                if (err != null) {
                    Text(err.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                if (remark.isBlank()) err = "Enter a status remark"
                else onSubmit(selectedStatus, remark)
            }) { Text("Update") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}
