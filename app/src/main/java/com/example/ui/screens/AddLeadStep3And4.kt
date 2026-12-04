package com.example.ui.screens

import android.Manifest
import com.example.data.firebase.FlmsErrorMapper
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CreditCard
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import coil.compose.rememberAsyncImagePainter
import com.example.data.model.DocType
import com.example.data.model.DynamicFieldDefinition
import com.example.data.model.FlmsFormatters
import com.example.data.model.LoanCatalogItem
import com.example.data.model.UiFieldRule
import com.example.data.repository.PendingDocumentDraft
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.theme.LocalFlmsColors
import com.example.ui.viewmodel.AddLeadFormState
import com.example.ui.viewmodel.AddLeadViewModel
import com.example.util.MediaFileHelper
import java.io.File

@Composable
fun AddLeadStep3Content(
    state: AddLeadFormState,
    loanCatalog: List<LoanCatalogItem>,
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    dynamicFields: List<DynamicFieldDefinition> = emptyList(),
    userRole: String = "",
    userBranchId: String = "",
    viewModel: AddLeadViewModel
) {
    val semantic = LocalFlmsColors.current
    val loanAmountRule = resolvedUiFields["lead.loanAmount"] ?: UiFieldRule(visible = true, required = true, editable = true)
    val activeCatalog = remember(loanCatalog, userRole, userBranchId) {
        loanCatalog
            .filter { it.active && !it.archived && it.isApplicableTo(userRole, userBranchId) }
            .sortedBy { it.displayOrder }
    }

    val productTypes = remember(activeCatalog) {
        activeCatalog.map { it.productType }.filter { it.isNotBlank() }.distinct().sorted()
    }
    val productCategories = remember(activeCatalog, state.productType) {
        activeCatalog
            .filter { state.productType.isBlank() || it.productType == state.productType }
            .map { it.productCategory }
            .filter { it.isNotBlank() }
            .distinct()
            .sorted()
    }
    val products = remember(activeCatalog, state.productType, state.productCategory) {
        activeCatalog
            .filter {
                (state.productType.isBlank() || it.productType == state.productType) &&
                    (state.productCategory.isBlank() || it.productCategory == state.productCategory)
            }
            .map { it.product to it.productCode }
            .filter { it.first.isNotBlank() }
            .distinctBy { it.first }
    }
    val schemes = remember(activeCatalog, state.product) {
        activeCatalog
            .filter { state.product.isBlank() || it.product == state.product }
            .map { it.scheme }
            .filter { it.isNotBlank() }
            .distinct()
            .sorted()
    }
    val matchedCatalogItem = remember(activeCatalog, state.product, state.scheme) {
        activeCatalog.firstOrNull {
            it.product == state.product &&
                (state.scheme.isBlank() || it.scheme == state.scheme)
        }
    }
    val purposes = remember(activeCatalog, state.product) {
        activeCatalog
            .filter { state.product.isBlank() || it.product == state.product }
            .map { it.purpose }
            .filter { it.isNotBlank() }
            .distinct()
            .sorted()
    }
    val subPurposes = remember(activeCatalog, state.product, state.purpose) {
        activeCatalog
            .filter {
                (state.product.isBlank() || it.product == state.product) &&
                    (state.purpose.isBlank() || it.purpose == state.purpose)
            }
            .map { it.subPurpose }
            .filter { it.isNotBlank() }
            .distinct()
            .sorted()
    }

    FlmsCard(cornerRadius = 22.dp) {
        SectionHeader(
            icon = Icons.Outlined.AccountBalanceWallet,
            iconBg = semantic.successBg,
            iconFg = semantic.successFg,
            title = "Loan details",
            subtitle = "What the customer needs"
        )
        Spacer(modifier = Modifier.height(16.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            FlmsDropdownField(
                label = "Product type",
                selectedValue = state.productType,
                placeholder = if (productTypes.isEmpty()) "Loading..." else "Select",
                options = productTypes,
                onOptionSelected = viewModel::updateProductType,
                modifier = Modifier.weight(1f),
                testTag = "add_lead_product_type"
            )
            FlmsDropdownField(
                label = "Product category",
                selectedValue = state.productCategory,
                placeholder = "Select",
                options = productCategories,
                onOptionSelected = viewModel::updateProductCategory,
                modifier = Modifier.weight(1f),
                testTag = "add_lead_product_category"
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        FlmsDropdownField(
            label = "Product",
            selectedValue = state.product,
            placeholder = "Select product",
            options = products.map { it.first },
            onOptionSelected = { selectedName ->
                val code = products.firstOrNull { it.first == selectedName }?.second ?: "BL"
                viewModel.updateProduct(selectedName, code)
            },
            testTag = "add_lead_product"
        )

        if (schemes.isNotEmpty()) {
            Spacer(modifier = Modifier.height(14.dp))
            FlmsDropdownField(
                label = "Scheme",
                selectedValue = state.scheme,
                placeholder = "Select scheme",
                options = schemes,
                onOptionSelected = viewModel::updateScheme,
                testTag = "add_lead_scheme"
            )
        }

        Spacer(modifier = Modifier.height(14.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            FlmsDropdownField(
                label = "Purpose",
                selectedValue = state.purpose,
                placeholder = "Select",
                options = purposes,
                onOptionSelected = viewModel::updatePurpose,
                modifier = Modifier.weight(1f),
                testTag = "add_lead_purpose"
            )
            FlmsDropdownField(
                label = "Sub purpose",
                selectedValue = state.subPurpose,
                placeholder = "Select",
                options = subPurposes,
                onOptionSelected = viewModel::updateSubPurpose,
                modifier = Modifier.weight(1f),
                testTag = "add_lead_sub_purpose"
            )
        }

        if (loanAmountRule.visible) {
            Spacer(modifier = Modifier.height(14.dp))

            FlmsLabeledTextField(
                label = if (loanAmountRule.required) "Loan amount (₹) *" else "Loan amount (₹)",
                value = state.loanAmountInput,
                onValueChange = viewModel::updateLoanAmount,
                placeholder = "10,00,000",
                enabled = loanAmountRule.editable,
                testTag = "add_lead_loan_amount",
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Number,
                    imeAction = ImeAction.Done
                )
            )
            if (matchedCatalogItem != null) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Range: ₹${FlmsFormatters.formatIndianNumber(matchedCatalogItem.safeMinAmount)} – ₹${FlmsFormatters.formatIndianNumber(matchedCatalogItem.safeMaxAmount)} · ${matchedCatalogItem.minInterestRate}%–${matchedCatalogItem.maxInterestRate}% p.a. · ${matchedCatalogItem.minTenureMonths}–${matchedCatalogItem.maxTenureMonths}m",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    DynamicFieldsSection(
        section = "STEP_3",
        state = state,
        dynamicFields = dynamicFields,
        userRole = userRole,
        onValueChange = viewModel::updateCustomField
    )
}

@Composable
fun AddLeadStep4Content(
    state: AddLeadFormState,
    resolvedUiFields: Map<String, UiFieldRule> = emptyMap(),
    dynamicFields: List<DynamicFieldDefinition> = emptyList(),
    userRole: String = "",
    viewModel: AddLeadViewModel
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    val panRule = resolvedUiFields["lead.panNumber"] ?: UiFieldRule(visible = true, required = false, editable = true)

    var activeCameraDocType by remember { mutableStateOf<DocType?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }
    var activePickerDocType by remember { mutableStateOf<DocType?>(null) }
    var showUploadChoiceDialogFor by remember { mutableStateOf<DocType?>(null) }

    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        val file = pendingCameraFile
        val docType = activeCameraDocType
        if (success && file != null && docType != null) {
            MediaFileHelper.finalizeCameraPhoto(file, docType)
                .onSuccess { viewModel.attachDocument(it) }
                .onFailure { viewModel.setError(FlmsErrorMapper.toUserMessage(it, "Failed to save live photo")) }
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
            viewModel.setError("Camera permission is required for live photo verification.")
        }
    }

    fun requestCameraFor(docType: DocType) {
        activeCameraDocType = docType
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            launchCameraCapture(docType)
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    fun handlePickedUri(uri: Uri?) {
        val docType = activePickerDocType ?: return
        if (uri == null) return
        MediaFileHelper.copyPickedKycDocument(context, uri, docType)
            .onSuccess { viewModel.attachDocument(it) }
            .onFailure { viewModel.setError(FlmsErrorMapper.toUserMessage(it, "File exceeds 5 MB limit or is unreadable")) }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
        onResult = ::handlePickedUri
    )

    val pdfOrDocPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
        onResult = ::handlePickedUri
    )

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        // Section 1: Live photos (Camera only, no gallery) matching Page 8
        FlmsCard(cornerRadius = 22.dp) {
            SectionHeader(
                icon = Icons.Outlined.PhotoCamera,
                iconBg = semantic.dangerBg,
                iconFg = semantic.dangerFg,
                title = "Live photos",
                subtitle = "Camera only, no gallery"
            )
            Spacer(modifier = Modifier.height(14.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                LivePhotoCaptureTile(
                    title = "Live profile photo",
                    iconBg = semantic.infoBg,
                    iconFg = semantic.infoFg,
                    captured = state.documents[DocType.LIVE_PROFILE_PHOTO],
                    onOpenCamera = { requestCameraFor(DocType.LIVE_PROFILE_PHOTO) },
                    testTag = "camera_live_profile",
                    modifier = Modifier.weight(1f)
                )
                LivePhotoCaptureTile(
                    title = "Live business visit photo",
                    iconBg = semantic.warningBg,
                    iconFg = semantic.warningFg,
                    captured = state.documents[DocType.LIVE_BUSINESS_PHOTO],
                    onOpenCamera = { requestCameraFor(DocType.LIVE_BUSINESS_PHOTO) },
                    testTag = "camera_live_business",
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // Section 2: Basic KYC (Optional) matching Page 8
        FlmsCard(cornerRadius = 22.dp) {
            SectionHeader(
                icon = Icons.Outlined.Badge,
                iconBg = semantic.infoBg,
                iconFg = semantic.infoFg,
                title = "Basic KYC",
                subtitle = "Optional · Photo or PDF, max 5 MB"
            )
            Spacer(modifier = Modifier.height(14.dp))

            if (panRule.visible) {
                FlmsLabeledTextField(
                    label = if (panRule.required) "PAN number * (masked on details)" else "PAN number (optional, masked on details)",
                    value = state.panNumber,
                    onValueChange = viewModel::updatePanNumber,
                    placeholder = "ABCDE1234F",
                    enabled = panRule.editable,
                    testTag = "add_lead_pan_number"
                )
                Spacer(modifier = Modifier.height(12.dp))
            }

            KycUploadRow(
                icon = Icons.Outlined.CreditCard,
                iconBg = semantic.warningBg,
                iconFg = semantic.warningFg,
                title = "PAN card",
                subtitle = state.documents[DocType.PAN_CARD]?.let { "Uploaded: ${it.fileName}" } ?: "Optional",
                uploaded = state.documents.containsKey(DocType.PAN_CARD),
                onUploadClick = { showUploadChoiceDialogFor = DocType.PAN_CARD },
                onRemoveClick = { viewModel.removeDocument(DocType.PAN_CARD) },
                testTag = "upload_pan_button"
            )

            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))

            KycUploadRow(
                icon = Icons.Outlined.Badge,
                iconBg = semantic.skyBg,
                iconFg = semantic.skyFg,
                title = "Aadhaar front (masked)",
                subtitle = state.documents[DocType.AADHAAR_FRONT]?.let { "Uploaded: ${it.fileName}" } ?: "Optional",
                uploaded = state.documents.containsKey(DocType.AADHAAR_FRONT),
                onUploadClick = { showUploadChoiceDialogFor = DocType.AADHAAR_FRONT },
                onRemoveClick = { viewModel.removeDocument(DocType.AADHAAR_FRONT) },
                testTag = "upload_aadhaar_front_button"
            )

            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))

            KycUploadRow(
                icon = Icons.Outlined.Badge,
                iconBg = semantic.skyBg,
                iconFg = semantic.skyFg,
                title = "Aadhaar back (masked)",
                subtitle = state.documents[DocType.AADHAAR_BACK]?.let { "Uploaded: ${it.fileName}" } ?: "Optional",
                uploaded = state.documents.containsKey(DocType.AADHAAR_BACK),
                onUploadClick = { showUploadChoiceDialogFor = DocType.AADHAAR_BACK },
                onRemoveClick = { viewModel.removeDocument(DocType.AADHAAR_BACK) },
                testTag = "upload_aadhaar_back_button"
            )

            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))

            KycUploadRow(
                icon = Icons.Outlined.Description,
                iconBg = semantic.successBg,
                iconFg = semantic.successFg,
                title = "Address proof",
                subtitle = state.documents[DocType.ADDRESS_PROOF]?.let { "Uploaded: ${it.fileName}" }
                    ?: "Optional · Utility bill or rent agreement",
                uploaded = state.documents.containsKey(DocType.ADDRESS_PROOF),
                onUploadClick = { showUploadChoiceDialogFor = DocType.ADDRESS_PROOF },
                onRemoveClick = { viewModel.removeDocument(DocType.ADDRESS_PROOF) },
                testTag = "upload_address_proof_button"
            )

            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .clickable { viewModel.setKycConsent(!state.kycConsentGiven) }
                    .padding(vertical = 4.dp)
                    .testTag("kyc_consent_checkbox"),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Checkbox(
                    checked = state.kycConsentGiven,
                    onCheckedChange = viewModel::setKycConsent
                )
                Text(
                    text = "Collected with customer consent (required only if KYC docs are attached).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        DynamicFieldsSection(
            section = "STEP_4",
            state = state,
            dynamicFields = dynamicFields,
            userRole = userRole,
            onValueChange = viewModel::updateCustomField
        )
    }

    showUploadChoiceDialogFor?.let { docType ->
        AlertDialog(
            onDismissRequest = { showUploadChoiceDialogFor = null },
            title = { Text("Upload ${docType.label}") },
            text = { Text("Choose Photo Picker or PDF document (max 5 MB per file).") },
            confirmButton = {
                TextButton(onClick = {
                    activePickerDocType = docType
                    showUploadChoiceDialogFor = null
                    photoPickerLauncher.launch(
                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                    )
                }) {
                    Text("Photo")
                }
            },
            dismissButton = {
                TextButton(onClick = {
                    activePickerDocType = docType
                    showUploadChoiceDialogFor = null
                    pdfOrDocPickerLauncher.launch(arrayOf("application/pdf", "image/*"))
                }) {
                    Text("PDF / File")
                }
            }
        )
    }
}

@Composable
private fun LivePhotoCaptureTile(
    title: String,
    iconBg: Color,
    iconFg: Color,
    captured: PendingDocumentDraft?,
    onOpenCamera: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val outlineColor = MaterialTheme.colorScheme.outline
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .drawBehind {
                drawRoundRect(
                    color = outlineColor,
                    cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),
                    style = Stroke(
                        width = 1.5.dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 10f), 0f)
                    )
                )
            }
            .padding(12.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            if (captured != null) {
                Image(
                    painter = rememberAsyncImagePainter(File(captured.localPath)),
                    contentDescription = title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(12.dp))
                )
            } else {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(iconBg),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.CameraAlt,
                        contentDescription = null,
                        tint = iconFg,
                        modifier = Modifier.size(22.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
                textAlign = TextAlign.Center,
                maxLines = 2
            )
            Text(
                text = if (captured != null) "Captured" else "Camera only",
                style = MaterialTheme.typography.bodySmall,
                color = if (captured != null) LocalFlmsColors.current.successFg else MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(10.dp))

            Button(
                onClick = onOpenCamera,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(42.dp)
                    .testTag(testTag)
            ) {
                Text(
                    text = if (captured != null) "Retake" else "Open camera",
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun KycUploadRow(
    icon: ImageVector,
    iconBg: Color,
    iconFg: Color,
    title: String,
    subtitle: String,
    uploaded: Boolean,
    onUploadClick: () -> Unit,
    onRemoveClick: () -> Unit,
    testTag: String
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(iconBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = if (uploaded) Icons.Outlined.CheckCircle else icon,
                contentDescription = null,
                tint = if (uploaded) LocalFlmsColors.current.successFg else iconFg,
                modifier = Modifier.size(20.dp)
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = if (uploaded) LocalFlmsColors.current.successFg else MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        Spacer(modifier = Modifier.width(8.dp))
        if (uploaded) {
            androidx.compose.material3.IconButton(
                onClick = onRemoveClick,
                modifier = Modifier.size(36.dp)
            ) {
                Icon(
                    imageVector = Icons.Outlined.Close,
                    contentDescription = "Remove $title",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
        OutlinedButton(
            onClick = onUploadClick,
            shape = RoundedCornerShape(50),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            modifier = Modifier
                .height(40.dp)
                .testTag(testTag)
        ) {
            Text(
                text = if (uploaded) "Replace" else "Upload",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary
            )
        }
    }
}
