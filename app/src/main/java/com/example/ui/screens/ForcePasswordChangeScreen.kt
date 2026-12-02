package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.LockReset
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.example.auth.AuthHelper
import com.example.data.preferences.UserPreferencesRepository
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.theme.LocalFlmsColors
import kotlinx.coroutines.launch

@Composable
fun ForcePasswordChangeScreen(
    employeeName: String,
    loginId: String,
    isTempPasswordExpired: Boolean,
    preferences: UserPreferencesRepository,
    onCompleted: () -> Unit,
    onSignOut: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current

    var currentPassword by rememberSaveable { mutableStateOf("") }
    var newPassword by rememberSaveable { mutableStateOf("") }
    var confirmPassword by rememberSaveable { mutableStateOf("") }
    var showPasswords by rememberSaveable { mutableStateOf(false) }
    var submitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val pwVisual = if (showPasswords) VisualTransformation.None else PasswordVisualTransformation()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .imePadding()
            .verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(bottomStart = 28.dp, bottomEnd = 28.dp))
                .background(Brush.verticalGradient(listOf(semantic.headerStart, semantic.headerEnd)))
                .statusBarsPadding()
                .padding(horizontal = 24.dp, vertical = 24.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(semantic.headerGlass),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.LockReset,
                        contentDescription = "Password rotation required",
                        tint = semantic.onHeader
                    )
                }
                Text(
                    text = "Set Permanent Password",
                    style = MaterialTheme.typography.headlineSmall,
                    color = semantic.onHeader,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = if (loginId.isNotBlank()) {
                        "${employeeName.ifBlank { "Staff Member" }} · ID: $loginId"
                    } else {
                        employeeName.ifBlank { "FLMS Enterprise Staff" }
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = semantic.onHeaderMuted
                )
            }
        }

        Spacer(modifier = Modifier.height(18.dp))

        FlmsCard(
            modifier = Modifier
                .widthIn(max = 520.dp)
                .padding(horizontal = 18.dp)
                .testTag("force_password_change_screen"),
            cornerRadius = 22.dp
        ) {
            if (isTempPasswordExpired) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = semantic.dangerBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "Your Admin-issued temporary password has expired. Set a strong new password now or sign out and request a fresh temporary password from your Administrator.",
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg,
                        modifier = Modifier.padding(12.dp)
                    )
                }
                Spacer(modifier = Modifier.height(12.dp))
            } else {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = semantic.warningBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "First-login security check: you must replace your temporary password before accessing FLMS customer leads and KYC data.",
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.warningFg,
                        modifier = Modifier.padding(12.dp)
                    )
                }
                Spacer(modifier = Modifier.height(12.dp))
            }

            FlmsLabeledTextField(
                label = "Current temporary password (if prompted by security check)",
                value = currentPassword,
                onValueChange = {
                    currentPassword = it
                    errorMessage = null
                },
                placeholder = "Optional unless session is older",
                visualTransformation = pwVisual,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                testTag = "force_pw_current_input"
            )
            Spacer(modifier = Modifier.height(12.dp))

            FlmsLabeledTextField(
                label = "New permanent password",
                value = newPassword,
                onValueChange = {
                    newPassword = it
                    errorMessage = null
                },
                placeholder = "Min 8 chars, upper, lower, digit, symbol",
                visualTransformation = pwVisual,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                trailingIcon = {
                    IconButton(onClick = { showPasswords = !showPasswords }) {
                        Icon(
                            imageVector = if (showPasswords) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (showPasswords) "Hide password" else "Show password"
                        )
                    }
                },
                testTag = "force_pw_new_input"
            )
            Spacer(modifier = Modifier.height(12.dp))

            FlmsLabeledTextField(
                label = "Confirm new password",
                value = confirmPassword,
                onValueChange = {
                    confirmPassword = it
                    errorMessage = null
                },
                placeholder = "Re-enter new password",
                visualTransformation = pwVisual,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                testTag = "force_pw_confirm_input"
            )

            if (errorMessage != null) {
                Spacer(modifier = Modifier.height(10.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = semantic.dangerBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = errorMessage.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(16.dp))

            if (submitting) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(28.dp))
                }
            } else {
                FlmsPrimaryButton(
                    text = "Update Password & Continue",
                    onClick = {
                        submitting = true
                        errorMessage = null
                        scope.launch {
                            val res = AuthHelper.completeForcedPasswordChange(
                                context = context,
                                preferences = preferences,
                                newPassword = newPassword,
                                confirmPassword = confirmPassword,
                                currentPasswordForReauth = currentPassword
                            )
                            submitting = false
                            res.onSuccess {
                                onCompleted()
                            }.onFailure { err ->
                                errorMessage = err.localizedMessage ?: "Failed to update password."
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    testTag = "force_pw_submit_button"
                )
            }

            Spacer(modifier = Modifier.height(8.dp))
            TextButton(
                enabled = !submitting,
                onClick = onSignOut,
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .testTag("force_pw_sign_out_button")
            ) {
                Text("Sign Out", color = MaterialTheme.colorScheme.error)
            }
        }

        Spacer(modifier = Modifier.height(24.dp).navigationBarsPadding())
    }
}
