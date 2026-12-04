package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.OfflineTaskEntity
import com.example.data.model.DocType
import com.example.data.model.FlmsFormatters
import com.example.data.model.TaskPriority
import com.example.data.model.TaskType
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.StatusPill
import com.example.ui.components.TaskTypeBadge
import com.example.ui.theme.FlmsApricot
import com.example.ui.theme.LocalFlmsColors
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private data class OutboxDocumentMeta(
    val docType: DocType,
    val fileName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val captureSource: String
)

private fun parseOutboxDocuments(serializedDocsJson: String): List<OutboxDocumentMeta> {
    if (serializedDocsJson.isBlank()) return emptyList()
    return runCatching {
        val arr = JSONArray(serializedDocsJson)
        buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                add(
                    OutboxDocumentMeta(
                        docType = DocType.fromCode(obj.optString("docType")),
                        fileName = obj.optString("fileName").ifBlank { "Document ${i + 1}" },
                        mimeType = obj.optString("mimeType").ifBlank { "application/octet-stream" },
                        sizeBytes = obj.optLong("sizeBytes", 0L),
                        captureSource = obj.optString("captureSource", "DOCUMENT_PICKER")
                    )
                )
            }
        }
    }.getOrDefault(emptyList())
}

private fun formatFileSize(bytes: Long): String {
    if (bytes <= 0L) return "Unknown size"
    val kb = bytes / 1024.0
    return if (kb >= 1024.0) {
        String.format(Locale.US, "%.1f MB", kb / 1024.0)
    } else {
        String.format(Locale.US, "%.0f KB", kb.coerceAtLeast(1.0))
    }
}

