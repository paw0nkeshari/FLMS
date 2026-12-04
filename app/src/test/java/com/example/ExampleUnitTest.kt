package com.example

import com.example.auth.AuthValidation
import com.example.auth.SessionTimeoutManager
import com.example.auth.SessionTimeoutPolicy
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.local.PendingFormEntity
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.EmployeeProfile
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.MasterDataValidator
import com.example.data.model.MediaRetentionPolicyHelper
import com.example.data.model.PermissionActionEntry
import com.example.data.model.PermissionCatalogEntry
import com.example.data.model.PermissionResolver
import com.example.data.model.SiteVisitLog
import com.example.data.repository.AnalyticsDateRange
import com.example.data.repository.LeadSaveOutcome
import com.example.data.repository.computeDashboardKpiComparison
import com.example.data.repository.computeKpiGrowthPercent
import com.example.data.repository.LeadSubmissionGateway
import com.example.data.repository.NewLeadDraft
import com.example.data.repository.PendingDocumentDraft
import com.example.data.repository.PendingFormDraft
import com.example.ui.components.hasValidVisitCoordinates
import com.example.ui.components.markerHueForLeadStatus
import com.example.ui.components.resolveSiteVisitLeadStatus
import com.example.ui.viewmodel.AddLeadViewModel
import com.example.util.CalculatorMath
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ExampleUnitTest {

    @Test
    fun emiCalculation_matchesStandardAmortizationFormula() {
        val summary = CalculatorMath.calculateEmi(
            principal = 1_000_000L,
            annualRatePercent = 12.0,
            tenureMonths = 60
        )
        assertEquals(22_244L, summary.monthlyEmi)
        assertTrue(summary.totalInterest > 330_000L)
        assertEquals(summary.monthlyEmi * 60L, summary.totalPayable)
    }

    @Test
    fun foirCalculation_andEligibility_computeCorrectly() {
        val foir = CalculatorMath.calculateFoirPercent(
            monthlyEmi = 22_244L,
            existingEmis = 10_000L,
            netMonthlyIncome = 80_000L
        )
        assertEquals(40.305, foir, 0.05)

        val eligibility = CalculatorMath.calculateEligibility(
            netMonthlyIncome = 80_000L,
            existingEmis = 10_000L,
            annualRatePercent = 12.0,
            tenureMonths = 60,
            allowedFoirPercent = 55.0
        )
        assertEquals(34_000L, eligibility.maxPermissibleEmi)
        assertTrue(eligibility.eligibleLoanAmount > 1_500_000L)
    }

    @Test
    fun scheduleCalculation_amortizesBalanceToZero() {
        val schedule = CalculatorMath.buildSchedule(
            principal = 500_000L,
            annualRatePercent = 10.5,
            tenureMonths = 36
        )
        assertEquals(36, schedule.size)
        assertEquals(1, schedule.first().month)
        assertEquals(36, schedule.last().month)
        assertEquals(0L, schedule.last().balance)
    }

    @Test
    fun formatters_maskSensitiveIdsAndFormatIndianCurrency() {
        assertEquals("98••••••10", FlmsFormatters.maskMobile("9876543210"))
        assertEquals("ABCDE••••F", FlmsFormatters.maskPan("abcde1234f"))
        assertEquals("RS", FlmsFormatters.initialsFor("Rajesh Sharma"))
        assertEquals("₹10,00,000", FlmsFormatters.formatInr(1_000_000L))
        assertEquals("22,244", FlmsFormatters.formatIndianNumber(22_244L))
        assertEquals(LeadStatus.PENDING, LeadStatus.fromCode("UNDERWRITING"))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun addLeadViewModel_allowsOptionalDsaAndOptionalKyc_andSubmitsWithLivePhotosOnly() = runTest {
        val testDispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(testDispatcher)
        try {
            var submittedDraft: NewLeadDraft? = null
            val gateway = object : LeadSubmissionGateway {
                override suspend fun createLeadOrQueueOffline(
                    ownerId: String,
                    ownerName: String,
                    draft: NewLeadDraft
                ): Result<LeadSaveOutcome> {
                    submittedDraft = draft
                    return Result.success(LeadSaveOutcome.SyncedOnline("lead_1", "FLMS-000101"))
                }

                override suspend fun savePendingForm(
                    ownerId: String,
                    draft: PendingFormDraft
                ): Result<String> = Result.success("pending_1")

                override suspend fun deletePendingForm(pendingId: String): Result<Unit> =
                    Result.success(Unit)
            }

            val vm = AddLeadViewModel(gateway, currentUserId = "user_1")

            // Step 1 fails when required core fields are empty
            assertFalse(vm.validateAndAdvanceFromStep1())
            assertNotNull(vm.formState.value.errorMessage)

            // Fill Step 1 WITHOUT DSA ID (DSA ID is optional)
            vm.updateCustomerName("Meera Enterprises")
            vm.updateMobile("9876543210")
            vm.updateEntityType("Proprietorship")
            vm.updatePremisesType("Rented")
            vm.updateBusinessLocation("Metro")
            assertTrue(vm.validateAndAdvanceFromStep1())
            assertEquals(2, vm.formState.value.currentStep)

            // Fill Step 2 (branch/area + address + GPS) and advance
            vm.updateBranch("br_mumbai_west", "Mumbai West", "Mumbai", "Maharashtra")
            vm.updateArea("Andheri East", "400093")
            vm.updateAddressLine("Plot 42, MIDC Central")
            vm.updateDistrict("Mumbai Suburban")
            vm.updateLocation(19.115, 72.871, 6.2, "11:00 AM")
            assertTrue(vm.validateAndAdvanceFromStep2())
            assertEquals(3, vm.formState.value.currentStep)

            // Navigate back to Step 1 and verify Step 1 & Step 2 data retained
            vm.setStep(1)
            assertEquals("Meera Enterprises", vm.formState.value.customerName)
            assertEquals("", vm.formState.value.dsaId)
            assertEquals("Mumbai West", vm.formState.value.branchName)
            assertEquals(19.115, vm.formState.value.latitude ?: 0.0, 0.0001)

            // Advance to Step 3 and test Loan validation
            vm.setStep(3)
            vm.updateProductType("Secured")
            vm.updateProductCategory("Retail Housing")
            vm.updateProduct("Home Loan / Housing Loan", "HL")
            vm.updatePurpose("Home Purchase")
            vm.updateSubPurpose("Ready Residential Property")
            vm.updateLoanAmount("2500000")
            assertTrue(vm.validateAndAdvanceFromStep3())
            assertEquals(4, vm.formState.value.currentStep)

            // Step 4 submission fails until the two live camera photos are attached
            var savedOutcome: LeadSaveOutcome? = null
            vm.submitLead("Field Officer") { savedOutcome = it }
            assertNotNull(vm.formState.value.errorMessage)

            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_PROFILE_PHOTO,
                    fileName = "profile.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 4096L,
                    localPath = "/tmp/profile.jpg",
                    checksumSha256 = "abcdef0123456789abcdef0123456789",
                    captureSource = "CAMERA_ONLY"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_BUSINESS_PHOTO,
                    fileName = "business.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 8192L,
                    localPath = "/tmp/business.jpg",
                    checksumSha256 = "fedcba9876543210fedcba9876543210",
                    captureSource = "CAMERA_ONLY"
                )
            )

            // KYC (PAN, Aadhaar front/back, Address proof) and KYC consent are optional when no KYC docs attached
            vm.submitLead("Field Officer") { savedOutcome = it }
            advanceUntilIdle()

            assertNotNull(submittedDraft)
            assertEquals("Meera Enterprises", submittedDraft?.customerName)
            assertEquals("", submittedDraft?.dsaId)
            assertEquals(2_500_000L, submittedDraft?.loanAmount)
            assertEquals(2, submittedDraft?.documents?.size)
            assertFalse(submittedDraft?.kycConsentGiven ?: true)
            assertTrue(savedOutcome is LeadSaveOutcome.SyncedOnline)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun addLeadViewModel_supportsSeparateOptionalKycDocsAndConsentOnlyWhenAttached() = runTest {
        val testDispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(testDispatcher)
        try {
            var submittedDraft: NewLeadDraft? = null
            val gateway = object : LeadSubmissionGateway {
                override suspend fun createLeadOrQueueOffline(
                    ownerId: String,
                    ownerName: String,
                    draft: NewLeadDraft
                ): Result<LeadSaveOutcome> {
                    submittedDraft = draft
                    return Result.success(LeadSaveOutcome.SyncedOnline("lead_2", "FLMS-000102"))
                }

                override suspend fun savePendingForm(
                    ownerId: String,
                    draft: PendingFormDraft
                ): Result<String> = Result.success("pending_2")

                override suspend fun deletePendingForm(pendingId: String): Result<Unit> =
                    Result.success(Unit)
            }

            val vm = AddLeadViewModel(gateway, currentUserId = "user_1")
            vm.updateCustomerName("Alpha Traders")
            vm.updateMobile("9123456789")
            vm.updateEntityType("Partnership")
            vm.updatePremisesType("Owned")
            vm.updateBusinessLocation("Urban")
            assertTrue(vm.validateAndAdvanceFromStep1())

            vm.updateBranch("br_pune", "Pune", "Pune", "Maharashtra")
            vm.updateArea("Kothrud", "411038")
            vm.updateAddressLine("10 Karve Road")
            vm.updateDistrict("Pune")
            assertTrue(vm.validateAndAdvanceFromStep2())

            vm.updateProductType("Unsecured")
            vm.updateProductCategory("SME Working Capital")
            vm.updateProduct("Business Loan", "BL")
            vm.updatePurpose("Working Capital")
            vm.updateSubPurpose("Inventory Purchase")
            vm.updateLoanAmount("500000")
            assertTrue(vm.validateAndAdvanceFromStep3())

            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_PROFILE_PHOTO,
                    fileName = "profile.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 2048L,
                    localPath = "/tmp/profile.jpg",
                    checksumSha256 = "1111",
                    captureSource = "CAMERA_ONLY"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_BUSINESS_PHOTO,
                    fileName = "business.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 2048L,
                    localPath = "/tmp/business.jpg",
                    checksumSha256 = "2222",
                    captureSource = "CAMERA_ONLY"
                )
            )

            // Attach Aadhaar front and Aadhaar back independently + Address proof + PAN card
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.AADHAAR_FRONT,
                    fileName = "aadhaar_front.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 3072L,
                    localPath = "/tmp/aadhaar_front.jpg",
                    checksumSha256 = "3333",
                    captureSource = "PHOTO_PICKER"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.AADHAAR_BACK,
                    fileName = "aadhaar_back.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 3072L,
                    localPath = "/tmp/aadhaar_back.jpg",
                    checksumSha256 = "4444",
                    captureSource = "PHOTO_PICKER"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.ADDRESS_PROOF,
                    fileName = "bill.pdf",
                    mimeType = "application/pdf",
                    sizeBytes = 4096L,
                    localPath = "/tmp/bill.pdf",
                    checksumSha256 = "5555",
                    captureSource = "DOCUMENT_PICKER"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.PAN_CARD,
                    fileName = "pan.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 4096L,
                    localPath = "/tmp/pan.jpg",
                    checksumSha256 = "6666",
                    captureSource = "PHOTO_PICKER"
                )
            )

            assertTrue(vm.formState.value.hasAnyKycAttachment)

            // With KYC docs attached, consent is required
            var outcome: LeadSaveOutcome? = null
            vm.submitLead("Field Officer") { outcome = it }
            assertNull(outcome)
            assertNotNull(vm.formState.value.errorMessage)

            // Removing PAN card keeps other KYC docs intact
            vm.removeDocument(DocType.PAN_CARD)
            assertFalse(vm.formState.value.documents.containsKey(DocType.PAN_CARD))
            assertTrue(vm.formState.value.documents.containsKey(DocType.AADHAAR_FRONT))
            assertTrue(vm.formState.value.documents.containsKey(DocType.AADHAAR_BACK))
            assertTrue(vm.formState.value.documents.containsKey(DocType.ADDRESS_PROOF))

            vm.setKycConsent(true)
            vm.submitLead("Field Officer") { outcome = it }
            advanceUntilIdle()

            assertNotNull(submittedDraft)
            assertEquals(5, submittedDraft?.documents?.size)
            assertTrue(outcome is LeadSaveOutcome.SyncedOnline)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun addLeadViewModel_savesIncompleteAsPendingForm_resumesAndConvertsToLead() = runTest {
        val testDispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(testDispatcher)
        try {
            var savedPendingDraft: PendingFormDraft? = null
            val deletedPendingIds = mutableListOf<String>()
            var submittedDraft: NewLeadDraft? = null

            val gateway = object : LeadSubmissionGateway {
                override suspend fun createLeadOrQueueOffline(
                    ownerId: String,
                    ownerName: String,
                    draft: NewLeadDraft
                ): Result<LeadSaveOutcome> {
                    submittedDraft = draft
                    return Result.success(LeadSaveOutcome.SyncedOnline("lead_converted", "FLMS-000201"))
                }

                override suspend fun savePendingForm(
                    ownerId: String,
                    draft: PendingFormDraft
                ): Result<String> {
                    savedPendingDraft = draft
                    return Result.success("pending_abc")
                }

                override suspend fun deletePendingForm(pendingId: String): Result<Unit> {
                    deletedPendingIds += pendingId
                    return Result.success(Unit)
                }
            }

            val vm = AddLeadViewModel(gateway, currentUserId = "user_1")
            // Partially fill Step 1 only
            vm.updateCustomerName("Partial Bakery")
            vm.updateMobile("9988776655")
            assertTrue(vm.formState.value.hasAnyInput)

            var savedPendingId: String? = null
            vm.saveAsPendingForm { savedPendingId = it }
            advanceUntilIdle()

            assertEquals("pending_abc", savedPendingId)
            assertEquals("Partial Bakery", savedPendingDraft?.customerName)
            assertEquals(1, savedPendingDraft?.currentStep)
            // Form state clears cleanly after saving pending draft
            assertFalse(vm.formState.value.hasAnyInput)

            // Resume pending form later
            vm.loadPendingForm(
                PendingFormEntity(
                    pendingId = "pending_abc",
                    ownerId = "user_1",
                    currentStep = 1,
                    customerName = "Partial Bakery",
                    mobile = "9988776655",
                    dsaId = "",
                    panNumber = "",
                    entityType = "",
                    incorporationDate = "",
                    premisesType = "",
                    businessLocation = "",
                    branchId = "",
                    branchName = "",
                    area = "",
                    addressLine = "",
                    pinCode = "",
                    city = "",
                    state = "",
                    district = "",
                    latitude = null,
                    longitude = null,
                    gpsAccuracyMeters = null,
                    gpsCapturedAt = null,
                    productType = "",
                    productCategory = "",
                    product = "",
                    productCode = "",
                    purpose = "",
                    subPurpose = "",
                    loanAmountInput = "",
                    kycConsentGiven = false,
                    serializedDocsJson = "[]",
                    updatedAtMillis = 123456L
                )
            )
            assertEquals("pending_abc", vm.formState.value.pendingFormId)
            assertEquals("Partial Bakery", vm.formState.value.customerName)

            // Complete remaining steps and convert to a real Lead
            vm.updateEntityType("Proprietorship")
            vm.updatePremisesType("Rented")
            vm.updateBusinessLocation("Semi-Urban")
            assertTrue(vm.validateAndAdvanceFromStep1())

            vm.updateBranch("br_nashik", "Nashik", "Nashik", "Maharashtra")
            vm.updateArea("College Road", "422005")
            vm.updateAddressLine("Shop 4, Main Road")
            vm.updateDistrict("Nashik")
            assertTrue(vm.validateAndAdvanceFromStep2())

            vm.updateProductType("Unsecured")
            vm.updateProductCategory("SME Working Capital")
            vm.updateProduct("Business Loan", "BL")
            vm.updatePurpose("Expansion")
            vm.updateSubPurpose("Store Renovation")
            vm.updateLoanAmount("300000")
            assertTrue(vm.validateAndAdvanceFromStep3())

            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_PROFILE_PHOTO,
                    fileName = "profile.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 2048L,
                    localPath = "/tmp/profile.jpg",
                    checksumSha256 = "aaaa",
                    captureSource = "CAMERA_ONLY"
                )
            )
            vm.attachDocument(
                PendingDocumentDraft(
                    docType = DocType.LIVE_BUSINESS_PHOTO,
                    fileName = "business.jpg",
                    mimeType = "image/jpeg",
                    sizeBytes = 2048L,
                    localPath = "/tmp/business.jpg",
                    checksumSha256 = "bbbb",
                    captureSource = "CAMERA_ONLY"
                )
            )

            var outcome: LeadSaveOutcome? = null
            vm.submitLead("Field Officer") { outcome = it }
            advanceUntilIdle()

            assertTrue(outcome is LeadSaveOutcome.SyncedOnline)
            assertEquals("Partial Bakery", submittedDraft?.customerName)
            assertEquals("pending_abc", submittedDraft?.pendingFormId)
            assertEquals(listOf("pending_abc"), deletedPendingIds)
            assertNull(vm.formState.value.pendingFormId)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun leadStatuses_matchRequiredFourStatuses() {
        val codes = LeadStatus.entries.map { it.code }
        assertEquals(
            listOf("OPEN", "PENDING", "APPROVED", "REJECTED"),
            codes
        )
        assertEquals("Pending Lead", LeadStatus.PENDING.label)
        assertEquals("Approved Lead", LeadStatus.APPROVED.label)
    }

    @Test
    fun compactInrAndRoleAndEnumHelpers_workCorrectly() {
        assertEquals("₹45,000", FlmsFormatters.formatCompactInr(45_000L))
        assertEquals("₹15.00 L", FlmsFormatters.formatCompactInr(1_500_000L))
        assertEquals("₹1.25 Cr", FlmsFormatters.formatCompactInr(12_500_000L))

        assertEquals(DsaPayoutStatus.PAID, DsaPayoutStatus.fromCode("PAID"))
        assertEquals(DsaPayoutStatus.NOT_APPLICABLE, DsaPayoutStatus.fromCode("unknown"))
        assertEquals(DocVerificationStatus.VERIFIED, DocVerificationStatus.fromCode("verified"))
        assertEquals(DocVerificationStatus.PENDING, DocVerificationStatus.fromCode(""))

        assertFalse(EmployeeProfile(role = "RM").isManagerOrAdmin)
        assertFalse(EmployeeProfile(role = "LO").isManagerOrAdmin)
        assertTrue(EmployeeProfile(role = "BM").isManagerOrAdmin)
        assertTrue(EmployeeProfile(role = "ADMIN").isManagerOrAdmin)
    }

    @Test
    fun siteVisitsMapHelpers_resolveLeadStatusAndDistinctMarkerHues() {
        val leads = listOf(
            Lead(id = "lead_1", leadNumber = "FLMS-000101", status = LeadStatus.APPROVED.code),
            Lead(id = "lead_2", leadNumber = "FLMS-000102", status = LeadStatus.PENDING.code),
            Lead(id = "lead_3", leadNumber = "FLMS-000103", status = LeadStatus.REJECTED.code)
        )

        val visitById = SiteVisitLog(id = "v1", leadId = "lead_1", leadNumber = "FLMS-000101", latitude = 19.1136, longitude = 72.8697)
        val visitByNumber = SiteVisitLog(id = "v2", leadId = "", leadNumber = "FLMS-000102", latitude = 18.5204, longitude = 73.8567)
        val visitNoCoords = SiteVisitLog(id = "v3", leadId = "lead_3", leadNumber = "FLMS-000103", latitude = 0.0, longitude = 0.0)

        assertTrue(hasValidVisitCoordinates(visitById))
        assertTrue(hasValidVisitCoordinates(visitByNumber))
        assertFalse(hasValidVisitCoordinates(visitNoCoords))

        assertEquals(LeadStatus.APPROVED, resolveSiteVisitLeadStatus(visitById, leads))
        assertEquals(LeadStatus.PENDING, resolveSiteVisitLeadStatus(visitByNumber, leads))
        assertEquals(LeadStatus.REJECTED, resolveSiteVisitLeadStatus(visitNoCoords, leads))

        assertEquals(120f, markerHueForLeadStatus(LeadStatus.APPROVED), 0.01f)
        assertEquals(35f, markerHueForLeadStatus(LeadStatus.PENDING), 0.01f)
        assertEquals(0f, markerHueForLeadStatus(LeadStatus.REJECTED), 0.01f)
        assertEquals(210f, markerHueForLeadStatus(LeadStatus.OPEN), 0.01f)
    }

    @Test
    fun analyticsDateRange_computesExactDateKeysAndDayBounds() {
        val utc = java.util.TimeZone.getTimeZone("UTC")
        // 2026-11-28T12:00:00Z
        val nov28NoonUtc = 1795867200_000L
        val cal = java.util.Calendar.getInstance(utc).apply {
            set(2026, java.util.Calendar.NOVEMBER, 28, 12, 0, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }
        val range7 = AnalyticsDateRange.lastDays(7, nowMillis = cal.timeInMillis, timeZone = utc)
        assertEquals("2026-11-22", range7.startDateKey)
        assertEquals("2026-11-28", range7.endDateKey)
        assertEquals(7, range7.presetDays)

        val (startTs, endTs) = range7.toTimestampBounds(timeZone = utc)
        assertTrue(startTs.seconds < endTs.seconds)
        assertEquals(999_000_000, endTs.nanoseconds)

        val startPick = java.util.Calendar.getInstance(utc).apply {
            set(2026, java.util.Calendar.NOVEMBER, 1, 0, 0, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }.timeInMillis
        val endPick = java.util.Calendar.getInstance(utc).apply {
            set(2026, java.util.Calendar.NOVEMBER, 15, 0, 0, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }.timeInMillis
        val custom = AnalyticsDateRange.fromPickerUtcMillis(endPick, startPick)
        assertEquals("2026-11-01", custom.startDateKey)
        assertEquals("2026-11-15", custom.endDateKey)
        assertNull(custom.presetDays)
        assertTrue(nov28NoonUtc > 0L)
    }

    @Test
    fun kpiComparison_computesPositiveAndNegativeGrowthAcrossEquivalentPeriods() {
        val utc = java.util.TimeZone.getTimeZone("UTC")
        fun tsUtc(year: Int, month: Int, day: Int): com.google.firebase.Timestamp {
            val c = java.util.Calendar.getInstance(utc).apply {
                set(year, month, day, 12, 0, 0)
                set(java.util.Calendar.MILLISECOND, 0)
            }
            return com.google.firebase.Timestamp(c.time)
        }

        // Selected range: Nov 22..Nov 28 (7 days); previous period: Nov 15..Nov 21 (7 days)
        val range = AnalyticsDateRange(startDateKey = "2026-11-22", endDateKey = "2026-11-28", presetDays = 7)
        val leads = listOf(
            Lead(id = "1", createdAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 23), disbursedAmount = 300_000L, disbursedAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 23)),
            Lead(id = "2", createdAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 25), disbursedAmount = 0L),
            Lead(id = "3", createdAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 27), disbursedAmount = 0L),
            // Previous equivalent window (Nov 15..Nov 21): 2 leads, 600_000 disbursed -> leads +50%, volume -50%
            Lead(id = "4", createdAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 16), disbursedAmount = 400_000L, disbursedAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 16)),
            Lead(id = "5", createdAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 20), disbursedAmount = 200_000L, disbursedAt = tsUtc(2026, java.util.Calendar.NOVEMBER, 20))
        )

        val cmp = computeDashboardKpiComparison(leads, range, timeZone = utc)
        assertEquals(7, cmp.dayCount)
        assertEquals("2026-11-15", cmp.previousStartDateKey)
        assertEquals("2026-11-21", cmp.previousEndDateKey)
        assertEquals(3L, cmp.totalLeads.currentValue)
        assertEquals(2L, cmp.totalLeads.previousValue)
        assertEquals(50.0, cmp.totalLeads.growthPercent, 0.01)

        assertEquals(300_000L, cmp.disbursedVolume.currentValue)
        assertEquals(600_000L, cmp.disbursedVolume.previousValue)
        assertEquals(-50.0, cmp.disbursedVolume.growthPercent, 0.01)

        assertEquals(100.0, computeKpiGrowthPercent(5L, 0L), 0.01)
        assertEquals(0.0, computeKpiGrowthPercent(0L, 0L), 0.01)
    }

    @Test
    fun permissionResolver_enforcesRolesKillSwitchesOverridesAndActiveStatus() {
        val rmProfile = EmployeeProfile(userId = "u1", role = "RM", status = "ACTIVE")
        val bmProfile = EmployeeProfile(userId = "u2", role = "BM", status = "ACTIVE", branchId = "br_1")
        val cooProfile = EmployeeProfile(userId = "u3", role = "COO", status = "ACTIVE")
        val inactiveProfile = EmployeeProfile(userId = "u4", role = "ADMIN", status = "INACTIVE")

        assertTrue(rmProfile.isActive)
        assertFalse(inactiveProfile.isActive)
        assertFalse(bmProfile.isGlobalScopeRole)
        assertTrue(cooProfile.isGlobalScopeRole)
        assertTrue(bmProfile.isManagerOrAdmin)
        assertTrue(EmployeeProfile(role = "CPA").isManagerOrAdmin)
        assertTrue(EmployeeProfile(role = "CEO").isGlobalScopeRole)

        val catalog = mapOf(
            "leads.create" to PermissionCatalogEntry(permKey = "leads.create", featureEnabled = false),
            "kyc.review" to PermissionCatalogEntry(permKey = "kyc.review", featureEnabled = true)
        )
        val rolePerms = mapOf(
            "kyc.review" to PermissionActionEntry(effect = "ALLOW", actions = mapOf("approve" to true))
        )
        val userOverrides = mapOf(
            "kyc.review" to PermissionActionEntry(effect = "DENY", actions = mapOf("approve" to false))
        )

        // Global feature kill-switch disables leads.create for non-ADMIN
        val bmEffective = PermissionResolver.resolve(bmProfile, false, catalog, rolePerms, userOverrides)
        assertFalse(bmEffective.isAdmin)
        assertTrue(bmEffective.isPortalEligible)
        assertFalse(bmEffective.isGlobalScope)
        assertFalse(bmEffective.canCreateLead)
        assertFalse(bmEffective.canReviewKyc) // overridden by user DENY

        // Without user DENY override, BM can review KYC
        val bmNoOverride = PermissionResolver.resolve(bmProfile, false, catalog, rolePerms, emptyMap())
        assertTrue(bmNoOverride.canReviewKyc)

        // ADMIN bypasses kill-switch and overrides
        val adminProfile = EmployeeProfile(userId = "adm", role = "ADMIN", status = "ACTIVE")
        val adminEffective = PermissionResolver.resolve(adminProfile, true, catalog, rolePerms, userOverrides)
        assertTrue(adminEffective.isAdmin)
        assertTrue(adminEffective.isGlobalScope)
        assertTrue(adminEffective.canCreateLead)
        assertTrue(adminEffective.canReviewKyc)
    }

    @Test
    fun permissionResolver_appliesBranchOverridesBetweenUserAndRole_andExcludesArchivedProfiles() {
        val archivedStatusProfile = EmployeeProfile(userId = "u5", role = "RM", status = "ARCHIVED")
        val archivedFlagProfile = EmployeeProfile(userId = "u6", role = "RM", status = "ACTIVE", archived = true)
        assertFalse(archivedStatusProfile.isActive)
        assertFalse(archivedFlagProfile.isActive)

        val rmProfile = EmployeeProfile(userId = "u1", role = "RM", status = "ACTIVE", branchId = "br_west")
        val catalog = mapOf(
            "reports.export" to PermissionCatalogEntry(permKey = "reports.export", featureEnabled = true),
            "calculators.use" to PermissionCatalogEntry(permKey = "calculators.use", featureEnabled = true)
        )
        val rolePerms = mapOf(
            "reports.export" to PermissionActionEntry(effect = "DENY", actions = mapOf("export" to false)),
            "calculators.use" to PermissionActionEntry(effect = "ALLOW", actions = mapOf("view" to true))
        )
        val branchOverrides = mapOf(
            "reports.export" to PermissionActionEntry(effect = "ALLOW", actions = mapOf("export" to true)),
            "calculators.use" to PermissionActionEntry(effect = "DENY", actions = mapOf("view" to false))
        )
        val userOverrides = mapOf(
            "calculators.use" to PermissionActionEntry(effect = "ALLOW", actions = mapOf("view" to true))
        )

        val resolved = PermissionResolver.resolve(
            profile = rmProfile,
            backendAdminOrPortalOk = false,
            catalog = catalog,
            rolePerms = rolePerms,
            userOverrides = userOverrides,
            branchOverrides = branchOverrides
        )
        assertTrue(resolved.canExportReports)   // branch ALLOW overrides role DENY
        assertTrue(resolved.canUseCalculators)  // user ALLOW overrides branch DENY
    }

    @Test
    fun authValidation_validatesLoginIdsAndEnterprisePasswordStrength() {
        assertEquals("emp_rahul.01", AuthValidation.normalizeLoginId("  EMP_Rahul.01 "))
        assertTrue(AuthValidation.isValidLoginId("emp_rahul.01"))
        assertFalse(AuthValidation.isValidLoginId("abc")) // too short
        assertFalse(AuthValidation.isValidLoginId("user with spaces"))

        assertNotNull(AuthValidation.validatePasswordStrength("Short1!"))
        assertNotNull(AuthValidation.validatePasswordStrength("lowercase1!"))
        assertNotNull(AuthValidation.validatePasswordStrength("UPPERCASE1!"))
        assertNotNull(AuthValidation.validatePasswordStrength("NoDigitsHere!"))
        assertNotNull(AuthValidation.validatePasswordStrength("NoSymbol1234"))
        assertNull(AuthValidation.validatePasswordStrength("FlmsEnterprise#2026"))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun sessionTimeoutPolicyAndManager_warnAt4Minutes_andExpireAt5Minutes() = runTest {
        val beforeWarning = SessionTimeoutPolicy.evaluate(lastInteractionMs = 0L, nowMs = 239_000L)
        assertFalse(beforeWarning.expired)
        assertFalse(beforeWarning.showWarning)
        assertEquals(61L, beforeWarning.remainingSeconds)

        val inWarning = SessionTimeoutPolicy.evaluate(lastInteractionMs = 0L, nowMs = 245_000L)
        assertFalse(inWarning.expired)
        assertTrue(inWarning.showWarning)
        assertEquals(55L, inWarning.remainingSeconds)

        val expired = SessionTimeoutPolicy.evaluate(lastInteractionMs = 0L, nowMs = 300_000L)
        assertTrue(expired.expired)
        assertEquals(0L, expired.remainingSeconds)

        var now = 1_000L
        var expiredCalled = 0
        val manager = SessionTimeoutManager(clockMs = { now })
        manager.start(backgroundScope) { expiredCalled += 1 }

        // User activity at 2:00 pushes expiry from 5:01 to 7:01
        now = 121_000L
        manager.onUserInteraction()
        now = 360_000L
        manager.evaluateNow()
        assertEquals(0, expiredCalled)
        assertFalse(manager.state.value.showWarning)

        // Advance into warning window (elapsed = 245s from 121s -> 366s)
        now = 366_000L
        manager.evaluateNow()
        assertTrue(manager.state.value.showWarning)

        // Passive interaction while warning is visible does NOT extend until explicit extendSession()
        now = 370_000L
        manager.onUserInteraction()
        manager.extendSession()
        assertFalse(manager.state.value.showWarning)

        // Advance >= 300s after extendSession() -> expires on evaluateNow()
        now = 670_000L
        manager.evaluateNow()
        assertEquals(1, expiredCalled)
        assertFalse(manager.state.value.isActive)
        manager.stop()
    }

    @Test
    fun mediaRetentionPolicyHelper_schedulesDeletionOnReject_andCancelsOnReopen() {
        val nowMs = 1_760_000_000_000L
        val openLead = Lead(id = "lead_100", status = LeadStatus.PENDING.code)

        val rej = MediaRetentionPolicyHelper.computeLeadStatusRetentionUpdates(
            previousLead = openLead,
            nextStatus = LeadStatus.REJECTED,
            reason = "Verification failed",
            actorUid = "adm_1",
            actorName = "Priya Nair",
            retentionDays = 30,
            nowMillis = nowMs
        )
        assertEquals("REJECTED", rej.transitionType)
        assertEquals("PENDING_DELETION", rej.fields["mediaRetentionStatus"])
        assertEquals("Verification failed", rej.fields["rejectionReason"])
        assertNotNull(rej.operationId)
        val rejectedAtTs = rej.fields["rejectedAt"] as com.google.firebase.Timestamp
        val deleteAfterTs = rej.fields["mediaDeleteAfter"] as com.google.firebase.Timestamp
        assertEquals(30L * MediaRetentionPolicyHelper.DAY_MILLIS, deleteAfterTs.toDate().time - rejectedAtTs.toDate().time)

        val rejectedLead = openLead.copy(
            status = LeadStatus.REJECTED.code,
            rejectedAt = rejectedAtTs,
            mediaRetentionStatus = "PENDING_DELETION",
            mediaDeleteAfter = deleteAfterTs,
            operationId = rej.operationId!!
        )
        val reopen = MediaRetentionPolicyHelper.computeLeadStatusRetentionUpdates(
            previousLead = rejectedLead,
            nextStatus = LeadStatus.PENDING,
            reason = "Customer appealed",
            actorUid = "adm_1",
            actorName = "Priya Nair",
            nowMillis = nowMs + 86_400_000L
        )
        assertEquals("REOPENED_FROM_REJECTED", reopen.transitionType)
        assertEquals("CANCELLED", reopen.fields["mediaRetentionStatus"])
        assertNull(reopen.fields["operationId"])
        assertEquals(rej.operationId, reopen.fields["cancelledOperationId"])
    }

    @Test
    fun flmsErrorMapper_mapsCodesNetworkAndStripsTechnicalInternals() {
        val fallback = "Unable to save right now."

        assertTrue(
            FlmsErrorMapper.mapCodeMessage("PERMISSION_DENIED", null, fallback)
                .contains("permission", ignoreCase = true)
        )
        assertTrue(
            FlmsErrorMapper.mapCodeMessage("UNAVAILABLE", null, fallback)
                .contains("unavailable", ignoreCase = true)
        )
        assertTrue(
            FlmsErrorMapper.mapCodeMessage("DEADLINE_EXCEEDED", null, fallback)
                .contains("unavailable", ignoreCase = true)
        )
        assertTrue(
            FlmsErrorMapper.mapCodeMessage("ERROR_WRONG_PASSWORD", null, fallback)
                .contains("Invalid Login ID", ignoreCase = true)
        )
        assertTrue(
            FlmsErrorMapper.mapCodeMessage("ERROR_USER_DISABLED", null, fallback)
                .contains("deactivated", ignoreCase = true)
        )

        val unknownHostMsg = FlmsErrorMapper.toUserMessage(
            java.net.UnknownHostException("firestore.googleapis.com"),
            fallback
        )
        assertTrue(unknownHostMsg.contains("internet", ignoreCase = true))

        val leakedSdk = "com.google.firebase.firestore.FirebaseFirestoreException: projects/gen-lang-client/databases/(default) Status{code=INTERNAL}"
        assertEquals(fallback, FlmsErrorMapper.sanitizeReadableMessage(leakedSdk, fallback))

        val leakedArg = IllegalArgumentException("Country code already exists.")
        assertEquals("Country code already exists.", FlmsErrorMapper.toUserMessage(leakedArg, fallback))
    }

    @Test
    fun masterDataValidator_enforcesGeoDsaAndBranchConstraints() {
        assertNotNull(MasterDataValidator.validateGeoCountry("India", "I"))
        assertNull(MasterDataValidator.validateGeoCountry("India", "IN"))

        assertNotNull(MasterDataValidator.validateGeoState("", "Maharashtra", "MH"))
        assertNull(MasterDataValidator.validateGeoState("country_in", "Maharashtra", "MH"))

        assertNotNull(MasterDataValidator.validateGeoDistrict("", "Jaipur"))
        assertNull(MasterDataValidator.validateGeoDistrict("state_rj", "Jaipur"))

        assertNotNull(MasterDataValidator.validateDsaPartner("A", "Apex", "9876543210", "br_1", 1.5))
        assertNotNull(MasterDataValidator.validateDsaPartner("DSA-1", "Apex", "98765", "br_1", 1.5))
        assertNotNull(MasterDataValidator.validateDsaPartner("DSA-1", "Apex", "9876543210", "", 1.5))
        assertNotNull(MasterDataValidator.validateDsaPartner("DSA-1", "Apex", "9876543210", "br_1", 25.0))
        assertNull(MasterDataValidator.validateDsaPartner("DSA-105", "Apex FinServe", "9876543210", "br_west", 2.0))

        assertNotNull(MasterDataValidator.validateBranch("A", "BR1", "Pune", "MH"))
        assertNull(MasterDataValidator.validateBranch("Pune Central", "BR_PUNE", "Pune", "Maharashtra"))
    }

    @Test
    fun permissionResolver_resolvesCanManageDsaPermissionKey() {
        val bmProfile = EmployeeProfile(userId = "bm_1", role = "BM", status = "ACTIVE", branchId = "br_west")
        val deniedByDefault = PermissionResolver.resolve(
            profile = bmProfile,
            backendAdminOrPortalOk = false,
            catalog = emptyMap(),
            rolePerms = emptyMap(),
            userOverrides = emptyMap()
        )
        assertFalse(deniedByDefault.canManageDsa)

        val granted = PermissionResolver.resolve(
            profile = bmProfile,
            backendAdminOrPortalOk = false,
            catalog = mapOf("dsa.manage" to PermissionCatalogEntry(permKey = "dsa.manage", featureEnabled = true)),
            rolePerms = emptyMap(),
            userOverrides = mapOf("dsa.manage" to PermissionActionEntry(effect = "ALLOW", actions = mapOf("edit" to true)))
        )
        assertTrue(granted.canManageDsa)
    }
}
