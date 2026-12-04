package com.example.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.local.PendingFormEntity
import com.example.data.model.DocType
import com.example.data.model.DynamicFieldDefinition
import com.example.data.model.DynamicFormEvaluator
import com.example.data.model.LoanCatalogItem
import com.example.data.model.UiFieldRule
import com.example.data.repository.LeadSaveOutcome
import com.example.data.repository.LeadSubmissionGateway
import com.example.data.repository.NewLeadDraft
import com.example.data.repository.PendingDocumentDraft
import com.example.data.repository.PendingFormDraft
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

data class AddLeadFormState(
    val pendingFormId: String? = null,
    val currentStep: Int = 1,
    // Step 1: Details
    val customerName: String = "",
    val mobile: String = "",
    val dsaId: String = "",
    val panNumber: String = "",
    val entityType: String = "",
    val incorporationDate: String = "",
    val premisesType: String = "",
    val businessLocation: String = "",
    // Step 2: Address & Branch/Area + Location
    val branchId: String = "",
    val branchName: String = "",
    val area: String = "",
    val addressLine: String = "",
    val pinCode: String = "",
    val city: String = "",
    val state: String = "",
    val district: String = "",
    val latitude: Double? = null,
    val longitude: Double? = null,
    val gpsAccuracyMeters: Double? = null,
    val gpsCapturedAt: String? = null,
    val isFetchingLocation: Boolean = false,
    // Step 3: Loan
    val productType: String = "",
    val productCategory: String = "",
    val product: String = "",
    val scheme: String = "",
    val productCode: String = "",
    val purpose: String = "",
    val subPurpose: String = "",
    val loanAmountInput: String = "",
    // Dynamic admin-defined custom fields
    val customFields: Map<String, String> = emptyMap(),
    // Step 4: Upload
    val documents: Map<DocType, PendingDocumentDraft> = emptyMap(),
    val kycConsentGiven: Boolean = false,
    val isSaving: Boolean = false,
    val errorMessage: String? = null
) {
    val hasAnyInput: Boolean
        get() = customerName.isNotBlank() ||
            mobile.isNotBlank() ||
            dsaId.isNotBlank() ||
            panNumber.isNotBlank() ||
            entityType.isNotBlank() ||
            incorporationDate.isNotBlank() ||
            premisesType.isNotBlank() ||
            businessLocation.isNotBlank() ||
            branchId.isNotBlank() ||
            area.isNotBlank() ||
            addressLine.isNotBlank() ||
            pinCode.isNotBlank() ||
            city.isNotBlank() ||
            state.isNotBlank() ||
            district.isNotBlank() ||
            latitude != null ||
            productType.isNotBlank() ||
            product.isNotBlank() ||
            scheme.isNotBlank() ||
            loanAmountInput.isNotBlank() ||
            customFields.values.any { it.isNotBlank() } ||
            documents.isNotEmpty()

    val hasAnyKycAttachment: Boolean
        get() = documents.keys.any {
            it == DocType.PAN_CARD ||
                it == DocType.AADHAAR_FRONT ||
                it == DocType.AADHAAR_BACK ||
                it == DocType.ADDRESS_PROOF
        }
}

