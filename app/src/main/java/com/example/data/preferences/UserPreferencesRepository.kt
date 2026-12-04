/*
 * File: UserPreferencesRepository.kt
 * Application: FLMS Android App
 * Module: Device Local Preferences (DataStore)
 * Purpose: Persists non-secret theme, notification, biometric toggle, last work email,
 *          and device-paired Login ID -> Work Email mapping without storing any passwords.
 */

package com.example.data.preferences

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import org.json.JSONObject

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "flms_user_prefs")

class UserPreferencesRepository(private val context: Context) {
    private object Keys {
        val DARK_THEME = booleanPreferencesKey("dark_theme")
        val BIOMETRIC_UNLOCK = booleanPreferencesKey("biometric_unlock")
        val NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
        val LAST_WORK_EMAIL = stringPreferencesKey("last_work_email")
        val LAST_LOGIN_ID = stringPreferencesKey("last_login_id")
        val PAIRED_LOGIN_MAP = stringPreferencesKey("paired_login_map_json")
        val BIOMETRIC_CIPHERTEXT = stringPreferencesKey("biometric_cred_ciphertext_b64")
        val BIOMETRIC_IV = stringPreferencesKey("biometric_cred_iv_b64")
        val LAST_SYNC_MILLIS = longPreferencesKey("last_sync_millis")
    }

    val darkTheme: Flow<Boolean> = context.dataStore.data.map { it[Keys.DARK_THEME] ?: false }
    val biometricUnlock: Flow<Boolean> = context.dataStore.data.map { it[Keys.BIOMETRIC_UNLOCK] ?: false }
    val notificationsEnabled: Flow<Boolean> = context.dataStore.data.map { it[Keys.NOTIFICATIONS_ENABLED] ?: true }
    val lastWorkEmail: Flow<String> = context.dataStore.data.map { it[Keys.LAST_WORK_EMAIL] ?: "" }
    val lastLoginId: Flow<String> = context.dataStore.data.map { it[Keys.LAST_LOGIN_ID] ?: "" }
    val hasBiometricEnvelope: Flow<Boolean> = context.dataStore.data.map {
        !it[Keys.BIOMETRIC_CIPHERTEXT].isNullOrBlank() && !it[Keys.BIOMETRIC_IV].isNullOrBlank()
    }
    val lastSyncMillis: Flow<Long> = context.dataStore.data.map { it[Keys.LAST_SYNC_MILLIS] ?: 0L }

    suspend fun setLastSyncMillis(millis: Long) {
        context.dataStore.edit { it[Keys.LAST_SYNC_MILLIS] = millis }
    }

    suspend fun setDarkTheme(enabled: Boolean) {
        context.dataStore.edit { it[Keys.DARK_THEME] = enabled }
    }

    suspend fun setBiometricUnlock(enabled: Boolean) {
        context.dataStore.edit {
            it[Keys.BIOMETRIC_UNLOCK] = enabled
            if (!enabled) {
                it.remove(Keys.BIOMETRIC_CIPHERTEXT)
                it.remove(Keys.BIOMETRIC_IV)
            }
        }
    }

    suspend fun setNotificationsEnabled(enabled: Boolean) {
        context.dataStore.edit { it[Keys.NOTIFICATIONS_ENABLED] = enabled }
    }

    suspend fun setLastWorkEmail(email: String) {
        context.dataStore.edit { it[Keys.LAST_WORK_EMAIL] = email.trim().lowercase() }
    }

    suspend fun setLastLoginId(loginId: String) {
        context.dataStore.edit { it[Keys.LAST_LOGIN_ID] = loginId.trim().lowercase() }
    }

    /** Stores ONLY hardware-KeyStore AES-GCM encrypted bytes + IV (never plaintext). */
    suspend fun saveEncryptedBiometricEnvelope(ciphertextB64: String, ivB64: String) {
        context.dataStore.edit {
            it[Keys.BIOMETRIC_CIPHERTEXT] = ciphertextB64
            it[Keys.BIOMETRIC_IV] = ivB64
            it[Keys.BIOMETRIC_UNLOCK] = true
        }
    }

    suspend fun getEncryptedBiometricEnvelope(): Pair<String, String>? {
        val prefs = context.dataStore.data.first()
        val cipherB64 = prefs[Keys.BIOMETRIC_CIPHERTEXT] ?: return null
        val ivB64 = prefs[Keys.BIOMETRIC_IV] ?: return null
        if (cipherB64.isBlank() || ivB64.isBlank()) return null
        return cipherB64 to ivB64
    }

    suspend fun clearBiometricEnvelope() {
        context.dataStore.edit {
            it.remove(Keys.BIOMETRIC_CIPHERTEXT)
            it.remove(Keys.BIOMETRIC_IV)
        }
    }

    /** Records a device-local (loginId -> corporateEmail) pairing strictly after verified auth. */
    suspend fun rememberPairedLogin(loginId: String, email: String) {
        val normId = loginId.trim().lowercase()
        val normEmail = email.trim().lowercase()
        if (normId.isBlank() || normEmail.isBlank()) return
        context.dataStore.edit { prefs ->
            val obj = runCatching { JSONObject(prefs[Keys.PAIRED_LOGIN_MAP] ?: "{}") }.getOrElse { JSONObject() }
            obj.put(normId, normEmail)
            prefs[Keys.PAIRED_LOGIN_MAP] = obj.toString()
            prefs[Keys.LAST_LOGIN_ID] = normId
            prefs[Keys.LAST_WORK_EMAIL] = normEmail
        }
    }

    suspend fun resolvePairedEmailForLoginId(loginId: String): String? {
        val normId = loginId.trim().lowercase()
        if (normId.isBlank()) return null
        val json = context.dataStore.data.first()[Keys.PAIRED_LOGIN_MAP] ?: return null
        return runCatching { JSONObject(json).optString(normId).takeIf { it.isNotBlank() } }.getOrNull()
    }
}
