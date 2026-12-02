package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.example.auth.AuthHelper
import com.example.auth.BiometricReadiness
import com.example.data.preferences.UserPreferencesRepository
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.theme.LocalFlmsColors
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    biometricPreferenceEnabled: Boolean,
    hasBiometricEnvelope: Boolean = false,
    timedOutByInactivity: Boolean = false,
    savedWorkEmail: String,
    savedLoginId: String = "",
    preferences: UserPreferencesRepository,
    onAuthSuccess: (emailHint: String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current
    val biometricReadiness = remember(context) { AuthHelper.inspectBiometricReadiness(context) }

    var identifier by rememberSaveable { mutableStateOf(savedLoginId.ifBlank { savedWorkEmail }) }
    var password by rememberSaveable { mutableStateOf("") }
    var passwordVisible by rememberSaveable { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var showForgotDialog by remember { mutableStateOf(false) }

    LaunchedEffect(savedLoginId, savedWorkEmail) {
        if (identifier.isBlank()) {
            val hint = savedLoginId.ifBlank { savedWorkEmail }
            if (hint.isNotBlank()) identifier = hint
        }
    }

    fun launchPasswordSignIn() {
        isLoading = true
        errorMessage = null
        scope.launch {
            val result = AuthHelper.signInWithIdentifierAndPassword(
                context = context,
                identifier = identifier,
                password = password,
                preferences = preferences
            )
            isLoading = false
            result.onSuccess { resolvedEmail ->
                onAuthSuccess(resolvedEmail)
            }.onFailure { err ->
                errorMessage = err.localizedMessage ?: "Sign in failed"
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .imePadding()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(bottomStart = 32.dp, bottomEnd = 32.dp))
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(semantic.headerStart, semantic.headerEnd)
                        )
                    )
                    .statusBarsPadding()
                    .padding(horizontal = 24.dp, vertical = 28.dp)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 36.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(semantic.headerGlass),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "F",
                            style = MaterialTheme.typography.headlineSmall,
                            color = semantic.onHeader,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(modifier = Modifier.height(20.dp))
                    Text(
                        text = "Welcome back",
                        style = MaterialTheme.typography.displaySmall,
                        color = semantic.onHeader
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "FLMS · Field Lead Management System",
                        style = MaterialTheme.typography.bodyLarge,
                        color = semantic.onHeaderMuted
                    )
                }
            }

            FlmsCard(
                modifier = Modifier
                    .widthIn(max = 520.dp)
                    .padding(horizontal = 20.dp)
                    .offset(y = (-34).dp),
                cornerRadius = 24.dp
            ) {
                Column(modifier = Modifier.padding(4.dp)) {
                    FlmsLabeledTextField(
                        label = "FLMS Login ID or Auth Email",
                        value = identifier,
                        onValueChange = {
                            identifier = it
                            errorMessage = null
                        },
                        placeholder = "emp_rahul or name@company.com",
                        testTag = "login_email_input",
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Email,
                            imeAction = ImeAction.Next
                        )
                    )

                    Spacer(modifier = Modifier.height(16.dp))

                    FlmsLabeledTextField(
                        label = "Password",
                        value = password,
                        onValueChange = {
                            password = it
                            errorMessage = null
                        },
                        placeholder = "Enter password",
                        testTag = "login_password_input",
                        visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Password,
                            imeAction = ImeAction.Done
                        ),
                        keyboardActions = KeyboardActions(
                            onDone = { launchPasswordSignIn() }
                        ),
                        trailingIcon = {
                            IconButton(onClick = { passwordVisible = !passwordVisible }) {
                                Icon(
                                    imageVector = if (passwordVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = if (passwordVisible) "Hide password" else "Show password"
                                )
                            }
                        }
                    )

                    Spacer(modifier = Modifier.height(8.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End
                    ) {
                        TextButton(
                            onClick = { showForgotDialog = true },
                            modifier = Modifier.testTag("forgot_password_button")
                        ) {
                            Text(
                                text = "Request password reset",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.primary,
                                textDecoration = TextDecoration.Underline
                            )
                        }
                    }

                    if (timedOutByInactivity && errorMessage == null) {
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 12.dp)
                                .testTag("inactivity_timeout_banner"),
                            color = semantic.warningBg,
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text(
                                text = "Signed out automatically after 5 minutes of inactivity to protect enterprise lending data.",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.warningFg,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }

                    if (errorMessage != null) {
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 12.dp),
                            color = semantic.dangerBg,
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text(
                                text = errorMessage.orEmpty(),
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.dangerFg,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(4.dp))

                    if (isLoading) {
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
                            text = "Sign in",
                            onClick = { launchPasswordSignIn() },
                            modifier = Modifier.fillMaxWidth(),
                            testTag = "sign_in_button"
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    FlmsOutlinedButton(
                        text = if (hasBiometricEnvelope) "Sign in with biometrics" else "Biometric unlock",
                        onClick = {
                            if (biometricReadiness is BiometricReadiness.Unavailable) {
                                errorMessage = biometricReadiness.reason
                                return@FlmsOutlinedButton
                            }
                            errorMessage = null
                            AuthHelper.authenticateWithBiometrics(
                                context = context,
                                preferences = preferences,
                                scope = scope,
                                title = "Biometric Login · FLMS",
                                subtitle = if (hasBiometricEnvelope) {
                                    "Verify biometrics to unseal hardware-encrypted credentials"
                                } else {
                                    "Sign in with password first to enroll biometrics in Profile"
                                },
                                onPasswordSignInSucceeded = { resolvedEmail ->
                                    onAuthSuccess(resolvedEmail)
                                },
                                onError = { msg ->
                                    isLoading = false
                                    errorMessage = msg
                                }
                            )
                        },
                        modifier = Modifier.fillMaxWidth(),
                        testTag = "biometric_unlock_button",
                        icon = Icons.Outlined.Shield,
                        contentColor = MaterialTheme.colorScheme.onSurface
                    )

                    Spacer(modifier = Modifier.height(8.dp))
                    val bioStatusText = when (biometricReadiness) {
                        BiometricReadiness.StrongHardwareReady ->
                            if (hasBiometricEnvelope) {
                                "Hardware AES-GCM biometric credential sealed on this device."
                            } else if (biometricPreferenceEnabled) {
                                "Hardware KeyStore biometric unlock is active on this device."
                            } else {
                                "Hardware biometrics ready (enroll inside Profile after sign-in)."
                            }
                        BiometricReadiness.DeviceCredentialReady ->
                            "Sign in with Login ID & password (hardware Strong Biometrics required to seal credentials)."
                        is BiometricReadiness.Unavailable ->
                            biometricReadiness.reason
                    }
                    Text(
                        text = bioStatusText,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            Spacer(modifier = Modifier.weight(1f))

            Text(
                text = "Enterprise staff accounts are provisioned by an FLMS Administrator. Public self-registration is disabled.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .padding(horizontal = 24.dp, vertical = 20.dp)
                    .navigationBarsPadding()
            )
        }
    }

    if (showForgotDialog) {
        var resetIdentifier by rememberSaveable { mutableStateOf(identifier) }
        var employeeName by rememberSaveable { mutableStateOf("") }
        var contactNote by rememberSaveable { mutableStateOf("") }
        var resetSending by remember { mutableStateOf(false) }
        var resetFeedback by remember { mutableStateOf<String?>(null) }
        var resetError by remember { mutableStateOf<String?>(null) }

        AlertDialog(
            onDismissRequest = { if (!resetSending) showForgotDialog = false },
            title = { Text("Request Password Reset") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Submit a reset request to your FLMS Administrator. Your Admin will verify and issue a new temporary password.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    FlmsLabeledTextField(
                        label = "FLMS Login ID or Auth Email",
                        value = resetIdentifier,
                        onValueChange = {
                            resetIdentifier = it
                            resetError = null
                            resetFeedback = null
                        },
                        placeholder = "emp_rahul",
                        testTag = "forgot_password_email_input"
                    )
                    FlmsLabeledTextField(
                        label = "Full Name (optional)",
                        value = employeeName,
                        onValueChange = { employeeName = it },
                        placeholder = "Rahul Sharma",
                        testTag = "forgot_password_name_input"
                    )
                    FlmsLabeledTextField(
                        label = "Callback Mobile / Note (optional)",
                        value = contactNote,
                        onValueChange = { contactNote = it },
                        placeholder = "Ext / mobile or branch note",
                        testTag = "forgot_password_note_input"
                    )
                    if (resetError != null) {
                        Text(
                            text = resetError.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                    if (resetFeedback != null) {
                        Text(
                            text = resetFeedback.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = semantic.successFg
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !resetSending,
                    onClick = {
                        resetSending = true
                        resetError = null
                        resetFeedback = null
                        scope.launch {
                            val res = AuthHelper.submitPasswordResetRequest(
                                context = context,
                                loginIdOrEmail = resetIdentifier,
                                employeeName = employeeName,
                                contactNote = contactNote
                            )
                            resetSending = false
                            res.onSuccess {
                                resetFeedback = "Reset request sent to Admin Control Panel. Contact your Administrator for your temporary password."
                            }.onFailure { err ->
                                resetError = err.localizedMessage ?: "Unable to submit reset request."
                            }
                        }
                    },
                    modifier = Modifier.testTag("forgot_password_submit_button")
                ) {
                    Text(if (resetSending) "Submitting..." else "Submit Request", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(enabled = !resetSending, onClick = { showForgotDialog = false }) {
                    Text("Close")
                }
            }
        )
    }
}
