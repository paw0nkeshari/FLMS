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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import com.example.data.model.AreaConfig
import com.example.data.model.BranchConfig
import com.example.data.model.DsaPartner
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
    dsaPartners: List<DsaPartner> = emptyList()
) {
    val semantic = LocalFlmsColors.current
    var showDatePicker by remember { mutableStateOf(false) }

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

            FlmsLabeledTextField(
                label = "Entity / person name",
                value = state.customerName,
                onValueChange = viewModel::updateCustomerName,
                placeholder = "Name as per PAN",
                testTag = "add_lead_customer_name",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
            )
            Spacer(modifier = Modifier.height(14.dp))

            FlmsLabeledTextField(
                label = "Mobile no.",
                value = state.mobile,
                onValueChange = viewModel::updateMobile,
                placeholder = "10-digit mobile",
                testTag = "add_lead_mobile",
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Phone,
                    imeAction = ImeAction.Next
                )
            )
            Spacer(modifier = Modifier.height(14.dp))

            val activeDsas = remember(dsaPartners) { dsaPartners.filter { it.active && it.dsaCode.isNotBlank() } }
            if (activeDsas.isNotEmpty()) {
                val options = listOf("Direct / None") + activeDsas.map { "${it.dsaCode} · ${it.name}" }
                val matchedLabel = activeDsas.firstOrNull { it.dsaCode.equals(state.dsaId, ignoreCase = true) }
                    ?.let { "${it.dsaCode} · ${it.name}" }.orEmpty()
                FlmsDropdownField(
                    label = "Select DSA partner (optional)",
                    selectedValue = matchedLabel,
                    placeholder = "Direct or pick active DSA",
                    options = options,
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
                label = "DSA ID (optional)",
                value = state.dsaId,
                onValueChange = viewModel::updateDsaId,
                placeholder = "Enter DSA ID (optional)",
                testTag = "add_lead_dsa_id",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
            )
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
                    label = "Entity type",
                    selectedValue = state.entityType,
                    placeholder = "Select",
                    options = listOf("Proprietorship", "Partnership", "Private Limited", "LLP", "Individual"),
                    onOptionSelected = viewModel::updateEntityType,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_entity_type"
                )

                FlmsLabeledTextField(
                    label = "Incorporation date",
                    value = state.incorporationDate,
                    onValueChange = viewModel::updateIncorporationDate,
                    placeholder = "dd-mm-yyyy",
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_incorp_date",
                    trailingIcon = {
                        IconButton(onClick = { showDatePicker = true }) {
                            Icon(
                                imageVector = Icons.Outlined.CalendarToday,
                                contentDescription = "Pick incorporation date",
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FlmsDropdownField(
                    label = "Premises type",
                    selectedValue = state.premisesType,
                    placeholder = "Select",
                    options = listOf("Owned", "Rented", "Leased", "Co-working"),
                    onOptionSelected = viewModel::updatePremisesType,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_premises_type"
                )

                FlmsDropdownField(
                    label = "Business location",
                    selectedValue = state.businessLocation,
                    placeholder = "Select",
                    options = listOf("Metro", "Urban", "Semi-Urban", "Rural"),
                    onOptionSelected = viewModel::updateBusinessLocation,
                    modifier = Modifier.weight(1f),
                    testTag = "add_lead_business_location"
                )
            }
        }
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
    onBranchSelected: (BranchConfig) -> Unit,
    viewModel: AddLeadViewModel
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current

    fun triggerLocationFetch() {
        viewModel.setFetchingLocation(true)
        scope.launch {
            val result = LocationHelper.fetchCurrentLocation(context)
            result.onSuccess { gps ->
                viewModel.updateLocation(gps.latitude, gps.longitude, gps.accuracyMeters, gps.capturedAt)
            }.onFailure { err ->
                viewModel.setFetchingLocation(false)
                viewModel.setError(err.localizedMessage ?: "Failed to fetch GPS location")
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
            FlmsDropdownField(
                label = "Branch",
                selectedValue = state.branchName,
                placeholder = if (branches.isEmpty()) "Loading..." else "Select",
                options = branches.map { it.name },
                onOptionSelected = { selectedName ->
                    val branch = branches.firstOrNull { it.name == selectedName } ?: return@FlmsDropdownField
                    viewModel.updateBranch(branch.id, branch.name, branch.city, branch.state)
                    onBranchSelected(branch)
                },
                modifier = Modifier.weight(1f),
                testTag = "add_lead_branch"
            )

            FlmsDropdownField(
                label = "Area",
                selectedValue = state.area,
                placeholder = if (state.branchId.isBlank()) "Branch first" else if (areas.isEmpty()) "Loading..." else "Select",
                options = areas.map { it.name },
                onOptionSelected = { areaName ->
                    val areaObj = areas.firstOrNull { it.name == areaName }
                    viewModel.updateArea(areaName, areaObj?.pinCode.orEmpty())
                },
                enabled = state.branchId.isNotBlank() && areas.isNotEmpty(),
                modifier = Modifier.weight(1f),
                testTag = "add_lead_area"
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        FlmsLabeledTextField(
            label = "Address line",
            value = state.addressLine,
            onValueChange = viewModel::updateAddressLine,
            placeholder = "House / shop no., street, landmark",
            testTag = "add_lead_address_line",
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next)
        )

        Spacer(modifier = Modifier.height(14.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            FlmsLabeledTextField(
                label = "PIN code",
                value = state.pinCode,
                onValueChange = viewModel::updatePinCode,
                placeholder = "6 digits",
                modifier = Modifier.weight(1f),
                testTag = "add_lead_pincode",
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Number,
                    imeAction = ImeAction.Next
                )
            )
            FlmsLabeledTextField(
                label = "City",
                value = state.city,
                onValueChange = viewModel::updateCity,
                placeholder = "City",
                modifier = Modifier.weight(1f),
                testTag = "add_lead_city",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done)
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        val districtOptions = stateDistrictMap[state.state] ?: listOf("Mumbai Suburban", "New Delhi", "Bengaluru Urban", "Other")
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            FlmsDropdownField(
                label = "State",
                selectedValue = state.state,
                placeholder = "Select",
                options = stateDistrictMap.keys.toList(),
                onOptionSelected = {
                    viewModel.updateState(it)
                    viewModel.updateDistrict("")
                },
                modifier = Modifier.weight(1f),
                testTag = "add_lead_state"
            )

            FlmsDropdownField(
                label = "District",
                selectedValue = state.district,
                placeholder = "Select",
                options = districtOptions,
                onOptionSelected = viewModel::updateDistrict,
                modifier = Modifier.weight(1f),
                testTag = "add_lead_district"
            )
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
