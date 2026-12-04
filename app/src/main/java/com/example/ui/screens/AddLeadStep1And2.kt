package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.model.AreaConfig
import com.example.data.model.BranchConfig
import com.example.data.model.DsaPartner
import com.example.data.model.DynamicFieldDefinition
import com.example.data.model.DynamicFormEvaluator
import com.example.data.model.GeoCountry
import com.example.data.model.GeoDistrict
import com.example.data.model.GeoState
import com.example.data.model.MasterOption
import com.example.data.model.UiFieldRule
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.theme.LocalFlmsColors
import com.example.ui.viewmodel.AddLeadFormState
import com.example.ui.viewmodel.AddLeadViewModel
import com.example.util.LocationHelper
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddLeadStep1Content(
    state: AddLeadFormState,
    viewModel: AddLeadViewModel,
    dsaPartners: List<DsaPartner> = emptyList(),
    masterOptions: List<MasterOption> = emptyList(),
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    dynamicFields: List<DynamicFieldDefinition> = emptyList(),
    userRole: String = ""
) {
    val semantic = LocalFlmsColors.current
    var showDatePicker by remember { mutableStateOf(false) }

    val nameRule = resolvedUiFields["lead.customerName"] ?: UiFieldRule(visible = true, required = true, editable = true)
    val mobileRule = resolvedUiFields["lead.mobile"] ?: UiFieldRule(visible = true, required = true, editable = true)
    val dsaRule = resolvedUiFields["lead.dsaId"] ?: UiFieldRule(visible = true, required = false, editable = true)
    val incorpRule = resolvedUiFields["lead.incorporationDate"] ?: UiFieldRule(visible = true, required = false, editable = true)

    val entityOptions = remember(masterOptions) {
        masterOptions
            .filter { it.active && !it.archived && it.optionType.equals("ENTITY_TYPE", ignoreCase = true) && it.label.isNotBlank() }
            .sortedBy { it.sortOrder }
            .map { it.label }
            .distinct()
            .ifEmpty { listOf("Proprietorship", "Partnership", "Private Limited", "LLP", "Individual") }
    }
    val premisesOptions = remember(masterOptions) {
        masterOptions
            .filter { it.active && !it.archived && it.optionType.equals("PREMISES_TYPE", ignoreCase = true) && it.label.isNotBlank() }
            .sortedBy { it.sortOrder }
            .map { it.label }
            .distinct()
            .ifEmpty { listOf("Owned", "Rented", "Leased", "Co-working") }
    }
    val businessLocationOptions = remember(masterOptions) {
        masterOptions
            .filter {
                it.active && !it.archived &&
                    (it.optionType.equals("BUSINESS_LOCATION", ignoreCase = true) ||
                        it.optionType.equals("BUSINESS_TYPE", ignoreCase = true)) &&
                    it.label.isNotBlank()
            }
            .sortedBy { it.sortOrder }
            .map { it.label }
            .distinct()
            .ifEmpty { listOf("Metro", "Urban", "Semi-Urban", "Rural") }
    }

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        FlmsCard(cornerRadius = 22.dp) {
            SectionHeader(
                icon = Icons.Outlined.PersonOutline,
                iconBg = semantic.infoBg,
                iconFg = semantic.infoFg,
                title = "Basic details",
                subtitle = "Who is the customer"
            )
            Spacer(modifier = Modifier.height(16.dp))

            if (nameRule.visible) {
                FlmsLabeledTextField(
                    label = if (nameRule.required) "Entity / person name *" else "Entity / person name",
                    value = state.customerName,
                    onValueChange = viewModel::updateCustomerName,
                    placeholder = "Name as per PAN",
                    enabled = nameRule.editable,
                    testTag = "add_lead_customer_name",
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
                )
                Spacer(modifier = Modifier.height(14.dp))
            }

            if (mobileRule.visible) {
                FlmsLabeledTextField(
                    label = if (mobileRule.required) "Mobile no. *" else "Mobile no.",
                    value = state.mobile,
                    onValueChange = viewModel::updateMobile,
                    placeholder = "10-digit mobile",
                    enabled = mobileRule.editable,
                    testTag = "add_lead_mobile",
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Phone,
                        imeAction = ImeAction.Next
                    )
                )
                Spacer(modifier = Modifier.height(14.dp))
            }

            if (dsaRule.visible) {
                val activeDsas = remember(dsaPartners) {
                    dsaPartners.filter { it.active && !it.archived && it.dsaCode.isNotBlank() }
                }
                if (activeDsas.isNotEmpty()) {
                    val options = (if (dsaRule.required) emptyList() else listOf("Direct / None")) +
                        activeDsas.map { "${it.dsaCode} · ${it.name}" }
                    val matchedLabel = activeDsas.firstOrNull { it.dsaCode.equals(state.dsaId, ignoreCase = true) }
                        ?.let { "${it.dsaCode} · ${it.name}" }.orEmpty()
                    FlmsDropdownField(
                        label = if (dsaRule.required) "Select DSA partner *" else "Select DSA partner (optional)",
                        selectedValue = matchedLabel,
                        placeholder = "Direct or pick active DSA",
                        options = options,
                        enabled = dsaRule.editable,
                        onOptionSelected = { selected ->
                            if (selected == "Direct / None") {
                                viewModel.updateDsaId("")
                            } else {
                                val code = selected.substringBefore(" · ").trim()
                                viewModel.updateDsaId(code)
                            }
                        },
                        testTag = "add_lead_dsa_picker"
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                }

                FlmsLabeledTextField(
                    label = if (dsaRule.required) "DSA ID *" else "DSA ID (optional)",
                    value = state.dsaId,
                    onValueChange = viewModel::updateDsaId,
                    placeholder = if (dsaRule.required) "Enter DSA ID" else "Enter DSA ID (optional)",
                    enabled = dsaRule.editable,
                    testTag = "add_lead_dsa_id",
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
                )
            }
        }

        FlmsCard(cornerRadius = 22.dp) {
            SectionHeader(
                icon = Icons.Outlined.Storefront,
                iconBg = semantic.warningBg,
                iconFg = semantic.warningFg,
                title = "Business details",
                subtitle = "About the business"
            )
            Spacer(modifier = Modifier.height(16.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = "Entity type *",
                    selectedValue = state.entityType,
                    placeholder = "Select",
                    options = entityOptions,
                    onOptionSelected = viewModel::updateEntityType,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_entity_type"
                )

                if (incorpRule.visible) {
                    FlmsLabeledTextField(
                        label = if (incorpRule.required) "Incorporation date *" else "Incorporation date",
                        value = state.incorporationDate,
                        onValueChange = viewModel::updateIncorporationDate,
                        placeholder = "dd-mm-yyyy",
                        enabled = incorpRule.editable,
                        modifier = Modifier.weight(1f),
                        testTag = "add_lead_incorp_date",
                        trailingIcon = {
                            IconButton(
                                onClick = { if (incorpRule.editable) showDatePicker = true },
                                enabled = incorpRule.editable
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.CalendarToday,
                                    contentDescription = "Pick incorporation date",
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = "Premises type *",
                    selectedValue = state.premisesType,
                    placeholder = "Select",
                    options = premisesOptions,
                    onOptionSelected = viewModel::updatePremisesType,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_premises_type"
                )

                FlmsDropdownField(
                    label = "Business location *",
                    selectedValue = state.businessLocation,
                    placeholder = "Select",
                    options = businessLocationOptions,
                    onOptionSelected = viewModel::updateBusinessLocation,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_business_location"
                )
            }
        }

        DynamicFieldsSection(
            section = "STEP_1",
            state = state,
            dynamicFields = dynamicFields,
            userRole = userRole,
            onValueChange = viewModel::updateCustomField
        )
    }

    if (showDatePicker) {
        val datePickerState = rememberDatePickerState()
        DatePickerDialog(
            onDismissRequest = { showDatePicker = false },
            confirmButton = {
                TextButton(onClick = {
                    val millis = datePickerState.selectedDateMillis
                    if (millis != null) {
                        val formatted = SimpleDateFormat("dd-MM-yyyy", Locale.getDefault()).format(Date(millis))
                        viewModel.updateIncorporationDate(formatted)
                    }
                    showDatePicker = false
                }) {
                    Text("OK")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDatePicker = false }) {
                    Text("Cancel")
                }
            }
        ) {
            DatePicker(state = datePickerState)
        }
    }
}

@Composable
fun AddLeadStep2Content(
    state: AddLeadFormState,
    branches: List<BranchConfig>,
    areas: List<AreaConfig>,
    geoCountries: List<GeoCountry> = emptyList(),
    geoStates: List<GeoState> = emptyList(),
    geoDistricts: List<GeoDistrict> = emptyList(),
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    dynamicFields: List<DynamicFieldDefinition> = emptyList(),
    userRole: String = "",
    onBranchSelected: (BranchConfig) -> Unit,
    viewModel: AddLeadViewModel
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current
    val geoRule = resolvedUiFields["lead.geography"] ?: UiFieldRule(visible = true, required = true, editable = true)

    fun triggerLocationFetch() {
        viewModel.setFetchingLocation(true)
        scope.launch {
            val result = LocationHelper.fetchCurrentLocation(context)
            result.onSuccess { gps ->
                viewModel.updateLocation(gps.latitude, gps.longitude, gps.accuracyMeters, gps.capturedAt)
            }.onFailure { err ->
                viewModel.setFetchingLocation(false)
                viewModel.setError(FlmsErrorMapper.toUserMessage(err, "Failed to fetch GPS location"))
            }
        }
    }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val granted = permissions[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            permissions[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            triggerLocationFetch()
        } else {
            viewModel.setError("Location permission denied. Enable location access to capture GPS coordinates.")
        }
    }

    val stateDistrictMap = remember {
        mapOf(
            "Maharashtra" to listOf("Mumbai Suburban", "Mumbai City", "Pune", "Thane", "Nagpur"),
            "Delhi" to listOf("New Delhi", "South Delhi", "Central Delhi", "East Delhi"),
            "Karnataka" to listOf("Bengaluru Urban", "Mysuru", "Mangaluru", "Hubballi"),
            "Haryana" to listOf("Gurugram", "Faridabad", "Panipat"),
            "Uttar Pradesh" to listOf("Gautam Buddha Nagar", "Lucknow", "Ghaziabad"),
            "Gujarat" to listOf("Ahmedabad", "Surat", "Vadodara"),
            "Tamil Nadu" to listOf("Chennai", "Coimbatore", "Madurai")
        )
    }

    val activeCountries = remember(geoCountries) {
        geoCountries.filter { it.active && !it.archived && it.name.isNotBlank() }
    }
    var selectedCountryName by remember(activeCountries) {
        mutableStateOf(activeCountries.firstOrNull()?.name ?: "India")
    }
    val selectedCountryId = remember(activeCountries, selectedCountryName) {
        activeCountries.firstOrNull { it.name == selectedCountryName }?.id
    }

    val activeGeoStates = remember(geoStates, selectedCountryId) {
        geoStates.filter { st ->
            st.active && !st.archived && st.name.isNotBlank() &&
                (selectedCountryId == null || st.countryId.isBlank() || st.countryId == selectedCountryId)
        }
    }

    val stateOptions = remember(activeGeoStates, stateDistrictMap) {
        if (activeGeoStates.isNotEmpty()) {
            (activeGeoStates.map { it.name } + stateDistrictMap.keys).distinct().sorted()
        } else {
            stateDistrictMap.keys.toList()
        }
    }

    val selectedGeoState = remember(activeGeoStates, state.state) {
        activeGeoStates.firstOrNull { it.name.equals(state.state, ignoreCase = true) }
    }

    val districtOptions = remember(geoDistricts, state.state, selectedGeoState, stateDistrictMap) {
        val dynamicDistricts = geoDistricts
            .filter { dist ->
                dist.active && !dist.archived && dist.name.isNotBlank() &&
                    (dist.stateName.equals(state.state, ignoreCase = true) ||
                        (selectedGeoState != null && dist.stateId == selectedGeoState.id))
            }
            .map { it.name }
            .distinct()
            .sorted()
        when {
            dynamicDistricts.isNotEmpty() -> dynamicDistricts
            stateDistrictMap[state.state] != null -> stateDistrictMap[state.state].orEmpty()
            else -> listOf("Mumbai Suburban", "New Delhi", "Bengaluru Urban", "Other")
        }
    }

    FlmsCard(cornerRadius = 22.dp) {
        SectionHeader(
            icon = Icons.Outlined.Home,
            iconBg = semantic.skyBg,
            iconFg = semantic.skyFg,
            title = "Address details",
            subtitle = "Business address"
        )
        Spacer(modifier = Modifier.height(16.dp))

        // Dynamic Branch and Area loaded from Firebase
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            val activeBranches = remember(branches) { branches.filter { it.active && !it.archived } }
            val activeAreas = remember(areas) { areas.filter { it.active && !it.archived } }

            FlmsDropdownField(
                label = "Branch *",
                selectedValue = state.branchName,
                placeholder = if (activeBranches.isEmpty()) "Loading..." else "Select",
                options = activeBranches.map { it.name },
                onOptionSelected = { selectedName ->
                    val branch = activeBranches.firstOrNull { it.name == selectedName } ?: return@FlmsDropdownField
                    viewModel.updateBranch(branch.id, branch.name, branch.city, branch.state)
                    onBranchSelected(branch)
                },
                modifier = Modifier.weight(1f),
                testTag = "add_lead_branch"
            )

            FlmsDropdownField(
                label = "Area *",
                selectedValue = state.area,
                placeholder = if (state.branchId.isBlank()) "Branch first" else if (activeAreas.isEmpty()) "Loading..." else "Select",
                options = activeAreas.map { it.name },
                onOptionSelected = { areaName ->
                    val areaObj = activeAreas.firstOrNull { it.name == areaName }
                    viewModel.updateArea(areaName, areaObj?.pinCode.orEmpty())
                },
                enabled = state.branchId.isNotBlank() && activeAreas.isNotEmpty(),
                modifier = Modifier.weight(1f),
                testTag = "add_lead_area"
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        FlmsLabeledTextField(
            label = "Address line *",
            value = state.addressLine,
            onValueChange = viewModel::updateAddressLine,
            placeholder = "House / shop no., street, landmark",
            testTag = "add_lead_address_line",
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
        )

        if (geoRule.visible) {
            if (activeCountries.size > 1) {
                Spacer(modifier = Modifier.height(14.dp))
                FlmsDropdownField(
                    label = if (geoRule.required) "Country *" else "Country",
                    selectedValue = selectedCountryName,
                    placeholder = "Select country",
                    options = activeCountries.map { it.name },
                    onOptionSelected = { countryName ->
                        selectedCountryName = countryName
                        viewModel.updateState("")
                        viewModel.updateDistrict("")
                    },
                    enabled = geoRule.editable,
                    testTag = "add_lead_country"
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsLabeledTextField(
                    label = if (geoRule.required) "PIN code *" else "PIN code",
                    value = state.pinCode,
                    onValueChange = viewModel::updatePinCode,
                    placeholder = "6 digits",
                    enabled = geoRule.editable,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_pincode",
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Number,
                        imeAction = ImeAction.Next
                    )
                )
                FlmsLabeledTextField(
                    label = if (geoRule.required) "City *" else "City",
                    value = state.city,
                    onValueChange = viewModel::updateCity,
                    placeholder = "City",
                    enabled = geoRule.editable,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_city",
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done)
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = if (geoRule.required) "State *" else "State",
                    selectedValue = state.state,
                    placeholder = "Select",
                    options = stateOptions,
                    enabled = geoRule.editable,
                    onOptionSelected = {
                        viewModel.updateState(it)
                        viewModel.updateDistrict("")
                    },
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_state"
                )

                FlmsDropdownField(
                    label = if (geoRule.required) "District *" else "District",
                    selectedValue = state.district,
                    placeholder = "Select",
                    options = districtOptions,
                    enabled = geoRule.editable,
                    onOptionSelected = viewModel::updateDistrict,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_district"
                )
            }
        }

        Spacer(modifier = Modifier.height(18.dp))

        // Green-tinted Location panel matching Page 6 of PDF
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = semantic.locationPanelBg,
            border = BorderStroke(1.dp, semantic.locationPanelBorder)
        ) {
            Column(modifier = Modifier.padding(14.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(semantic.successBg),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.LocationOn,
                                contentDescription = null,
                                tint = semantic.successFg,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Location",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    Button(
                        onClick = {
                            val hasFine = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.ACCESS_FINE_LOCATION
                            ) == PackageManager.PERMISSION_GRANTED
                            val hasCoarse = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            ) == PackageManager.PERMISSION_GRANTED
                            if (hasFine || hasCoarse) {
                                triggerLocationFetch()
                            } else {
                                locationPermissionLauncher.launch(
                                    arrayOf(
                                        Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    )
                                )
                            }
                        },
                        enabled = !state.isFetchingLocation,
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.primary
                        ),
                        modifier = Modifier
                            .height(44.dp)
                            .testTag("fetch_location_button")
                    ) {
                        if (state.isFetchingLocation) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                        }
                        Text(
                            text = "Fetch location",
                            style = MaterialTheme.typography.labelLarge
                        )
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    CoordinateReadoutBox(
                        label = "Latitude",
                        value = state.latitude?.let { "%.6f".format(it) } ?: "Not fetched",
                        modifier = Modifier.weight(1f)
                    )
                    CoordinateReadoutBox(
                        label = "Longitude",
                        value = state.longitude?.let { "%.6f".format(it) } ?: "Not fetched",
                        modifier = Modifier.weight(1f)
                    )
                }

                if (state.gpsAccuracyMeters != null && state.gpsCapturedAt != null) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Accuracy: ±${"%.1f".format(state.gpsAccuracyMeters)} m · Captured ${state.gpsCapturedAt}",
                        style = MaterialTheme.typography.labelMedium,
                        color = semantic.successFg,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.testTag("gps_accuracy_label")
                    )
                } else {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Accuracy and capture time are saved with the lead.",
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.successFg
                    )
                }
            }
        }
    }

    DynamicFieldsSection(
        section = "STEP_2",
        state = state,
        dynamicFields = dynamicFields,
        userRole = userRole,
        onValueChange = viewModel::updateCustomField
    )
}

