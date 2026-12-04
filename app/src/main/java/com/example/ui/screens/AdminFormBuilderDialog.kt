package com.example.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.example.data.model.DynamicFieldDefinition
import com.example.data.model.FormSchemaDoc
import com.example.data.model.PermissionActionEntry
import com.example.data.model.PermissionCatalogEntry
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.StatusPill
import com.example.ui.theme.LocalFlmsColors

private val DYNAMIC_FIELD_TYPES = listOf(
    "TEXT",
    "NUMBER",
    "MOBILE",
    "EMAIL",
    "DATE",
    "TEXTAREA",
    "DROPDOWN",
    "RADIO",
    "CHECKBOX",
    "READONLY"
)

private val FORM_SECTIONS = listOf("STEP_1", "STEP_2", "STEP_3", "STEP_4")

@Composable
fun FormSchemaBuilderDialog(
    formSchema: FormSchemaDoc?,
    onDismiss: () -> Unit,
    onPublish: (List<DynamicFieldDefinition>, Int) -> Unit
) {
    val semantic = LocalFlmsColors.current
    val initialFields = remember(formSchema) {
        (formSchema?.fields.orEmpty()).sortedBy { it.order }
    }
    var fields by remember(formSchema) { mutableStateOf(initialFields) }
    var editingIndex by remember { mutableStateOf<Int?>(null) }
    var showFieldEditor by remember { mutableStateOf(false) }

    val nextVersion = (formSchema?.schemaVersion ?: 0) + 1

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("Dynamic Form Builder", style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "Schema v${formSchema?.schemaVersion ?: 1} -> v$nextVersion · ${fields.size} custom field${if (fields.size == 1) "" else "s"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Lead & KYC Capture Fields",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold
                    )
                    TextButton(
                        onClick = {
                            editingIndex = null
                            showFieldEditor = true
                        },
                        modifier = Modifier.testTag("form_builder_add_field_button")
                    ) {
                        Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Add Field")
                    }
                }

                if (fields.isEmpty()) {
                    Text(
                        text = "No dynamic custom fields published yet. Tap Add Field to capture extra data across Android and Staff Web.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    fields.forEachIndexed { idx, field ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                        ) {
                            Column(modifier = Modifier.padding(10.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = field.label.ifBlank { field.key },
                                            style = MaterialTheme.typography.titleSmall,
                                            fontWeight = FontWeight.Bold
                                        )
                                        Text(
                                            text = "${field.key} · ${field.section} · ${field.fieldType}" +
                                                if (field.required) " · Required" else "",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        IconButton(
                                            enabled = idx > 0,
                                            onClick = {
                                                val mutable = fields.toMutableList()
                                                val item = mutable.removeAt(idx)
                                                mutable.add(idx - 1, item)
                                                fields = mutable.mapIndexed { i, f -> f.copy(order = (i + 1) * 10) }
                                            },
                                            modifier = Modifier.size(36.dp)
                                        ) {
                                            Icon(Icons.Outlined.ArrowUpward, contentDescription = "Move up", modifier = Modifier.size(16.dp))
                                        }
                                        IconButton(
                                            enabled = idx < fields.lastIndex,
                                            onClick = {
                                                val mutable = fields.toMutableList()
                                                val item = mutable.removeAt(idx)
                                                mutable.add(idx + 1, item)
                                                fields = mutable.mapIndexed { i, f -> f.copy(order = (i + 1) * 10) }
                                            },
                                            modifier = Modifier.size(36.dp)
                                        ) {
                                            Icon(Icons.Outlined.ArrowDownward, contentDescription = "Move down", modifier = Modifier.size(16.dp))
                                        }
                                        IconButton(
                                            onClick = {
                                                editingIndex = idx
                                                showFieldEditor = true
                                            },
                                            modifier = Modifier.size(36.dp)
                                        ) {
                                            Icon(Icons.Outlined.Edit, contentDescription = "Edit field", modifier = Modifier.size(16.dp))
                                        }
                                        IconButton(
                                            onClick = {
                                                fields = fields.toMutableList().apply { removeAt(idx) }
                                            },
                                            modifier = Modifier.size(36.dp)
                                        ) {
                                            Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove field", tint = semantic.dangerFg, modifier = Modifier.size(16.dp))
                                        }
                                    }
                                }
                                if (field.dependsOnField.isNotBlank()) {
                                    Text(
                                        text = "Shows when ${field.dependsOnField} = ${field.equalsValue.ifBlank { "non-empty" }}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val normalized = fields.mapIndexed { index, f -> f.copy(order = (index + 1) * 10) }
                    onPublish(normalized, nextVersion)
                },
                modifier = Modifier.testTag("form_builder_publish_button")
            ) {
                Text("Publish v$nextVersion", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )

    if (showFieldEditor) {
        val target = editingIndex?.let { fields.getOrNull(it) }
        DynamicFieldEditorDialog(
            initial = target,
            defaultOrder = (fields.size + 1) * 10,
            onDismiss = { showFieldEditor = false },
            onSave = { updated ->
                val mutable = fields.toMutableList()
                val idx = editingIndex
                if (idx != null && idx in mutable.indices) {
                    mutable[idx] = updated
                } else {
                    mutable.add(updated)
                }
                fields = mutable.sortedBy { it.order }
                showFieldEditor = false
            }
        )
    }
}

@Composable
private fun DynamicFieldEditorDialog(
    initial: DynamicFieldDefinition?,
    defaultOrder: Int,
    onDismiss: () -> Unit,
    onSave: (DynamicFieldDefinition) -> Unit
) {
    var key by remember(initial) { mutableStateOf(initial?.key.orEmpty()) }
    var label by remember(initial) { mutableStateOf(initial?.label.orEmpty()) }
    var fieldType by remember(initial) { mutableStateOf(initial?.fieldType ?: "TEXT") }
    var section by remember(initial) { mutableStateOf(initial?.section ?: "STEP_1") }
    var placeholder by remember(initial) { mutableStateOf(initial?.placeholder.orEmpty()) }
    var helpText by remember(initial) { mutableStateOf(initial?.helpText.orEmpty()) }
    var optionsCsv by remember(initial) { mutableStateOf(initial?.options?.joinToString(", ").orEmpty()) }
    var rolesCsv by remember(initial) { mutableStateOf(initial?.applicableRoles?.joinToString(", ").orEmpty()) }
    var dependsOn by remember(initial) { mutableStateOf(initial?.dependsOnField.orEmpty()) }
    var equalsValue by remember(initial) { mutableStateOf(initial?.equalsValue.orEmpty()) }
    var required by remember(initial) { mutableStateOf(initial?.required ?: false) }
    var androidVisible by remember(initial) { mutableStateOf(initial?.androidVisible ?: true) }
    var webVisible by remember(initial) { mutableStateOf(initial?.webVisible ?: true) }
    var active by remember(initial) { mutableStateOf(initial?.active ?: true) }

    val cleanKey = key.trim().lowercase().replace(Regex("[^a-z0-9_]+"), "_")

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "Add Dynamic Field" else "Edit Dynamic Field") },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FlmsLabeledTextField(
                    label = "Field Label *",
                    value = label,
                    onValueChange = {
                        label = it
                        if (initial == null && key.isBlank()) {
                            key = it.trim().lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_')
                        }
                    },
                    placeholder = "Existing Loan Obligation"
                )
                FlmsLabeledTextField(
                    label = "Field Key * (snake_case)",
                    value = key,
                    onValueChange = { key = it.lowercase().filter { c -> c.isLetterOrDigit() || c == '_' } },
                    placeholder = "existing_loan_obligation",
                    enabled = initial == null
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FlmsDropdownField(
                        label = "Type",
                        selectedValue = fieldType,
                        placeholder = "TEXT",
                        options = DYNAMIC_FIELD_TYPES,
                        onOptionSelected = { fieldType = it },
                        modifier = Modifier.weight(1f)
                    )
                    FlmsDropdownField(
                        label = "Step",
                        selectedValue = section,
                        placeholder = "STEP_1",
                        options = FORM_SECTIONS,
                        onOptionSelected = { section = it },
                        modifier = Modifier.weight(1f)
                    )
                }
                if (fieldType == "DROPDOWN" || fieldType == "RADIO") {
                    FlmsLabeledTextField(
                        label = "Options (comma-separated)",
                        value = optionsCsv,
                        onValueChange = { optionsCsv = it },
                        placeholder = "Owned, Rented, Leased"
                    )
                }
                FlmsLabeledTextField(
                    label = "Placeholder",
                    value = placeholder,
                    onValueChange = { placeholder = it },
                    placeholder = "Enter details"
                )
                FlmsLabeledTextField(
                    label = "Help text",
                    value = helpText,
                    onValueChange = { helpText = it },
                    placeholder = "Guidance shown under field"
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FlmsLabeledTextField(
                        label = "Depends on key",
                        value = dependsOn,
                        onValueChange = { dependsOn = it.trim() },
                        placeholder = "entityType",
                        modifier = Modifier.weight(1f)
                    )
                    FlmsLabeledTextField(
                        label = "Equals value",
                        value = equalsValue,
                        onValueChange = { equalsValue = it },
                        placeholder = "Company",
                        modifier = Modifier.weight(1f)
                    )
                }
                FlmsLabeledTextField(
                    label = "Applicable Roles (CSV, blank = all)",
                    value = rolesCsv,
                    onValueChange = { rolesCsv = it.uppercase() },
                    placeholder = "RM, LO, BM"
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Required", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = required, onCheckedChange = { required = it })
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Show on Android", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = androidVisible, onCheckedChange = { androidVisible = it })
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Show on Staff Web", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = webVisible, onCheckedChange = { webVisible = it })
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Active", style = MaterialTheme.typography.bodyMedium)
                    Switch(checked = active, onCheckedChange = { active = it })
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = cleanKey.isNotBlank() && label.trim().isNotBlank(),
                onClick = {
                    val opts = optionsCsv.split(',').map { it.trim() }.filter { it.isNotBlank() }
                    val roles = rolesCsv.split(',').map { it.trim().uppercase() }.filter { it.isNotBlank() }
                    onSave(
                        DynamicFieldDefinition(
                            key = cleanKey,
                            label = label.trim(),
                            fieldType = fieldType,
                            section = section,
                            order = initial?.order ?: defaultOrder,
                            visible = true,
                            required = required,
                            editable = true,
                            placeholder = placeholder.trim(),
                            helpText = helpText.trim(),
                            defaultValue = initial?.defaultValue.orEmpty(),
                            options = opts,
                            dependsOnField = dependsOn.trim(),
                            equalsValue = equalsValue.trim(),
                            androidVisible = androidVisible,
                            webVisible = webVisible,
                            applicableRoles = roles,
                            active = active
                        )
                    )
                }
            ) { Text("Save Field") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun RolePermissionMatrixDialog(
    selectedRole: String,
    onSelectRole: (String) -> Unit,
    permissionCatalog: Map<String, PermissionCatalogEntry>,
    rolePermissions: Map<String, PermissionActionEntry>,
    onToggleRolePermission: (String, String, Boolean) -> Unit,
    onToggleFeatureKillSwitch: (String, Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    var searchQuery by remember { mutableStateOf("") }
    val roles = remember { listOf("RM", "LO", "BM", "CPA", "COO", "CEO") }
    val allEntries = remember(permissionCatalog, searchQuery) {
        val list = if (permissionCatalog.isNotEmpty()) {
            permissionCatalog.values.sortedBy { "${it.module}:${it.permKey}" }
        } else {
            defaultPermissionEntries()
        }
        val q = searchQuery.trim().lowercase()
        if (q.isBlank()) list
        else list.filter {
            it.permKey.lowercase().contains(q) ||
                it.featureName.lowercase().contains(q) ||
                it.module.lowercase().contains(q)
        }
    }
    val grouped = remember(allEntries) { allEntries.groupBy { it.module.ifBlank { "General" } } }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("Role Permission Matrix", style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "Configure ALLOW / DENY per role and global kill switches",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    roles.forEach { role ->
                        val active = role.equals(selectedRole, ignoreCase = true)
                        Surface(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .clickable { onSelectRole(role) }
                                .testTag("perm_matrix_role_${role.lowercase()}"),
                            shape = RoundedCornerShape(50),
                            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
                        ) {
                            Text(
                                text = role,
                                style = MaterialTheme.typography.labelLarge,
                                color = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                            )
                        }
                    }
                }

                FlmsLabeledTextField(
                    label = "Filter permissions",
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = "Search leads, kyc, reports..."
                )

                grouped.forEach { (module, items) ->
                    Text(
                        text = module.uppercase(),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.Bold
                    )
                    items.forEach { cat ->
                        val roleEntry = rolePermissions[cat.permKey]
                        val isAllowed = roleEntry?.effect?.equals("ALLOW", ignoreCase = true) ?: false
                        val globalEnabled = cat.featureEnabled
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(
                                            text = cat.featureName.ifBlank { cat.permKey },
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                        Surface(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(50))
                                                .clickable { onToggleFeatureKillSwitch(cat.permKey, !globalEnabled) },
                                            shape = RoundedCornerShape(50),
                                            color = if (globalEnabled) semantic.successBg else semantic.dangerBg
                                        ) {
                                            Text(
                                                text = if (globalEnabled) "GLOBAL ON" else "KILLED",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = if (globalEnabled) semantic.successFg else semantic.dangerFg,
                                                fontWeight = FontWeight.Bold,
                                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                            )
                                        }
                                    }
                                    Text(
                                        text = cat.permKey,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                Switch(
                                    checked = isAllowed,
                                    onCheckedChange = { checked ->
                                        onToggleRolePermission(selectedRole, cat.permKey, checked)
                                    }
                                )
                            }
                        }
                    }
                    HorizontalDivider(color = semantic.cardBorder)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Done") }
        }
    )
}

