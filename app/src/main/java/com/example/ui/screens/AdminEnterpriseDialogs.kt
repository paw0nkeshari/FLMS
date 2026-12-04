package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.example.auth.AdminProvisionResult
import com.example.auth.AuthValidation
import com.example.data.model.BranchConfig
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.GeoCountry
import com.example.data.model.GeoState
import com.example.data.model.Lead
import com.example.data.model.MasterDataValidator
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiFieldCatalog
import com.example.data.model.UiFieldConfigDoc
import com.example.data.model.UiFieldRule
import com.example.ui.components.FlmsBannerCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.theme.LocalFlmsColors
import com.google.firebase.Timestamp
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class ProvisionEmployeeInput(
    val loginId: String,
    val name: String,
    val mobile: String,
    val contactEmail: String,
    val role: String,
    val designation: String,
    val department: String,
    val branchId: String,
    val branchName: String,
    val reportsTo: String,
    val monthlyTarget: Long,
    val temporaryPassword: String
)

@Composable
fun ProvisionEmployeeDialog(
    branches: List<BranchConfig>,
    isSubmitting: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (ProvisionEmployeeInput) -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(
                    text = "Employee Account Provisioning",
                    style = MaterialTheme.typography.titleLarge
                )
                Text(
                    text = "Authorized Admin Workstation Required",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "Employee accounts are provisioned securely through the Web Admin Control Panel paired with an authorized Admin Desktop Bridge.",
                    style = MaterialTheme.typography.bodyMedium
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = "How to Provision a Staff Account:",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "1. Sign in as an Admin on your authorized desktop workstation.\n2. Start the Admin Desktop Bridge service on your workstation.\n3. Open the Web Admin Control Panel -> Employee Provisioning to create the Login ID and issue a one-time temporary password.",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
                Text(
                    text = "Your operator identity is verified against the FLMS Admin registry, Login IDs are reserved atomically, and temporary credentials must be changed on first sign-in.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.testTag("provision_close_button")
            ) {
                Text("Understood")
            }
        },
        dismissButton = {}
    )
}

