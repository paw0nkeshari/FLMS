package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.FlmsDatabase
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.PendingFormEntity
import com.example.data.model.DocType
import com.example.data.network.ConnectivityObserver
import com.example.data.repository.FlmsRepository
import com.example.data.repository.PendingDocumentDraft
import com.example.ui.viewmodel.AddLeadViewModel
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Ignore
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@Ignore("Robolectric android-all-instrumented SDK download fails in this environment (MavenArtifactFetcher HttpURLConnection IOException / HTTP 429)")
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

    private lateinit var context: Context
    private lateinit var roomDb: FlmsDatabase

    @Before
    fun setup() {
        context = ApplicationProvider.getApplicationContext()
        if (FirebaseApp.getApps(context).isEmpty()) {
            FirebaseApp.initializeApp(context)
        }
        roomDb = Room.inMemoryDatabaseBuilder(context, FlmsDatabase::class.java)
            .allowMainThreadQueries()
            .build()
    }

    @After
    fun tearDown() {
        roomDb.close()
    }

    @Test
    fun readAppNameFromContext_returnsFlms() {
        val appName = context.getString(R.string.app_name)
        assertEquals("FLMS", appName)
    }

    @Test
    fun offlineRoomQueue_persistsAndDeletesLeadDrafts() = runBlocking {
        val dao = roomDb.offlineLeadDao()
        val entity = OfflineLeadEntity(
            localId = "offline_test_1",
            ownerId = "user_1",
            ownerName = "Test Officer",
            branchId = "br_mumbai_west",
            branchName = "Mumbai West",
            area = "Andheri East",
            dsaId = "DSA-102",
            customerName = "Apex Traders",
            mobile = "9876543210",
            panNumber = "ABCDE1234F",
            entityType = "Proprietorship",
            incorporationDate = "01-04-2020",
            premisesType = "Owned",
            businessLocation = "Metro",
            addressLine = "12 MG Road",
            pinCode = "400093",
            city = "Mumbai",
            state = "Maharashtra",
            district = "Mumbai Suburban",
            latitude = 19.1136,
            longitude = 72.8697,
            gpsAccuracyMeters = 8.5,
            gpsCapturedAt = "10:15 AM",
            productType = "Unsecured",
            productCategory = "MSME Finance",
            product = "Business Loan",
            productCode = "BL",
            purpose = "Working Capital",
            subPurpose = "Inventory Purchase",
            loanAmount = 1_500_000L,
            kycConsentGiven = true,
            serializedDocsJson = "[]",
            createdAtMillis = System.currentTimeMillis()
        )
        dao.upsert(entity)
        val stored = dao.getByOwner("user_1")
        assertEquals(1, stored.size)
        assertEquals("Apex Traders", stored.first().customerName)

        dao.deleteById("offline_test_1")
        assertTrue(dao.getByOwner("user_1").isEmpty())
    }

    @Test
    fun roomPendingFormsAndSyncState_persistPendingBeforeSync() = runBlocking {
        val pendingDao = roomDb.pendingFormDao()
        val offlineDao = roomDb.offlineLeadDao()

        val draft = PendingFormEntity(
            pendingId = "pending_room_1",
            ownerId = "user_1",
            formStatus = "PENDING",
            currentStep = 2,
            customerName = "Sunrise Logistics",
            mobile = "9876500001",
            dsaId = "",
            panNumber = "",
            entityType = "Proprietorship",
            incorporationDate = "",
            premisesType = "Owned",
            businessLocation = "Metro",
            branchId = "br_mumbai_west",
            branchName = "Mumbai West",
            area = "Andheri East",
            addressLine = "Plot 10",
            pinCode = "400093",
            city = "Mumbai",
            state = "Maharashtra",
            district = "Mumbai Suburban",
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
            createdAtMillis = 1000L,
            updatedAtMillis = 1000L
        )
        pendingDao.upsert(draft)
        assertEquals(1, pendingDao.observePendingCount("user_1").first())

        val queued = OfflineLeadEntity(
            localId = "offline_room_1",
            pendingFormId = "pending_room_1",
            ownerId = "user_1",
            ownerName = "Test Officer",
            branchId = "br_mumbai_west",
            branchName = "Mumbai West",
            area = "Andheri East",
            dsaId = "",
            customerName = "Sunrise Logistics",
            mobile = "9876500001",
            panNumber = "",
            entityType = "Proprietorship",
            incorporationDate = "",
            premisesType = "Owned",
            businessLocation = "Metro",
            addressLine = "Plot 10",
            pinCode = "400093",
            city = "Mumbai",
            state = "Maharashtra",
            district = "Mumbai Suburban",
            latitude = null,
            longitude = null,
            gpsAccuracyMeters = null,
            gpsCapturedAt = null,
            productType = "Unsecured",
            productCategory = "SME",
            product = "Business Loan",
            productCode = "BL",
            purpose = "Working Capital",
            subPurpose = "Inventory",
            loanAmount = 500_000L,
            kycConsentGiven = false,
            serializedDocsJson = "[]",
            syncStatus = "PENDING_SYNC",
            createdAtMillis = 2000L
        )
        offlineDao.upsert(queued)
        offlineDao.updateSyncState("offline_room_1", "SYNC_FAILED", "Network timeout")
        val loaded = offlineDao.getByOwner("user_1").first()
        assertEquals("SYNC_FAILED", loaded.syncStatus)
        assertEquals("Network timeout", loaded.lastSyncError)
        assertEquals("pending_room_1", loaded.pendingFormId)
        val byId = offlineDao.getById("offline_room_1")
        assertNotNull(byId)
        assertEquals("Sunrise Logistics", byId?.customerName)
        assertEquals("SYNC_FAILED", byId?.syncStatus)
    }

    @Test
    fun addLeadViewModel_validatesAndRetainsStateAcrossSteps() {
        val repo = FlmsRepository(
            db = FirebaseFirestore.getInstance(context.getString(R.string.firestore_database_id)),
            offlineLeadDao = roomDb.offlineLeadDao(),
            connectivityObserver = ConnectivityObserver(context),
            auth = FirebaseAuth.getInstance(),
            pendingFormDao = roomDb.pendingFormDao()
        )
        val vm = AddLeadViewModel(repo, currentUserId = "user_1")

        // Step 1 fails when empty
        assertFalse(vm.validateAndAdvanceFromStep1())
        assertNotNull(vm.formState.value.errorMessage)

        // Fill Step 1 and advance
        vm.updateCustomerName("Meera Enterprises")
        vm.updateMobile("9876543210")
        vm.updateDsaId("DSA-55")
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
        assertEquals("9876543210", vm.formState.value.mobile)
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

        // Attach camera-only doc draft check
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
        assertEquals(1, vm.formState.value.documents.size)
    }
}
