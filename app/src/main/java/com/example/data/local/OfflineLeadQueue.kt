package com.example.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "offline_leads")
data class OfflineLeadEntity(
    @PrimaryKey val localId: String,
    val ownerId: String,
    val ownerName: String,
    val branchId: String,
    val branchName: String,
    val area: String,
    val dsaId: String,
    val customerName: String,
    val mobile: String,
    val panNumber: String,
    val entityType: String,
    val incorporationDate: String,
    val premisesType: String,
    val businessLocation: String,
    val addressLine: String,
    val pinCode: String,
    val city: String,
    val state: String,
    val district: String,
    val latitude: Double?,
    val longitude: Double?,
    val gpsAccuracyMeters: Double?,
    val gpsCapturedAt: String?,
    val productType: String,
    val productCategory: String,
    val product: String,
    val productCode: String,
    val purpose: String,
    val subPurpose: String,
    val loanAmount: Long,
    val kycConsentGiven: Boolean,
    val serializedDocsJson: String,
    val createdAtMillis: Long,
    val syncStatus: String = "PENDING_SYNC",
    val pendingFormId: String? = null,
    val lastSyncError: String? = null
)

@Entity(tableName = "pending_forms")
data class PendingFormEntity(
    @PrimaryKey val pendingId: String,
    val ownerId: String,
    val currentStep: Int,
    val customerName: String,
    val mobile: String,
    val dsaId: String,
    val panNumber: String,
    val entityType: String,
    val incorporationDate: String,
    val premisesType: String,
    val businessLocation: String,
    val branchId: String,
    val branchName: String,
    val area: String,
    val addressLine: String,
    val pinCode: String,
    val city: String,
    val state: String,
    val district: String,
    val latitude: Double?,
    val longitude: Double?,
    val gpsAccuracyMeters: Double?,
    val gpsCapturedAt: String?,
    val productType: String,
    val productCategory: String,
    val product: String,
    val productCode: String,
    val purpose: String,
    val subPurpose: String,
    val loanAmountInput: String,
    val kycConsentGiven: Boolean,
    val serializedDocsJson: String,
    val updatedAtMillis: Long,
    val formStatus: String = "PENDING",
    val createdAtMillis: Long = System.currentTimeMillis()
)

@Dao
interface OfflineLeadDao {
    @Query("SELECT * FROM offline_leads WHERE ownerId = :ownerId ORDER BY createdAtMillis DESC")
    fun observeByOwner(ownerId: String): Flow<List<OfflineLeadEntity>>

    @Query("SELECT * FROM offline_leads WHERE ownerId = :ownerId ORDER BY createdAtMillis ASC")
    suspend fun getByOwner(ownerId: String): List<OfflineLeadEntity>

    @Query("SELECT * FROM offline_leads WHERE localId = :localId LIMIT 1")
    suspend fun getById(localId: String): OfflineLeadEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: OfflineLeadEntity)

    @Query("UPDATE offline_leads SET syncStatus = :syncStatus, lastSyncError = :error WHERE localId = :localId")
    suspend fun updateSyncState(localId: String, syncStatus: String, error: String?)

    @Query("DELETE FROM offline_leads WHERE localId = :localId")
    suspend fun deleteById(localId: String)
}

@Dao
interface PendingFormDao {
    @Query("SELECT * FROM pending_forms WHERE ownerId = :ownerId AND formStatus = 'PENDING' ORDER BY updatedAtMillis DESC")
    fun observeByOwner(ownerId: String): Flow<List<PendingFormEntity>>

    @Query("SELECT COUNT(*) FROM pending_forms WHERE ownerId = :ownerId AND formStatus = 'PENDING'")
    fun observePendingCount(ownerId: String): Flow<Int>

    @Query("SELECT * FROM pending_forms WHERE pendingId = :pendingId LIMIT 1")
    suspend fun getById(pendingId: String): PendingFormEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: PendingFormEntity)

    @Query("DELETE FROM pending_forms WHERE pendingId = :pendingId")
    suspend fun deleteById(pendingId: String)
}

@Database(
    entities = [OfflineLeadEntity::class, PendingFormEntity::class],
    version = 3,
    exportSchema = false
)
abstract class FlmsDatabase : RoomDatabase() {
    abstract fun offlineLeadDao(): OfflineLeadDao
    abstract fun pendingFormDao(): PendingFormDao

    companion object {
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS pending_forms (
                        pendingId TEXT NOT NULL PRIMARY KEY,
                        ownerId TEXT NOT NULL,
                        currentStep INTEGER NOT NULL,
                        customerName TEXT NOT NULL,
                        mobile TEXT NOT NULL,
                        dsaId TEXT NOT NULL,
                        panNumber TEXT NOT NULL,
                        entityType TEXT NOT NULL,
                        incorporationDate TEXT NOT NULL,
                        premisesType TEXT NOT NULL,
                        businessLocation TEXT NOT NULL,
                        branchId TEXT NOT NULL,
                        branchName TEXT NOT NULL,
                        area TEXT NOT NULL,
                        addressLine TEXT NOT NULL,
                        pinCode TEXT NOT NULL,
                        city TEXT NOT NULL,
                        state TEXT NOT NULL,
                        district TEXT NOT NULL,
                        latitude REAL,
                        longitude REAL,
                        gpsAccuracyMeters REAL,
                        gpsCapturedAt TEXT,
                        productType TEXT NOT NULL,
                        productCategory TEXT NOT NULL,
                        product TEXT NOT NULL,
                        productCode TEXT NOT NULL,
                        purpose TEXT NOT NULL,
                        subPurpose TEXT NOT NULL,
                        loanAmountInput TEXT NOT NULL,
                        kycConsentGiven INTEGER NOT NULL,
                        serializedDocsJson TEXT NOT NULL,
                        updatedAtMillis INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE pending_forms ADD COLUMN formStatus TEXT NOT NULL DEFAULT 'PENDING'")
                db.execSQL("ALTER TABLE pending_forms ADD COLUMN createdAtMillis INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE offline_leads ADD COLUMN syncStatus TEXT NOT NULL DEFAULT 'PENDING_SYNC'")
                db.execSQL("ALTER TABLE offline_leads ADD COLUMN pendingFormId TEXT")
                db.execSQL("ALTER TABLE offline_leads ADD COLUMN lastSyncError TEXT")
            }
        }

        @Volatile
        private var INSTANCE: FlmsDatabase? = null

        fun getInstance(context: Context): FlmsDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    FlmsDatabase::class.java,
                    "flms_offline_db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