private fun defaultPermissionEntries(): List<PermissionCatalogEntry> = listOf(
    PermissionCatalogEntry("leads.view", "leads.view", "Leads", "View Leads"),
    PermissionCatalogEntry("leads.create", "leads.create", "Leads", "Create Leads"),
    PermissionCatalogEntry("leads.edit", "leads.edit", "Leads", "Edit Lead Details"),
    PermissionCatalogEntry("leads.reassign", "leads.reassign", "Leads", "Reassign Leads"),
    PermissionCatalogEntry("kyc.upload", "kyc.upload", "KYC", "Upload KYC Documents"),
    PermissionCatalogEntry("kyc.review", "kyc.review", "KYC", "Review / Verify KYC"),
    PermissionCatalogEntry("kyc.pan_unmask", "kyc.pan_unmask", "KYC", "Unmask PAN Number"),
    PermissionCatalogEntry("tasks.create", "tasks.create", "Tasks", "Create Tasks"),
    PermissionCatalogEntry("tasks.assign", "tasks.assign", "Tasks", "Assign Team Tasks"),
    PermissionCatalogEntry("calculators.use", "calculators.use", "Reports", "Use EMI & FOIR Calculators"),
    PermissionCatalogEntry("reports.export", "reports.export", "Reports", "Export MIS Reports"),
    PermissionCatalogEntry("branches.manage", "branches.manage", "Admin", "Manage Branches"),
    PermissionCatalogEntry("products.manage", "products.manage", "Admin", "Manage Loan Catalog"),
    PermissionCatalogEntry("employees.manage", "employees.manage", "Admin", "Manage Employees"),
    PermissionCatalogEntry("permissions.manage", "permissions.manage", "Admin", "Manage Permissions")
)
