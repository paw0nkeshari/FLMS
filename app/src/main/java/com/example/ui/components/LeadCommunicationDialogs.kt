package com.example.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.TaskType

@Composable
fun WhatsAppTemplateDialog(
    lead: Lead,
    onDismiss: () -> Unit,
    onSendMessage: (String) -> Unit
) {
    val templates = remember(lead) {
        listOf(
            "Initial Greeting" to "Hello ${lead.customerName}, thank you for applying for ${lead.product} (${FlmsFormatters.formatCompactInr(lead.loanAmount)}) via FLMS. Ref: ${lead.leadNumber}. Let me know a good time to connect.",
            "KYC Doc Request" to "Hello ${lead.customerName}, to fast-track your ${lead.product} (${lead.leadNumber}), please share clear masked Aadhaar, PAN, or address proof photos here or during our visit.",
            "Status Update" to "Hello ${lead.customerName}, update on ${lead.leadNumber}: your ${lead.product} file is currently under ${lead.status.lowercase()}. Reply here if you need any assistance."
        )
    }
    var selectedIdx by remember { mutableStateOf(0) }
    var message by remember(lead) { mutableStateOf(templates[0].second) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("WhatsApp Quick Message") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsDropdownField(
                    label = "Template",
                    selectedValue = templates[selectedIdx].first,
                    placeholder = "Choose template",
                    options = templates.map { it.first },
                    onOptionSelected = { label ->
                        val idx = templates.indexOfFirst { it.first == label }.coerceAtLeast(0)
                        selectedIdx = idx
                        message = templates[idx].second
                    }
                )
                FlmsLabeledTextField(
                    label = "Prefilled message",
                    value = message,
                    onValueChange = { message = it },
                    placeholder = "Enter WhatsApp message",
                    singleLine = false
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = message.isNotBlank(),
                onClick = { onSendMessage(message) }
            ) {
                Text("Open WhatsApp")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CommunicationOutcomeDialog(
    lead: Lead,
    channel: String,
    elapsedSeconds: Long,
    onDismiss: () -> Unit,
    onSubmit: (
        outcome: String,
        remark: String,
        scheduleNext: Boolean,
        nextTaskType: TaskType,
        nextOffsetHours: Long,
        nextDueLabel: String
    ) -> Unit
) {
    val outcomes = remember {
        listOf(
            "Connected · Interested",
            "Docs promised",
            "Callback requested",
            "Not reachable"
        )
    }
    var selectedOutcome by remember { mutableStateOf(outcomes.first()) }
    var remark by remember { mutableStateOf("") }
    var scheduleNext by remember { mutableStateOf(true) }
    var nextType by remember { mutableStateOf(TaskType.CALL) }
    val slotOptions = remember {
        listOf(
            "In 4 hours" to 4L,
            "Tomorrow, 11:00 AM" to 24L,
            "In 3 days" to 72L
        )
    }
    var selectedSlot by remember { mutableStateOf(slotOptions[1]) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("Log $channel Outcome")
                Text(
                    text = "${lead.customerName} · ${elapsedSeconds.coerceAtLeast(1L)}s session",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    outcomes.forEach { tag ->
                        FilterChip(
                            selected = selectedOutcome == tag,
                            onClick = { selectedOutcome = tag },
                            label = { Text(tag, style = MaterialTheme.typography.labelSmall) }
                        )
                    }
                }
                FlmsLabeledTextField(
                    label = "Summary notes",
                    value = remark,
                    onValueChange = { remark = it },
                    placeholder = "Customer response / next steps"
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { scheduleNext = !scheduleNext },
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Checkbox(checked = scheduleNext, onCheckedChange = { scheduleNext = it })
                    Text("Schedule next follow-up task", style = MaterialTheme.typography.bodySmall)
                }
                if (scheduleNext) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FlmsDropdownField(
                            label = "Task",
                            selectedValue = nextType.label,
                            placeholder = "Select",
                            options = listOf(TaskType.CALL, TaskType.DOCS, TaskType.VISIT, TaskType.KYC).map { it.label },
                            onOptionSelected = { l ->
                                nextType = TaskType.entries.firstOrNull { it.label == l } ?: TaskType.CALL
                            },
                            modifier = Modifier.weight(1f)
                        )
                        FlmsDropdownField(
                            label = "When",
                            selectedValue = selectedSlot.first,
                            placeholder = "Select",
                            options = slotOptions.map { it.first },
                            onOptionSelected = { l ->
                                selectedSlot = slotOptions.firstOrNull { it.first == l } ?: slotOptions[1]
                            },
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSubmit(
                    selectedOutcome,
                    remark.ifBlank { "$selectedOutcome (${elapsedSeconds}s)" },
                    scheduleNext,
                    nextType,
                    selectedSlot.second,
                    selectedSlot.first
                )
            }) {
                Text("Save Log")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Skip") }
        }
    )
}
