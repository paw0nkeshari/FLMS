package com.example

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.credentials.CredentialManager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.example.auth.AuthHelper
import com.example.data.local.FlmsDatabase
import com.example.data.network.ConnectivityObserver
import com.example.data.preferences.UserPreferencesRepository
import com.example.data.repository.FlmsAdminRepository
import com.example.data.repository.FlmsFieldOpsRepository
import com.example.data.repository.FlmsRepository
import com.example.ui.navigation.FlmsAuthenticatedShell
import com.example.ui.screens.LoginScreen
import com.example.ui.theme.FlmsTheme
import com.example.util.FlmsNotificationHelper
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.auth
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val appContext = applicationContext
        FlmsNotificationHelper.ensureChannels(appContext)
        val preferences = UserPreferencesRepository(appContext)
        val offlineDatabase = FlmsDatabase.getInstance(appContext)
        val connectivityObserver = ConnectivityObserver(appContext)
        val repository = FlmsRepository(
            context = appContext,
            offlineLeadDao = offlineDatabase.offlineLeadDao(),
            pendingFormDao = offlineDatabase.pendingFormDao(),
            connectivityObserver = connectivityObserver
        )
        val fieldOpsRepository = FlmsFieldOpsRepository(appContext)
        val adminRepository = FlmsAdminRepository(appContext)
        val credentialManager = CredentialManager.create(this)

        setContent {
            val darkThemeEnabled by preferences.darkTheme.collectAsStateWithLifecycle(initialValue = false)
            val biometricEnabled by preferences.biometricUnlock.collectAsStateWithLifecycle(initialValue = false)
            val notificationsEnabled by preferences.notificationsEnabled.collectAsStateWithLifecycle(initialValue = true)
            val savedWorkEmail by preferences.lastWorkEmail.collectAsStateWithLifecycle(initialValue = "")

            val currentUser = rememberCurrentFirebaseUser()

            FlmsTheme(darkTheme = darkThemeEnabled) {
                if (currentUser == null) {
                    LoginScreen(
                        biometricPreferenceEnabled = biometricEnabled,
                        savedWorkEmail = savedWorkEmail,
                        onAuthSuccess = { emailHint ->
                            val resolved = emailHint.ifBlank { Firebase.auth.currentUser?.email.orEmpty() }
                            if (resolved.isNotBlank()) {
                                lifecycleScope.launch {
                                    preferences.setLastWorkEmail(resolved)
                                }
                            }
                        }
                    )
                } else {
                    key(currentUser.uid) {
                        FlmsAuthenticatedShell(
                            uid = currentUser.uid,
                            displayName = currentUser.displayName.orEmpty(),
                            email = currentUser.email.orEmpty(),
                            repository = repository,
                            fieldOpsRepository = fieldOpsRepository,
                            adminRepository = adminRepository,
                            preferences = preferences,
                            connectivityObserver = connectivityObserver,
                            biometricEnabled = biometricEnabled,
                            notificationsEnabled = notificationsEnabled,
                            darkThemeEnabled = darkThemeEnabled,
                            onSignOut = {
                                AuthHelper.signOut(
                                    credentialManager = credentialManager,
                                    scope = lifecycleScope
                                )
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun rememberCurrentFirebaseUser(): FirebaseUser? {
    val auth = remember { Firebase.auth }
    var user by remember { mutableStateOf(auth.currentUser) }

    DisposableEffect(auth) {
        val listener = FirebaseAuth.AuthStateListener { firebaseAuth ->
            user = firebaseAuth.currentUser
        }
        auth.addAuthStateListener(listener)
        onDispose {
            auth.removeAuthStateListener(listener)
        }
    }
    return user
}