class AddLeadViewModel(
    private val repository: LeadSubmissionGateway,
    private val currentUserId: String
) : ViewModel() {

    private val _formState = MutableStateFlow(AddLeadFormState())
    val formState: StateFlow<AddLeadFormState> = _formState.asStateFlow()

    fun setStep(step: Int) {
        _formState.update { it.copy(currentStep = step.coerceIn(1, 4), errorMessage = null) }
    }

    fun updateCustomerName(v: String) = _formState.update { it.copy(customerName = v, errorMessage = null) }
    fun updateMobile(v: String) = _formState.update {
        val digits = v.filter { ch -> ch.isDigit() }.take(10)
        it.copy(mobile = digits, errorMessage = null)
    }
    fun updateDsaId(v: String) = _formState.update { it.copy(dsaId = v, errorMessage = null) }
    fun updatePanNumber(v: String) = _formState.update { it.copy(panNumber = v.uppercase().take(10), errorMessage = null) }
    fun updateEntityType(v: String) = _formState.update { it.copy(entityType = v, errorMessage = null) }
    fun updateIncorporationDate(v: String) = _formState.update { it.copy(incorporationDate = v, errorMessage = null) }
    fun updatePremisesType(v: String) = _formState.update { it.copy(premisesType = v, errorMessage = null) }
    fun updateBusinessLocation(v: String) = _formState.update { it.copy(businessLocation = v, errorMessage = null) }

    fun updateBranch(branchId: String, branchName: String, city: String, state: String) = _formState.update {
        it.copy(
            branchId = branchId,
            branchName = branchName,
            area = "",
            city = if (it.city.isBlank()) city else it.city,
            state = if (it.state.isBlank()) state else it.state,
            errorMessage = null
        )
    }

    fun updateArea(areaName: String, defaultPin: String) = _formState.update {
        it.copy(
            area = areaName,
            pinCode = if (it.pinCode.isBlank() && defaultPin.length == 6) defaultPin else it.pinCode,
            errorMessage = null
        )
    }

    fun updateAddressLine(v: String) = _formState.update { it.copy(addressLine = v, errorMessage = null) }
    fun updatePinCode(v: String) = _formState.update {
        it.copy(pinCode = v.filter { ch -> ch.isDigit() }.take(6), errorMessage = null)
    }
    fun updateCity(v: String) = _formState.update { it.copy(city = v, errorMessage = null) }
    fun updateState(v: String) = _formState.update { it.copy(state = v, errorMessage = null) }
    fun updateDistrict(v: String) = _formState.update { it.copy(district = v, errorMessage = null) }

    fun setFetchingLocation(fetching: Boolean) = _formState.update { it.copy(isFetchingLocation = fetching) }
    fun updateLocation(lat: Double, lng: Double, accuracy: Double, capturedAt: String) = _formState.update {
        it.copy(
            latitude = lat,
            longitude = lng,
            gpsAccuracyMeters = accuracy,
            gpsCapturedAt = capturedAt,
            isFetchingLocation = false,
            errorMessage = null
        )
    }

    fun updateProductType(v: String) = _formState.update {
        it.copy(productType = v, productCategory = "", product = "", scheme = "", productCode = "", purpose = "", subPurpose = "", errorMessage = null)
    }
    fun updateProductCategory(v: String) = _formState.update {
        it.copy(productCategory = v, product = "", scheme = "", productCode = "", purpose = "", subPurpose = "", errorMessage = null)
    }
    fun updateProduct(product: String, code: String) = _formState.update {
        it.copy(product = product, scheme = "", productCode = code, purpose = "", subPurpose = "", errorMessage = null)
    }
    fun updateScheme(v: String) = _formState.update {
        it.copy(scheme = v, errorMessage = null)
    }
    fun updatePurpose(v: String) = _formState.update {
        it.copy(purpose = v, subPurpose = "", errorMessage = null)
    }
    fun updateSubPurpose(v: String) = _formState.update { it.copy(subPurpose = v, errorMessage = null) }
    fun updateLoanAmount(v: String) = _formState.update {
        it.copy(loanAmountInput = v.filter { ch -> ch.isDigit() }.take(9), errorMessage = null)
    }
    fun updateCustomField(key: String, value: String) = _formState.update {
        val next = if (value.isEmpty()) it.customFields - key else it.customFields + (key to value)
        it.copy(customFields = next, errorMessage = null)
    }

    fun attachDocument(draft: PendingDocumentDraft) = _formState.update {
        it.copy(
            documents = it.documents + (draft.docType to draft),
            errorMessage = null
        )
    }

    fun removeDocument(docType: DocType) = _formState.update {
        it.copy(
            documents = it.documents - docType,
            errorMessage = null
        )
    }

    fun setKycConsent(given: Boolean) = _formState.update { it.copy(kycConsentGiven = given, errorMessage = null) }
    fun setError(message: String?) = _formState.update { it.copy(errorMessage = message) }

    fun loadPendingForm(entity: PendingFormEntity) {
        val parsedDocs = mutableMapOf<DocType, PendingDocumentDraft>()
        runCatching {
            val arr = JSONArray(entity.serializedDocsJson)
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val docType = DocType.fromCode(obj.optString("docType"))
                parsedDocs[docType] = PendingDocumentDraft(
                    docType = docType,
                    fileName = obj.optString("fileName"),
                    mimeType = obj.optString("mimeType"),
                    sizeBytes = obj.optLong("sizeBytes", 0L),
                    localPath = obj.optString("localPath"),
                    checksumSha256 = obj.optString("checksumSha256"),
                    captureSource = obj.optString("captureSource", "DOCUMENT_PICKER"),
                    previewBase64 = obj.optString("previewBase64", "")
                )
            }
        }
        val parsedCustomFields = mutableMapOf<String, String>()
        runCatching {
            if (entity.customFieldsJson.isNotBlank() && entity.customFieldsJson != "{}") {
                val json = JSONObject(entity.customFieldsJson)
                val keys = json.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    parsedCustomFields[k] = json.optString(k, "")
                }
            }
        }
        _formState.value = AddLeadFormState(
            pendingFormId = entity.pendingId,
            currentStep = entity.currentStep.coerceIn(1, 4),
            customerName = entity.customerName,
            mobile = entity.mobile,
            dsaId = entity.dsaId,
            panNumber = entity.panNumber,
            entityType = entity.entityType,
            incorporationDate = entity.incorporationDate,
            premisesType = entity.premisesType,
            businessLocation = entity.businessLocation,
            branchId = entity.branchId,
            branchName = entity.branchName,
            area = entity.area,
            addressLine = entity.addressLine,
            pinCode = entity.pinCode,
            city = entity.city,
            state = entity.state,
            district = entity.district,
            latitude = entity.latitude,
            longitude = entity.longitude,
            gpsAccuracyMeters = entity.gpsAccuracyMeters,
            gpsCapturedAt = entity.gpsCapturedAt,
            productType = entity.productType,
            productCategory = entity.productCategory,
            product = entity.product,
            scheme = entity.scheme,
            productCode = entity.productCode,
            purpose = entity.purpose,
            subPurpose = entity.subPurpose,
            loanAmountInput = entity.loanAmountInput,
            customFields = parsedCustomFields,
            documents = parsedDocs,
            kycConsentGiven = entity.kycConsentGiven
        )
    }

    fun saveAsPendingForm(onSaved: (String) -> Unit) {
        val s = _formState.value
        val draft = PendingFormDraft(
            pendingId = s.pendingFormId,
            currentStep = s.currentStep,
            customerName = s.customerName,
            mobile = s.mobile,
            dsaId = s.dsaId,
            panNumber = s.panNumber,
            entityType = s.entityType,
            incorporationDate = s.incorporationDate,
            premisesType = s.premisesType,
            businessLocation = s.businessLocation,
            branchId = s.branchId,
            branchName = s.branchName,
            area = s.area,
            addressLine = s.addressLine,
            pinCode = s.pinCode,
            city = s.city,
            state = s.state,
            district = s.district,
            latitude = s.latitude,
            longitude = s.longitude,
            gpsAccuracyMeters = s.gpsAccuracyMeters,
            gpsCapturedAt = s.gpsCapturedAt,
            productType = s.productType,
            productCategory = s.productCategory,
            product = s.product,
            scheme = s.scheme,
            productCode = s.productCode,
            purpose = s.purpose,
            subPurpose = s.subPurpose,
            loanAmountInput = s.loanAmountInput,
            customFields = s.customFields,
            kycConsentGiven = s.kycConsentGiven,
            documents = s.documents.values.toList()
        )
        viewModelScope.launch {
            _formState.update { it.copy(isSaving = true, errorMessage = null) }
            val result = repository.savePendingForm(currentUserId, draft)
            _formState.update { it.copy(isSaving = false) }
            result.onSuccess { pendingId ->
                _formState.value = AddLeadFormState()
                onSaved(pendingId)
            }.onFailure { err ->
                _formState.update {
                    it.copy(errorMessage = FlmsErrorMapper.toUserMessage(err, "Failed to save pending form"))
                }
            }
        }
    }

    private fun validateDynamicFieldsForSection(
        section: String,
        dynamicFields: List<DynamicFieldDefinition>,
        userRole: String
    ): String? {
        if (dynamicFields.isEmpty()) return null
        val s = _formState.value
        val combinedValues = buildMap {
            putAll(s.customFields)
            put("customerName", s.customerName)
            put("mobile", s.mobile)
            put("entityType", s.entityType)
            put("productType", s.productType)
            put("product", s.product)
            put("scheme", s.scheme)
            put("branchId", s.branchId)
            put("area", s.area)
            put("state", s.state)
            put("district", s.district)
        }
        for (def in dynamicFields.filter { it.section.equals(section, ignoreCase = true) }.sortedBy { it.order }) {
            if (!DynamicFormEvaluator.isFieldVisible(def, userRole, combinedValues, platform = "ANDROID")) continue
            val value = s.customFields[def.key] ?: def.defaultValue
            val validationErr = DynamicFormEvaluator.validateFieldValue(def, value)
            if (validationErr != null) return validationErr
        }
        return null
    }

    fun validateAndAdvanceFromStep1(
        fieldRules: Map<String, UiFieldRule> = emptyMap(),
        dynamicFields: List<DynamicFieldDefinition> = emptyList(),
        userRole: String = ""
    ): Boolean {
        val s = _formState.value
        val panRule = fieldRules["lead.panNumber"]
        val dsaRule = fieldRules["lead.dsaId"]
        val incorpRule = fieldRules["lead.incorporationDate"]
        val panClean = s.panNumber.trim().uppercase()

        val err = when {
            s.customerName.trim().length < 2 -> "Enter entity or person name (min 2 characters)"
            s.mobile.length != 10 -> "Enter a valid 10-digit mobile number"
            dsaRule?.visible == true && dsaRule.required && s.dsaId.trim().isBlank() ->
                "DSA Referral ID is required by admin configuration"
            panRule?.visible == true && panRule.required && !Regex("^[A-Z]{5}[0-9]{4}[A-Z]$").matches(panClean) ->
                "Valid 10-character PAN number is required (e.g. ABCDE1234F)"
            panClean.isNotBlank() && !Regex("^[A-Z]{5}[0-9]{4}[A-Z]$").matches(panClean) ->
                "Invalid PAN format (expected AAAAA9999A)"
            incorpRule?.visible == true && incorpRule.required && s.incorporationDate.trim().isBlank() ->
                "Incorporation / DOB is required by admin configuration"
            s.entityType.isBlank() -> "Select entity type"
            s.premisesType.isBlank() -> "Select premises type"
            s.businessLocation.isBlank() -> "Select business location"
            else -> validateDynamicFieldsForSection("STEP_1", dynamicFields, userRole)
        }
        return if (err != null) {
            _formState.update { it.copy(errorMessage = err) }
            false
        } else {
            _formState.update { it.copy(currentStep = 2, errorMessage = null) }
            true
        }
    }

    fun validateAndAdvanceFromStep2(
        fieldRules: Map<String, UiFieldRule> = emptyMap(),
        dynamicFields: List<DynamicFieldDefinition> = emptyList(),
        userRole: String = ""
    ): Boolean {
        val s = _formState.value
        val geoVisible = fieldRules["lead.geography"]?.visible ?: true
        val geoRequired = fieldRules["lead.geography"]?.required ?: true
        val err = when {
            s.branchId.isBlank() -> "Select branch"
            s.area.isBlank() -> "Select area for the selected branch"
            s.addressLine.trim().length < 3 -> "Enter complete address line"
            (geoVisible && geoRequired) && s.pinCode.length != 6 -> "Enter a valid 6-digit PIN code"
            (geoVisible && geoRequired) && s.city.trim().isBlank() -> "Enter city"
            (geoVisible && geoRequired) && s.state.isBlank() -> "Select state"
            (geoVisible && geoRequired) && s.district.isBlank() -> "Select district"
            else -> validateDynamicFieldsForSection("STEP_2", dynamicFields, userRole)
        }
        return if (err != null) {
            _formState.update { it.copy(errorMessage = err) }
            false
        } else {
            _formState.update { it.copy(currentStep = 3, errorMessage = null) }
            true
        }
    }

    fun validateAndAdvanceFromStep3(
        selectedProductItem: LoanCatalogItem? = null,
        dynamicFields: List<DynamicFieldDefinition> = emptyList(),
        userRole: String = ""
    ): Boolean {
        val s = _formState.value
        val amount = s.loanAmountInput.toLongOrNull() ?: 0L
        val err = when {
            s.productType.isBlank() -> "Select product type"
            s.productCategory.isBlank() -> "Select product category"
            s.product.isBlank() -> "Select loan product"
            s.purpose.isBlank() -> "Select loan purpose"
            s.subPurpose.isBlank() -> "Select sub-purpose"
            amount < 10_000L -> "Enter loan amount (minimum ₹10,000)"
            amount > 500_000_000L -> "Loan amount exceeds maximum ₹50,00,00,000"
            selectedProductItem != null && selectedProductItem.validateAmount(amount) != null ->
                selectedProductItem.validateAmount(amount)
            else -> validateDynamicFieldsForSection("STEP_3", dynamicFields, userRole)
        }
        return if (err != null) {
            _formState.update { it.copy(errorMessage = err) }
            false
        } else {
            _formState.update { it.copy(currentStep = 4, errorMessage = null) }
            true
        }
    }

    fun submitLead(
        ownerName: String,
        dynamicFields: List<DynamicFieldDefinition> = emptyList(),
        userRole: String = "",
        onComplete: (LeadSaveOutcome) -> Unit
    ) {
        val s = _formState.value
        val step4Err = validateDynamicFieldsForSection("STEP_4", dynamicFields, userRole)
        val err = when {
            !s.documents.containsKey(DocType.LIVE_PROFILE_PHOTO) ->
                "Capture live profile photo using camera"
            !s.documents.containsKey(DocType.LIVE_BUSINESS_PHOTO) ->
                "Capture live business visit photo using camera"
            s.hasAnyKycAttachment && !s.kycConsentGiven ->
                "Confirm customer consent for the attached KYC documents"
            step4Err != null -> step4Err
            else -> null
        }
        if (err != null) {
            _formState.update { it.copy(errorMessage = err) }
            return
        }

        val draft = NewLeadDraft(
            pendingFormId = s.pendingFormId,
            customerName = s.customerName.trim(),
            mobile = s.mobile,
            dsaId = s.dsaId.trim(),
            panNumber = s.panNumber.trim().uppercase(),
            entityType = s.entityType,
            incorporationDate = s.incorporationDate.trim(),
            premisesType = s.premisesType,
            businessLocation = s.businessLocation,
            branchId = s.branchId,
            branchName = s.branchName,
            area = s.area,
            addressLine = s.addressLine.trim(),
            pinCode = s.pinCode.trim(),
            city = s.city.trim(),
            state = s.state.trim(),
            district = s.district.trim(),
            latitude = s.latitude,
            longitude = s.longitude,
            gpsAccuracyMeters = s.gpsAccuracyMeters,
            gpsCapturedAt = s.gpsCapturedAt,
            productType = s.productType,
            productCategory = s.productCategory,
            product = s.product,
            scheme = s.scheme.trim(),
            productCode = s.productCode.ifBlank { "BL" },
            purpose = s.purpose,
            subPurpose = s.subPurpose,
            loanAmount = s.loanAmountInput.toLongOrNull() ?: 0L,
            customFields = s.customFields,
            kycConsentGiven = s.kycConsentGiven,
            documents = s.documents.values.toList()
        )

        viewModelScope.launch {
            _formState.update { it.copy(isSaving = true, errorMessage = null) }
            val result = repository.createLeadOrQueueOffline(
                ownerId = currentUserId,
                ownerName = ownerName,
                draft = draft
            )
            result.onSuccess { outcome ->
                if (!s.pendingFormId.isNullOrBlank()) {
                    repository.deletePendingForm(s.pendingFormId)
                }
                _formState.value = AddLeadFormState()
                onComplete(outcome)
            }.onFailure { e ->
                _formState.update {
                    it.copy(
                        isSaving = false,
                        errorMessage = FlmsErrorMapper.toUserMessage(e, "Failed to save lead. Please retry.")
                    )
                }
            }
        }
    }

    fun resetForm() {
        _formState.value = AddLeadFormState()
    }
}