@Composable
private fun PasswordRuleRow(label: String, met: Boolean) {
    val semantic = LocalFlmsColors.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(
            imageVector = if (met) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
            contentDescription = null,
            tint = if (met) semantic.successFg else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(15.dp)
        )
        Spacer(modifier = Modifier.width(6.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = if (met) semantic.successFg else MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
fun ProvisionResultOnceDialog(
    result: AdminProvisionResult,
    onDismiss: () -> Unit,
    onCopied: (String) -> Unit
) {
    val clipboard = LocalClipboardManager.current
    val semantic = LocalFlmsColors.current
    val copyBlock = "FLMS Credentials\nLogin ID: ${result.loginId}\nTemp Password: ${result.tempPassword}\n(Must be changed on first sign-in)"

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Employee Provisioned") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Share these credentials securely. The temporary password is shown only once and is never stored in Firestore.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = semantic.infoBg
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text("Login ID: ${result.loginId}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = semantic.infoFg)
                        Text("Auth Email: ${result.authEmail}", style = MaterialTheme.typography.bodySmall, color = semantic.infoFg)
                        Text("Temp Password: ${result.tempPassword}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = semantic.infoFg)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                clipboard.setText(AnnotatedString(copyBlock))
                onCopied("Credentials copied to clipboard")
            }) {
                Icon(Icons.Outlined.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Copy Credentials")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Done") }
        }
    )
}

@Composable
fun AssignTaskDialog(
    teamUsers: List<EmployeeProfile>,
    leads: List<Lead>,
    onDismiss: () -> Unit,
    onSave: (EmployeeProfile, String, String, TaskType, TaskPriority, Timestamp, String, Lead?) -> Unit
) {
    val activeUsers = remember(teamUsers) { teamUsers.filter { it.isActive } }
    var selectedAssignee by remember(activeUsers) { mutableStateOf(activeUsers.firstOrNull()) }
    var selectedLead by remember { mutableStateOf<Lead?>(null) }
    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var taskType by remember { mutableStateOf(TaskType.CALL) }
    var priority by remember { mutableStateOf(TaskPriority.MEDIUM) }
    var dueInDaysText by remember { mutableStateOf("1") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Assign Team Task") },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FlmsDropdownField(
                    label = "Assignee *",
                    selectedValue = selectedAssignee?.let { "${it.name} (${it.role})" }.orEmpty(),
                    placeholder = "Select team member",
                    options = activeUsers.map { "${it.name} (${it.role})" },
                    onOptionSelected = { label ->
                        selectedAssignee = activeUsers.firstOrNull { "${it.name} (${it.role})" == label }
                    }
                )
                FlmsDropdownField(
                    label = "Linked Lead (optional)",
                    selectedValue = selectedLead?.let { "${it.leadNumber} · ${it.customerName}" } ?: "General / No Lead",
                    placeholder = "General / No Lead",
                    options = listOf("General / No Lead") + leads.take(40).map { "${it.leadNumber} · ${it.customerName}" },
                    onOptionSelected = { label ->
                        selectedLead = if (label == "General / No Lead") null
                        else leads.firstOrNull { "${it.leadNumber} · ${it.customerName}" == label }
                    }
                )
                FlmsLabeledTextField(
                    label = "Task Title *",
                    value = title,
                    onValueChange = { title = it },
                    placeholder = "Collect latest GST return / follow up"
                )
                FlmsLabeledTextField(
                    label = "Instructions",
                    value = description,
                    onValueChange = { description = it },
                    placeholder = "Checklist or notes for officer",
                    singleLine = false
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FlmsDropdownField(
                        label = "Type",
                        selectedValue = taskType.label,
                        placeholder = "Call",
                        options = TaskType.entries.map { it.label },
                        onOptionSelected = { l -> taskType = TaskType.entries.firstOrNull { it.label == l } ?: TaskType.CALL },
                        modifier = Modifier.weight(1f)
                    )
                    FlmsDropdownField(
                        label = "Priority",
                        selectedValue = priority.label,
                        placeholder = "Medium",
                        options = TaskPriority.entries.map { it.label },
                        onOptionSelected = { l -> priority = TaskPriority.entries.firstOrNull { it.label == l } ?: TaskPriority.MEDIUM },
                        modifier = Modifier.weight(1f)
                    )
                }
                FlmsLabeledTextField(
                    label = "Due in (days from today)",
                    value = dueInDaysText,
                    onValueChange = { dueInDaysText = it.filter { c -> c.isDigit() }.take(3) },
                    placeholder = "1",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = selectedAssignee != null && title.trim().length >= 2,
                onClick = {
                    val assignee = selectedAssignee ?: return@TextButton
                    val days = (dueInDaysText.toLongOrNull() ?: 1L).coerceIn(0L, 180L)
                    val dueMillis = System.currentTimeMillis() + days * 86_400_000L
                    val dueLabel = SimpleDateFormat("dd MMM yyyy", Locale.getDefault()).format(Date(dueMillis))
                    onSave(
                        assignee,
                        title.trim(),
                        description.trim(),
                        taskType,
                        priority,
                        Timestamp(Date(dueMillis)),
                        dueLabel,
                        selectedLead
                    )
                }
            ) { Text("Assign Task") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun EditTaskAdminDialog(
    task: FieldTask,
    teamUsers: List<EmployeeProfile>,
    onDismiss: () -> Unit,
    onSave: (TaskProgressStatus, TaskPriority, EmployeeProfile?) -> Unit
) {
    var status by remember(task.id) { mutableStateOf(task.resolvedStatus) }
    var priority by remember(task.id) { mutableStateOf(TaskPriority.fromCode(task.priority)) }
    val activeUsers = remember(teamUsers) { teamUsers.filter { it.isActive } }
    var assignee by remember(task.id, activeUsers) {
        mutableStateOf(activeUsers.firstOrNull { it.userId == task.ownerId })
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(task.title, style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Current owner: ${task.ownerName} · Due ${task.dueLabel.ifBlank { "—" }}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsDropdownField(
                    label = "Status",
                    selectedValue = status.label,
                    placeholder = "Open",
                    options = TaskProgressStatus.entries.map { it.label },
                    onOptionSelected = { l -> status = TaskProgressStatus.entries.firstOrNull { it.label == l } ?: status }
                )
                FlmsDropdownField(
                    label = "Priority",
                    selectedValue = priority.label,
                    placeholder = "Medium",
                    options = TaskPriority.entries.map { it.label },
                    onOptionSelected = { l -> priority = TaskPriority.entries.firstOrNull { it.label == l } ?: priority }
                )
                if (activeUsers.isNotEmpty()) {
                    FlmsDropdownField(
                        label = "Reassign Officer",
                        selectedValue = assignee?.let { "${it.name} (${it.role})" } ?: task.ownerName,
                        placeholder = "Select officer",
                        options = activeUsers.map { "${it.name} (${it.role})" },
                        onOptionSelected = { l -> assignee = activeUsers.firstOrNull { "${it.name} (${it.role})" == l } }
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(status, priority, assignee) }) { Text("Update Task") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}

@Composable
fun AddMasterOptionDialog(
    onDismiss: () -> Unit,
    onSave: (String, String, String) -> Unit
) {
    var optionType by remember { mutableStateOf("ENTITY_TYPE") }
    var code by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Configurable Option") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FlmsDropdownField(
                    label = "Option Category",
                    selectedValue = optionType,
                    placeholder = "ENTITY_TYPE",
                    options = listOf("ENTITY_TYPE", "PREMISES_TYPE", "BUSINESS_TYPE"),
                    onOptionSelected = { optionType = it }
                )
                FlmsLabeledTextField(
                    label = "Code *",
                    value = code,
                    onValueChange = { code = it.uppercase().replace(" ", "_") },
                    placeholder = "OPC"
                )
                FlmsLabeledTextField(
                    label = "Display Label *",
                    value = label,
                    onValueChange = { label = it },
                    placeholder = "One Person Company"
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = code.isNotBlank() && label.isNotBlank(),
                onClick = { onSave(optionType, code.trim(), label.trim()) }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun AddGeoItemDialog(
    countries: List<GeoCountry>,
    states: List<GeoState>,
    onDismiss: () -> Unit,
    onAddCountry: (String, String) -> Unit,
    onAddState: (String, String, String) -> Unit,
    onAddDistrict: (String, String, String) -> Unit
) {
    val activeCountries = remember(countries) { countries.filter { it.active && !it.archived } }
    val activeStates = remember(states) { states.filter { it.active && !it.archived } }

    var kind by remember { mutableStateOf("STATE") }
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var selectedCountry by remember(activeCountries) { mutableStateOf(activeCountries.firstOrNull()) }
    var selectedState by remember(activeStates) { mutableStateOf(activeStates.firstOrNull()) }
    var attemptedSubmit by remember { mutableStateOf(false) }

    val validationError = when (kind) {
        "COUNTRY" -> MasterDataValidator.validateGeoCountry(name, code)
        "STATE" -> MasterDataValidator.validateGeoState(
            countryId = selectedCountry?.id ?: "country_in",
            name = name,
            code = code
        )
        else -> MasterDataValidator.validateGeoDistrict(
            stateId = selectedState?.id.orEmpty(),
            name = name
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add Geography Master") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FlmsDropdownField(
                    label = "Level",
                    selectedValue = kind,
                    placeholder = "STATE",
                    options = listOf("COUNTRY", "STATE", "DISTRICT"),
                    onOptionSelected = {
                        kind = it
                        attemptedSubmit = false
                    }
                )
                when (kind) {
                    "COUNTRY" -> {
                        FlmsLabeledTextField(label = "Country Name *", value = name, onValueChange = { name = it }, placeholder = "India")
                        FlmsLabeledTextField(
                            label = "Country Code * (2–16 chars)",
                            value = code,
                            onValueChange = { code = it.uppercase().filter { c -> c.isLetterOrDigit() || c == '_' || c == '-' }.take(16) },
                            placeholder = "IN"
                        )
                    }
                    "STATE" -> {
                        if (activeCountries.isNotEmpty()) {
                            FlmsDropdownField(
                                label = "Country *",
                                selectedValue = selectedCountry?.name.orEmpty(),
                                placeholder = "India",
                                options = activeCountries.map { it.name },
                                onOptionSelected = { cn -> selectedCountry = activeCountries.firstOrNull { it.name == cn } }
                            )
                        }
                        FlmsLabeledTextField(label = "State Name *", value = name, onValueChange = { name = it }, placeholder = "Rajasthan")
                        FlmsLabeledTextField(
                            label = "State Code *",
                            value = code,
                            onValueChange = { code = it.uppercase().filter { c -> c.isLetterOrDigit() || c == '_' || c == '-' }.take(20) },
                            placeholder = "RJ"
                        )
                    }
                    else -> {
                        FlmsDropdownField(
                            label = "Active State *",
                            selectedValue = selectedState?.name.orEmpty(),
                            placeholder = if (activeStates.isEmpty()) "Create an active State first" else "Select state",
                            options = activeStates.map { it.name },
                            enabled = activeStates.isNotEmpty(),
                            onOptionSelected = { sn -> selectedState = activeStates.firstOrNull { it.name == sn } }
                        )
                        FlmsLabeledTextField(label = "District Name *", value = name, onValueChange = { name = it }, placeholder = "Jaipur")
                    }
                }
                if ((attemptedSubmit || name.isNotBlank() || code.isNotBlank() || (kind == "DISTRICT" && activeStates.isEmpty())) && validationError != null) {
                    FlmsBannerCard(message = validationError, isError = true)
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = validationError == null,
                onClick = {
                    attemptedSubmit = true
                    if (validationError == null) {
                        when (kind) {
                            "COUNTRY" -> onAddCountry(name.trim(), code.trim())
                            "STATE" -> onAddState(selectedCountry?.id ?: "country_in", name.trim(), code.trim())
                            else -> selectedState?.let { onAddDistrict(it.id, it.name, name.trim()) }
                        }
                    }
                }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun EditUiFieldRuleDialog(
    uiFieldConfigs: Map<String, UiFieldConfigDoc>,
    onDismiss: () -> Unit,
    onSave: (String, String, String, UiFieldRule) -> Unit
) {
    var targetRole by remember { mutableStateOf("RM") }
    var selectedFieldKey by remember { mutableStateOf(UiFieldCatalog.items.first().key) }
    val existingRule = uiFieldConfigs["ROLE_$targetRole"]?.fields?.get(selectedFieldKey)
        ?: UiFieldCatalog.byKey[selectedFieldKey]?.let {
            UiFieldRule(it.defaultVisible, it.defaultRequired, it.defaultEditable)
        } ?: UiFieldRule()

    var visible by remember(targetRole, selectedFieldKey, uiFieldConfigs) { mutableStateOf(existingRule.visible) }
    var required by remember(targetRole, selectedFieldKey, uiFieldConfigs) { mutableStateOf(existingRule.required) }
    var editable by remember(targetRole, selectedFieldKey, uiFieldConfigs) { mutableStateOf(existingRule.editable) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Configure UI Field Rule") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlmsDropdownField(
                    label = "Target Role",
                    selectedValue = targetRole,
                    placeholder = "RM",
                    options = listOf("RM", "LO", "BM", "CPA", "COO", "CEO"),
                    onOptionSelected = { targetRole = it }
                )
                FlmsDropdownField(
                    label = "Field",
                    selectedValue = UiFieldCatalog.byKey[selectedFieldKey]?.label ?: selectedFieldKey,
                    placeholder = "Select field",
                    options = UiFieldCatalog.items.map { it.label },
                    onOptionSelected = { label ->
                        selectedFieldKey = UiFieldCatalog.items.firstOrNull { it.label == label }?.key ?: selectedFieldKey
                    }
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Visible", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = visible, onCheckedChange = {
                        visible = it
                        if (!it) required = false
                    })
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Required", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = required, enabled = visible, onCheckedChange = { required = it })
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Editable", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = editable, enabled = visible, onCheckedChange = { editable = it })
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSave("ROLE", targetRole, selectedFieldKey, UiFieldRule(visible, required, editable))
            }) { Text("Save Rule") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun ManageEmployeeAccessDialog(
    user: EmployeeProfile,
    currentActorUid: String,
    canManageAdmins: Boolean,
    onDismiss: () -> Unit,
    onSaveRoleAndTarget: (String, Long, Long) -> Unit,
    onChangeStatus: (String, String) -> Unit,
    onToggleAdminPrivilege: (Boolean, String) -> Unit
) {
    val semantic = LocalFlmsColors.current
    var role by remember(user.userId) { mutableStateOf(user.role) }
    var monthlyTarget by remember(user.userId) { mutableStateOf(user.monthlyTarget.toString()) }
    var volumeTarget by remember(user.userId) { mutableStateOf(user.monthlyVolumeTarget.toString()) }
    var reason by remember { mutableStateOf("") }
    val isSelf = user.userId == currentActorUid
    val isCurrentlyAdmin = user.role.equals("ADMIN", ignoreCase = true)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("Manage ${user.name}", style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "${user.loginId.ifBlank { user.email }} · Status: ${user.status}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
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
                HorizontalDivider(color = semantic.cardBorder)
                FlmsLabeledTextField(
                    label = "Audit Reason (optional)",
                    value = reason,
                    onValueChange = { reason = it },
                    placeholder = "Reason for status or privilege change"
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    val targetStatus = if (user.isActive) "INACTIVE" else "ACTIVE"
                    TextButton(
                        enabled = !isSelf,
                        onClick = { onChangeStatus(targetStatus, reason) }
                    ) {
                        Text(
                            text = if (user.isActive) "Deactivate" else "Reactivate",
                            color = if (user.isActive) semantic.dangerFg else semantic.successFg
                        )
                    }
                    if (!user.status.equals("ARCHIVED", ignoreCase = true) && !isSelf) {
                        TextButton(onClick = { onChangeStatus("ARCHIVED", reason) }) {
                            Text("Archive", color = semantic.warningFg)
                        }
                    }
                }
                if (canManageAdmins && !isSelf) {
                    TextButton(
                        onClick = { onToggleAdminPrivilege(!isCurrentlyAdmin, reason) }
                    ) {
                        Text(
                            text = if (isCurrentlyAdmin) "Revoke Admin Privilege" else "Grant Admin Privilege",
                            color = if (isCurrentlyAdmin) semantic.dangerFg else MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSaveRoleAndTarget(
                    role,
                    monthlyTarget.toLongOrNull() ?: user.monthlyTarget,
                    volumeTarget.toLongOrNull() ?: user.monthlyVolumeTarget
                )
            }) { Text("Save Role & Targets") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}