@Composable
private fun CoordinateReadoutBox(
    label: String,
    value: String,
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(4.dp))
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Text(
                text = value,
                style = MaterialTheme.typography.bodyMedium,
                color = if (value == "Not fetched") MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp)
            )
        }
    }
}

@Composable
fun SectionHeader(
    icon: ImageVector,
    iconBg: Color,
    iconFg: Color,
    title: String,
    subtitle: String
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(iconBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconFg,
                modifier = Modifier.size(20.dp)
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        Column {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DynamicFieldsSection(
    section: String,
    state: AddLeadFormState,
    dynamicFields: List<DynamicFieldDefinition>,
    userRole: String,
    onValueChange: (String, String) -> Unit
) {
    val semantic = LocalFlmsColors.current
    val combinedValues = remember(
        state.customFields,
        state.customerName,
        state.mobile,
        state.entityType,
        state.productType,
        state.product,
        state.scheme,
        state.branchId,
        state.area,
        state.state,
        state.district
    ) {
        buildMap {
            putAll(state.customFields)
            put("customerName", state.customerName)
            put("mobile", state.mobile)
            put("entityType", state.entityType)
            put("productType", state.productType)
            put("product", state.product)
            put("scheme", state.scheme)
            put("branchId", state.branchId)
            put("area", state.area)
            put("state", state.state)
            put("district", state.district)
        }
    }

    val visibleFields = remember(dynamicFields, section, userRole, combinedValues) {
        dynamicFields
            .filter { it.section.equals(section, ignoreCase = true) }
            .sortedBy { it.order }
            .filter { DynamicFormEvaluator.isFieldVisible(it, userRole, combinedValues, "ANDROID") }
    }
    if (visibleFields.isEmpty()) return

    var datePickerForKey by remember { mutableStateOf<String?>(null) }

    Spacer(modifier = Modifier.height(14.dp))
    FlmsCard(cornerRadius = 22.dp) {
        SectionHeader(
            icon = Icons.Outlined.Tune,
            iconBg = semantic.infoBg,
            iconFg = semantic.infoFg,
            title = "Additional details",
            subtitle = "Configured by Admin Form Builder"
        )
        Spacer(modifier = Modifier.height(14.dp))

        visibleFields.forEachIndexed { idx, def ->
            val currentVal = state.customFields[def.key] ?: def.defaultValue
            val label = if (def.required) "${def.label} *" else def.label
            val fieldType = def.fieldType.uppercase(Locale.US)

            when (fieldType) {
                "CHECKBOX" -> {
                    val checked = currentVal.equals("true", ignoreCase = true) || currentVal.equals("yes", ignoreCase = true)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .clickable(enabled = def.editable) {
                                onValueChange(def.key, if (checked) "false" else "true")
                            }
                            .padding(vertical = 4.dp)
                            .testTag("dynamic_field_${def.key}"),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = checked,
                            enabled = def.editable,
                            onCheckedChange = { onValueChange(def.key, if (it) "true" else "false") }
                        )
                        Text(
                            text = label,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                }
                "DROPDOWN", "RADIO" -> {
                    FlmsDropdownField(
                        label = label,
                        selectedValue = currentVal,
                        placeholder = def.placeholder.ifBlank { "Select" },
                        options = def.options,
                        enabled = def.editable && def.options.isNotEmpty(),
                        onOptionSelected = { onValueChange(def.key, it) },
                        testTag = "dynamic_field_${def.key}"
                    )
                }
                "DATE" -> {
                    FlmsLabeledTextField(
                        label = label,
                        value = currentVal,
                        onValueChange = { onValueChange(def.key, it) },
                        placeholder = def.placeholder.ifBlank { "dd-mm-yyyy" },
                        enabled = def.editable,
                        testTag = "dynamic_field_${def.key}",
                        trailingIcon = {
                            IconButton(
                                onClick = { if (def.editable) datePickerForKey = def.key },
                                enabled = def.editable
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.CalendarToday,
                                    contentDescription = "Pick date",
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                    )
                }
                else -> {
                    val kbType = when (fieldType) {
                        "NUMBER" -> KeyboardType.Number
                        "MOBILE" -> KeyboardType.Phone
                        "EMAIL" -> KeyboardType.Email
                        else -> KeyboardType.Text
                    }
                    FlmsLabeledTextField(
                        label = label,
                        value = currentVal,
                        onValueChange = { next ->
                            val clean = when (fieldType) {
                                "MOBILE" -> next.filter { ch -> ch.isDigit() }.take(10)
                                "NUMBER" -> next.filter { ch -> ch.isDigit() || ch == '.' || ch == '-' }
                                else -> next
                            }
                            onValueChange(def.key, clean)
                        },
                        placeholder = def.placeholder,
                        enabled = def.editable && fieldType != "READONLY",
                        singleLine = fieldType != "TEXTAREA",
                        keyboardOptions = KeyboardOptions(keyboardType = kbType),
                        testTag = "dynamic_field_${def.key}"
                    )
                }
            }

            if (def.helpText.isNotBlank()) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = def.helpText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (idx < visibleFields.lastIndex) {
                Spacer(modifier = Modifier.height(12.dp))
            }
        }
    }

    datePickerForKey?.let { activeKey ->
        val pickerState = rememberDatePickerState()
        DatePickerDialog(
            onDismissRequest = { datePickerForKey = null },
            confirmButton = {
                TextButton(onClick = {
                    val millis = pickerState.selectedDateMillis
                    if (millis != null) {
                        val formatted = SimpleDateFormat("dd-MM-yyyy", Locale.getDefault()).format(Date(millis))
                        onValueChange(activeKey, formatted)
                    }
                    datePickerForKey = null
                }) { Text("OK") }
            },
            dismissButton = {
                TextButton(onClick = { datePickerForKey = null }) { Text("Cancel") }
            }
        ) {
            DatePicker(state = pickerState)
        }
    }
}