@Composable
fun PendingOutboxScreen(
    offlineLeads: List<OfflineLeadEntity>,
    offlineTasks: List<OfflineTaskEntity> = emptyList(),
    isOnline: Boolean,
    isSyncing: Boolean,
    syncingLeadId: String?,
    onBack: () -> Unit,
    onSyncAll: () -> Unit,
    onSyncSingle: (String) -> Unit,
    onDeleteOfflineLead: (String) -> Unit,
    onDeleteOfflineTask: (String) -> Unit = {}
) {
    BackHandler { onBack() }

    val semantic = LocalFlmsColors.current
    var reviewingLead by remember { mutableStateOf<OfflineLeadEntity?>(null) }
    var deletingLead by remember { mutableStateOf<OfflineLeadEntity?>(null) }

    val totalQueued = offlineLeads.size + offlineTasks.size
    val canSyncAny = isOnline && totalQueued > 0 && !isSyncing && syncingLeadId == null

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .navigationBarsPadding()
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f)
                ) {
                    FlmsBackButton(onClick = onBack)
                    Spacer(modifier = Modifier.width(6.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Pending Outbox",
                            style = MaterialTheme.typography.headlineSmall,
                            color = semantic.onHeader,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${offlineLeads.size} lead${if (offlineLeads.size == 1) "" else "s"}, ${offlineTasks.size} task${if (offlineTasks.size == 1) "" else "s"} saved locally",
                            style = MaterialTheme.typography.bodySmall,
                            color = semantic.onHeaderMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Surface(
                    shape = RoundedCornerShape(50),
                    color = semantic.headerGlass,
                    modifier = Modifier.testTag("outbox_connectivity_pill")
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(if (isOnline) Color(0xFF4ADE80) else FlmsApricot)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = if (isOnline) "Online" else "Offline",
                            style = MaterialTheme.typography.labelMedium,
                            color = semantic.onHeader
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                val failedCount = offlineLeads.count { it.syncStatus == "SYNC_FAILED" } +
                    offlineTasks.count { it.syncStatus == "SYNC_FAILED" }
                Text(
                    text = when {
                        totalQueued == 0 -> "All local items are synced"
                        failedCount > 0 -> "$failedCount need attention · Tap Review or Sync"
                        else -> "Queued for cloud upload"
                    },
                    style = MaterialTheme.typography.labelLarge,
                    color = semantic.onHeaderMuted,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.width(12.dp))
                Button(
                    onClick = onSyncAll,
                    enabled = canSyncAny,
                    shape = RoundedCornerShape(50),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.secondary,
                        contentColor = Color.White,
                        disabledContainerColor = semantic.headerGlass,
                        disabledContentColor = semantic.onHeaderMuted
                    ),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .testTag("outbox_sync_all_button")
                ) {
                    if (isSyncing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = Color.White
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Syncing...")
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.CloudSync,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Sync All", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!isOnline) {
                item(key = "offline_banner") {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = semantic.warningBannerBg,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("outbox_offline_notice")
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.CloudOff,
                                contentDescription = "Offline",
                                tint = semantic.warningFg,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(10.dp))
                            Text(
                                text = "You are offline. Local leads are safely stored in Room and will be ready to sync once connected.",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.warningFg
                            )
                        }
                    }
                }
            }

            if (offlineLeads.isEmpty() && offlineTasks.isEmpty()) {
                item(key = "outbox_empty") {
                    FlmsEmptyState(
                        icon = Icons.Outlined.CloudDone,
                        title = "Pending Outbox is empty",
                        subtitle = "Locally saved leads and offline tasks waiting to sync will appear here.",
                        modifier = Modifier.testTag("outbox_empty_state")
                    )
                }
            } else {
                if (offlineLeads.isNotEmpty()) {
                    item(key = "outbox_leads_header") {
                        Text(
                            text = "Queued Leads (${offlineLeads.size})",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    items(offlineLeads, key = { it.localId }) { entity ->
                        OutboxLeadCard(
                            entity = entity,
                            isOnline = isOnline,
                            isSyncingAll = isSyncing,
                            isThisSyncing = syncingLeadId == entity.localId,
                            anySingleSyncing = syncingLeadId != null,
                            onReview = { reviewingLead = entity },
                            onSyncNow = { onSyncSingle(entity.localId) },
                            onDeleteClick = { deletingLead = entity }
                        )
                    }
                }
                if (offlineTasks.isNotEmpty()) {
                    item(key = "outbox_tasks_header") {
                        Text(
                            text = "Queued Tasks (${offlineTasks.size})",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(top = if (offlineLeads.isNotEmpty()) 6.dp else 0.dp)
                        )
                    }
                    items(offlineTasks, key = { "task_${it.localId}" }) { task ->
                        OutboxTaskCard(
                            entity = task,
                            isOnline = isOnline,
                            isSyncingAll = isSyncing,
                            onSyncAll = onSyncAll,
                            onDeleteClick = { onDeleteOfflineTask(task.localId) }
                        )
                    }
                }
            }
        }
    }

    reviewingLead?.let { entity ->
        OutboxReviewDialog(
            entity = entity,
            isOnline = isOnline,
            isSyncDisabled = isSyncing || syncingLeadId != null,
            onDismiss = { reviewingLead = null },
            onSyncNow = {
                reviewingLead = null
                onSyncSingle(entity.localId)
            }
        )
    }

    deletingLead?.let { entity ->
        AlertDialog(
            onDismissRequest = { deletingLead = null },
            title = { Text("Remove from Pending Outbox?") },
            text = {
                Text(
                    "\"${entity.customerName.ifBlank { "This lead" }}\" has not been synced to Firestore yet. Deleting it will permanently discard the local copy."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val idToDelete = entity.localId
                        deletingLead = null
                        onDeleteOfflineLead(idToDelete)
                    },
                    modifier = Modifier.testTag("outbox_confirm_delete")
                ) {
                    Text("Delete", color = semantic.dangerFg, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { deletingLead = null }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun OutboxLeadCard(
    entity: OfflineLeadEntity,
    isOnline: Boolean,
    isSyncingAll: Boolean,
    isThisSyncing: Boolean,
    anySingleSyncing: Boolean,
    onReview: () -> Unit,
    onSyncNow: () -> Unit,
    onDeleteClick: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val docs = remember(entity.serializedDocsJson) { parseOutboxDocuments(entity.serializedDocsJson) }
    val createdLabel = remember(entity.createdAtMillis) {
        SimpleDateFormat("dd MMM, hh:mm a", Locale.US).format(Date(entity.createdAtMillis))
    }
    val isFailed = entity.syncStatus == "SYNC_FAILED"
    val syncButtonEnabled = isOnline && !isSyncingAll && !anySingleSyncing

    FlmsCard(
        cornerRadius = 20.dp,
        modifier = Modifier.testTag("outbox_card_${entity.localId}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            FlmsAvatarCircle(name = entity.customerName.ifBlank { "Lead" }, size = 44.dp)
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = entity.customerName.ifBlank { "Unnamed Lead" },
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${FlmsFormatters.maskMobile(entity.mobile)} · ${entity.product.ifBlank { entity.productCode.ifBlank { "Loan" } }}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.width(8.dp))
            StatusPill(
                text = if (isFailed) "Sync failed" else "Queued",
                bg = if (isFailed) semantic.dangerBg else semantic.warningBg,
                fg = if (isFailed) semantic.dangerFg else semantic.warningFg
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "${FlmsFormatters.formatInr(entity.loanAmount)} · ${entity.area.ifBlank { entity.branchName.ifBlank { entity.city } }}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = "${docs.size} doc${if (docs.size == 1) "" else "s"} · $createdLabel",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1
            )
        }

        if (!entity.lastSyncError.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(10.dp))
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = semantic.dangerBg,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Outlined.ErrorOutline,
                        contentDescription = null,
                        tint = semantic.dangerFg,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = entity.lastSyncError,
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg
                    )
                }
            }
        }

        HorizontalDivider(
            color = semantic.cardBorder,
            modifier = Modifier.padding(vertical = 12.dp)
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(
                onClick = onReview,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .testTag("outbox_review_${entity.localId}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.Visibility,
                    contentDescription = null,
                    modifier = Modifier.size(17.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text("Review", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            Button(
                onClick = onSyncNow,
                enabled = syncButtonEnabled,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                ),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                modifier = Modifier
                    .weight(1.15f)
                    .heightIn(min = 48.dp)
                    .testTag("outbox_sync_one_${entity.localId}")
            ) {
                if (isThisSyncing || isSyncingAll) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = MaterialTheme.colorScheme.onPrimary
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Syncing", maxLines = 1)
                } else {
                    Icon(
                        imageVector = Icons.Outlined.CloudSync,
                        contentDescription = null,
                        modifier = Modifier.size(17.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Sync Now", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            IconButton(
                onClick = onDeleteClick,
                enabled = !isThisSyncing && !isSyncingAll,
                modifier = Modifier
                    .size(48.dp)
                    .testTag("outbox_delete_${entity.localId}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.DeleteOutline,
                    contentDescription = "Delete local lead",
                    tint = semantic.dangerFg
                )
            }
        }
    }
}

@Composable
private fun OutboxReviewDialog(
    entity: OfflineLeadEntity,
    isOnline: Boolean,
    isSyncDisabled: Boolean,
    onDismiss: () -> Unit,
    onSyncNow: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val docs = remember(entity.serializedDocsJson) { parseOutboxDocuments(entity.serializedDocsJson) }
    val createdFull = remember(entity.createdAtMillis) {
        SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.US).format(Date(entity.createdAtMillis))
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(
                    text = entity.customerName.ifBlank { "Local Lead Details" },
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Saved locally · $createdFull",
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
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                ReviewSectionHeader("Customer & Entity")
                ReviewFieldRow("Mobile", entity.mobile)
                ReviewFieldRow("DSA ID", entity.dsaId.ifBlank { "Not provided" })
                ReviewFieldRow("Entity Type", entity.entityType.ifBlank { "—" })
                ReviewFieldRow("Premises", entity.premisesType.ifBlank { "—" })
                ReviewFieldRow("Business Location", entity.businessLocation.ifBlank { "—" })
                ReviewFieldRow("PAN", if (entity.panNumber.isBlank()) "Not provided" else FlmsFormatters.maskPan(entity.panNumber))
                if (entity.incorporationDate.isNotBlank()) {
                    ReviewFieldRow("Incorporation Date", entity.incorporationDate)
                }

                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 4.dp))
                ReviewSectionHeader("Address & GPS")
                ReviewFieldRow("Branch", entity.branchName.ifBlank { "—" })
                ReviewFieldRow("Area", entity.area.ifBlank { "—" })
                ReviewFieldRow("Address", entity.addressLine.ifBlank { "—" })
                ReviewFieldRow("City / District", listOf(entity.city, entity.district).filter { it.isNotBlank() }.joinToString(", ").ifBlank { "—" })
                ReviewFieldRow("State / PIN", listOf(entity.state, entity.pinCode).filter { it.isNotBlank() }.joinToString(" - ").ifBlank { "—" })
                if (entity.latitude != null && entity.longitude != null) {
                    val latLng = String.format(Locale.US, "%.5f, %.5f", entity.latitude, entity.longitude)
                    val acc = entity.gpsAccuracyMeters?.let { String.format(Locale.US, " (±%.0fm)", it) }.orEmpty()
                    ReviewFieldRow("GPS Pin", "$latLng$acc")
                }

                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 4.dp))
                ReviewSectionHeader("Loan & KYC")
                ReviewFieldRow("Product", "${entity.product.ifBlank { "—" }} (${entity.productCode.ifBlank { "—" }})")
                if (entity.scheme.isNotBlank()) {
                    ReviewFieldRow("Scheme", entity.scheme)
                }
                ReviewFieldRow("Type / Category", listOf(entity.productType, entity.productCategory).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "—" })
                ReviewFieldRow("Purpose", listOf(entity.purpose, entity.subPurpose).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "—" })
                ReviewFieldRow("Loan Amount", FlmsFormatters.formatInr(entity.loanAmount))
                ReviewFieldRow("KYC Consent", if (entity.kycConsentGiven) "Provided" else "Not attached / Optional")

                val customMap = remember(entity.customFieldsJson) {
                    buildMap {
                        if (entity.customFieldsJson.isNotBlank() && entity.customFieldsJson != "{}") {
                            runCatching {
                                val obj = JSONObject(entity.customFieldsJson)
                                val keys = obj.keys()
                                while (keys.hasNext()) {
                                    val k = keys.next()
                                    val v = obj.optString(k, "")
                                    if (v.isNotBlank()) put(k, v)
                                }
                            }
                        }
                    }
                }
                if (customMap.isNotEmpty()) {
                    HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 4.dp))
                    ReviewSectionHeader("Additional Form Fields")
                    customMap.forEach { (k, v) ->
                        ReviewFieldRow(k.replace("_", " ").replaceFirstChar { it.uppercase() }, v)
                    }
                }

                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 4.dp))
                ReviewSectionHeader("Attached Local Documents (${docs.size})")
                if (docs.isEmpty()) {
                    Text(
                        text = "No documents captured locally.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    docs.forEach { doc ->
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Description,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = doc.docType.label,
                                        style = MaterialTheme.typography.labelLarge,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Text(
                                        text = "${doc.fileName} · ${formatFileSize(doc.sizeBytes)} · ${doc.mimeType}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = onSyncNow,
                enabled = isOnline && !isSyncDisabled,
                modifier = Modifier.testTag("outbox_dialog_sync_now")
            ) {
                Text(if (isOnline) "Sync Now" else "Offline")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Close")
            }
        }
    )
}

