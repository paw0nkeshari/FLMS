package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.model.AreaConfig
import com.example.data.model.BranchConfig
import com.example.data.model.DsaPartner
import com.example.data.model.FormSchemaDoc
import com.example.data.model.GeoCountry
import com.example.data.model.GeoDistrict
import com.example.data.model.GeoState
import com.example.data.model.LoanCatalogItem
import com.example.data.model.MasterOption
import com.example.data.model.UiFieldRule
import com.example.data.repository.LeadSaveOutcome
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.theme.LocalFlmsColors
import com.example.ui.viewmodel.AddLeadViewModel

@Composable
fun AddLeadFlowScreen(
    addLeadViewModel: AddLeadViewModel,
    branches: List<BranchConfig>,
    areas: List<AreaConfig>,
    loanCatalog: List<LoanCatalogItem>,
    dsaPartners: List<DsaPartner> = emptyList(),
    geoCountries: List<GeoCountry> = emptyList(),
    geoStates: List<GeoState> = emptyList(),
    geoDistricts: List<GeoDistrict> = emptyList(),
    masterOptions: List<MasterOption> = emptyList(),
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    formSchema: FormSchemaDoc? = null,
    userRole: String = "",
    userBranchId: String = "",
    ownerName: String,
    onBranchSelected: (BranchConfig) -> Unit,
    onLeadSaved: (LeadSaveOutcome) -> Unit,
    onSavedPending: () -> Unit,
    onExitFlow: () -> Unit
) {
    val dynamicFields = formSchema?.fields.orEmpty()
    val state by addLeadViewModel.formState.collectAsStateWithLifecycle()
    val semantic = LocalFlmsColors.current
    var showPendingSaveDialog by remember { mutableStateOf(false) }

    fun handleBackAction() {
        if (state.currentStep > 1) {
            addLeadViewModel.setStep(state.currentStep - 1)
        } else if (state.hasAnyInput) {
            showPendingSaveDialog = true
        } else {
            onExitFlow()
        }
    }

    BackHandler {
        handleBackAction()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FlmsBackButton(onClick = { handleBackAction() })
                    Spacer(modifier = Modifier.width(12.dp))
                    Column {
                        Text(
                            text = if (state.pendingFormId != null) "Complete pending form" else "Add lead",
                            style = MaterialTheme.typography.headlineSmall,
                            color = semantic.onHeader
                        )
                        Text(
                            text = "Step ${state.currentStep} of 4",
                            style = MaterialTheme.typography.bodyMedium,
                            color = semantic.onHeaderMuted
                        )
                    }
                }

                if (state.hasAnyInput && !state.isSaving) {
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable {
                                addLeadViewModel.saveAsPendingForm { onSavedPending() }
                            }
                            .testTag("save_pending_button"),
                        color = semantic.headerGlass,
                        shape = RoundedCornerShape(50)
                    ) {
                        Text(
                            text = "Save pending",
                            style = MaterialTheme.typography.labelLarge,
                            color = semantic.onHeader,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(16.dp))

            // 4-step progress pills matching PDF Pages 5-8
            val steps = listOf(1 to "Details", 2 to "Address", 3 to "Loan", 4 to "Upload")
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                steps.forEach { (stepNum, title) ->
                    val isDone = stepNum < state.currentStep
                    val isActive = stepNum == state.currentStep
                    val label = if (isDone) "✓ $title" else "$stepNum $title"
                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(50))
                            .clickable(enabled = stepNum <= state.currentStep) {
                                addLeadViewModel.setStep(stepNum)
                            },
                        shape = RoundedCornerShape(50),
                        color = if (isActive) MaterialTheme.colorScheme.surface else semantic.headerGlass
                    ) {
                        Box(
                            modifier = Modifier.padding(vertical = 7.dp, horizontal = 4.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = label,
                                style = MaterialTheme.typography.labelMedium,
                                color = if (isActive) MaterialTheme.colorScheme.primary else semantic.onHeader,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 16.dp)
        ) {
            when (state.currentStep) {
                1 -> AddLeadStep1Content(
                    state = state,
                    viewModel = addLeadViewModel,
                    dsaPartners = dsaPartners,
                    masterOptions = masterOptions,
                    resolvedUiFields = resolvedUiFields,
                    dynamicFields = dynamicFields,
                    userRole = userRole
                )
                2 -> AddLeadStep2Content(
                    state = state,
                    branches = branches,
                    areas = areas,
                    geoCountries = geoCountries,
                    geoStates = geoStates,
                    geoDistricts = geoDistricts,
                    resolvedUiFields = resolvedUiFields,
                    dynamicFields = dynamicFields,
                    userRole = userRole,
                    onBranchSelected = onBranchSelected,
                    viewModel = addLeadViewModel
                )
                3 -> AddLeadStep3Content(
                    state = state,
                    loanCatalog = loanCatalog,
                    resolvedUiFields = resolvedUiFields,
                    dynamicFields = dynamicFields,
                    userRole = userRole,
                    userBranchId = userBranchId,
                    viewModel = addLeadViewModel
                )
                4 -> AddLeadStep4Content(
                    state = state,
                    resolvedUiFields = resolvedUiFields,
                    dynamicFields = dynamicFields,
                    userRole = userRole,
                    viewModel = addLeadViewModel
                )
            }

            if (state.errorMessage != null) {
                Spacer(modifier = Modifier.height(12.dp))
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = semantic.dangerBg
                ) {
                    Text(
                        text = state.errorMessage.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
            Spacer(modifier = Modifier.height(16.dp))
        }

        // Fixed bottom action bar matching Pages 5-8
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
                if (state.currentStep == 1) {
                    FlmsPrimaryButton(
                        text = "Next",
                        onClick = {
                            addLeadViewModel.validateAndAdvanceFromStep1(
                                fieldRules = resolvedUiFields,
                                dynamicFields = dynamicFields,
                                userRole = userRole
                            )
                        },
                        modifier = Modifier.fillMaxWidth(),
                        testTag = "add_lead_next_button"
                    )
                } else {
                    FlmsOutlinedButton(
                        text = "Back",
                        onClick = { addLeadViewModel.setStep(state.currentStep - 1) },
                        modifier = Modifier.weight(1f),
                        testTag = "add_lead_back_button"
                    )
                    if (state.currentStep < 4) {
                        FlmsPrimaryButton(
                            text = "Next",
                            onClick = {
                                if (state.currentStep == 2) {
                                    addLeadViewModel.validateAndAdvanceFromStep2(
                                        fieldRules = resolvedUiFields,
                                        dynamicFields = dynamicFields,
                                        userRole = userRole
                                    )
                                } else {
                                    val selectedItem = loanCatalog.firstOrNull { item ->
                                        item.active && !item.archived &&
                                            item.product == state.product &&
                                            (state.scheme.isBlank() || item.scheme == state.scheme)
                                    }
                                    addLeadViewModel.validateAndAdvanceFromStep3(
                                        selectedProductItem = selectedItem,
                                        dynamicFields = dynamicFields,
                                        userRole = userRole
                                    )
                                }
                            },
                            modifier = Modifier.weight(1f),
                            testTag = "add_lead_next_button"
                        )
                    } else {
                        if (state.isSaving) {
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(52.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                CircularProgressIndicator()
                            }
                        } else {
                            FlmsPrimaryButton(
                                text = "Save lead",
                                onClick = {
                                    addLeadViewModel.submitLead(
                                        ownerName = ownerName,
                                        dynamicFields = dynamicFields,
                                        userRole = userRole,
                                        onComplete = onLeadSaved
                                    )
                                },
                                modifier = Modifier.weight(1f),
                                testTag = "save_lead_button"
                            )
                        }
                    }
                }
            }
        }
    }

    if (showPendingSaveDialog) {
        AlertDialog(
            onDismissRequest = { showPendingSaveDialog = false },
            title = { Text("Save as pending form?") },
            text = {
                Text(
                    "Your incomplete entries will be saved under Pending Forms so you can finish and convert this into a lead anytime."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showPendingSaveDialog = false
                        addLeadViewModel.saveAsPendingForm { onSavedPending() }
                    },
                    modifier = Modifier.testTag("confirm_save_pending_button")
                ) {
                    Text("Save pending")
                }
            },
            dismissButton = {
                TextButton(onClick = { showPendingSaveDialog = false }) {
                    Text("Keep editing")
                }
            }
        )
    }
}