@Composable
private fun ReviewSectionHeader(title: String) {
    Text(
        text = title,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.Bold
    )
}

@Composable
private fun ReviewFieldRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(0.42f)
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurface,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.weight(0.58f)
        )
    }
}

@Composable
private fun OutboxTaskCard(
    entity: OfflineTaskEntity,
    isOnline: Boolean,
    isSyncingAll: Boolean,
    onSyncAll: () -> Unit,
    onDeleteClick: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val taskType = TaskType.fromCode(entity.taskType)
    val priority = TaskPriority.fromCode(entity.priority)
    val isFailed = entity.syncStatus == "SYNC_FAILED"

    FlmsCard(
        cornerRadius = 20.dp,
        modifier = Modifier.testTag("outbox_task_card_${entity.localId}")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            TaskTypeBadge(type = taskType)
            Spacer(modifier = Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = entity.title,
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = listOfNotNull(
                        entity.dueLabel.takeIf { it.isNotBlank() },
                        priority.label,
                        entity.leadNumber.ifBlank { entity.customerName }.takeIf { it.isNotBlank() }
                    ).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.width(8.dp))
            StatusPill(
                text = if (isFailed) "Sync failed" else "Queued",
                bg = if (isFailed) semantic.dangerBg else semantic.warningBg,
                fg = if (isFailed) semantic.dangerFg else semantic.warningFg
            )
        }
        if (!entity.lastSyncError.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = entity.lastSyncError,
                style = MaterialTheme.typography.bodySmall,
                color = semantic.dangerFg
            )
        }
        HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 10.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Button(
                onClick = onSyncAll,
                enabled = isOnline && !isSyncingAll,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
            ) {
                Text("Sync Task Now")
            }
            IconButton(
                onClick = onDeleteClick,
                enabled = !isSyncingAll,
                modifier = Modifier
                    .size(48.dp)
                    .testTag("outbox_delete_task_${entity.localId}")
            ) {
                Icon(
                    imageVector = Icons.Outlined.DeleteOutline,
                    contentDescription = "Delete offline task",
                    tint = semantic.dangerFg
                )
            }
        }
    }
}
