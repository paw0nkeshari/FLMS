package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.example.auth.AuthHelper
import com.example.auth.BiometricReadiness
import com.example.data.firebase.FlmsErrorMapper
import com.example.data.model.BranchConfig
import com.example.data.model.EmployeeProfile
import com.example.data.model.FieldTask
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.UiState
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsProfileAvatar
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import com.example.util.MediaFileHelper
import kotlinx.coroutines.launch
import java.io.File

@Composable
fun ProfileScreen(
    profileState: UiState<EmployeeProfile?>,
    fallbackDisplayName: String = "",
    branches: List<BranchConfig> = emptyList(),
    leadsState: UiState<List<Lead>>,
    tasksState: UiState<List<FieldTask>>,
    biometricEnabled: Boolean,
    notificationsEnabled: Boolean,
    darkThemeEnabled: Boolean,
    onUpdatePreferences: (biometric: Boolean, notifications: Boolean, darkTheme: Boolean) -> Unit,
    onUpdateProfileDetails: (
        name: String,
        mobile: String,
        designation: String,
        branchId: String,
        branchName: String,
        reportsTo: String,
        monthlyTarget: Long,
        onSuccess: () -> Unit
    ) -> Unit,
    onUpdateProfilePhoto: (photoBase64: String, photoLocalPath: String) -> Unit,
    onChangePassword: suspend (currentPassword: String, newPassword: String, confirmPassword: String) -> Result<Unit> = { _, _, _ ->
        Result.failure(UnsupportedOperationException("Password update unavailable"))
    },
    onEnrollBiometricLogin: (currentPassword: String, onDone: (Result<Unit>) -> Unit) -> Unit = { _, cb ->
        cb(Result.failure(UnsupportedOperationException("Biometric enrollment unavailable")))
    },
    onSignOut: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current
    val biometricReadiness = remember(context) { AuthHelper.inspectBiometricReadiness(context) }
    val profile = (profileState as? UiState.Success)?.data
    val leads = (leadsState as? UiState.Success)?.data.orEmpty()
    val tasks = (tasksState as? UiState.Success)?.data.orEmpty()

    val resolvedName = profile?.name?.ifBlank { fallbackDisplayName }?.ifBlank { "Relationship Manager" }
        ?: fallbackDisplayName.ifBlank { "Relationship Manager" }

    val followUpsCount = tasks.count { !it.completed } + leads.count { it.nextFollowUpLabel.isNotBlank() }
    val approvedCount = leads.count {
        LeadStatus.fromCode(it.status) == LeadStatus.APPROVED || it.isDisbursed
    }

    var showChangePasswordDialog by remember { mutableStateOf(false) }
    var showEnrollBiometricDialog by remember { mutableStateOf(false) }
    var showEditProfileDialog by remember { mutableStateOf(false) }
    var showPhotoSourceDialog by remember { mutableStateOf(false) }
    var photoErrorMessage by remember { mutableStateOf<String?>(null) }

    var pendingCameraFile by remember { mutableStateOf<File?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        onUpdatePreferences(biometricEnabled, granted, darkThemeEnabled)
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            MediaFileHelper.processProfilePhoto(context, uri)
                .onSuccess { (localPath, base64) ->
                    photoErrorMessage = null
                    onUpdateProfilePhoto(base64, localPath)
                }
                .onFailure { err ->
                    photoErrorMessage = FlmsErrorMapper.toUserMessage(err, "Could not process selected photo")
                }
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        val uri = pendingCameraUri
        if (success && uri != null) {
            MediaFileHelper.processProfilePhoto(context, uri)
                .onSuccess { (localPath, base64) ->
                    pendingCameraFile?.delete()
                    photoErrorMessage = null
                    onUpdateProfilePhoto(base64, localPath)
                }
                .onFailure { err ->
                    photoErrorMessage = FlmsErrorMapper.toUserMessage(err, "Could not save captured photo")
                }
        }
        pendingCameraFile = null
        pendingCameraUri = null
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            val (file, uri) = MediaFileHelper.createProfilePhotoTarget(context)
            pendingCameraFile = file
            pendingCameraUri = uri
            cameraLauncher.launch(uri)
        } else {
            photoErrorMessage = "Camera permission is required to take a profile photo"
        }
    }

    fun launchProfileCamera() {
        val hasPerm = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (hasPerm) {
            val (file, uri) = MediaFileHelper.createProfilePhotoTarget(context)
            pendingCameraFile = file
            pendingCameraUri = uri
            cameraLauncher.launch(uri)
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    val hasProfilePhoto = profile?.photoBase64?.isNotBlank() == true || profile?.photoLocalPath?.isNotBlank() == true

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 110.dp)
    ) {
        item {
            FlmsHeaderContainer(bottomCornerRadius = 32.dp) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp, bottom = 26.dp)
                ) {
                    Surface(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .clip(RoundedCornerShape(50))
                            .clickable { showEditProfileDialog = true }
                            .testTag("edit_profile_header_button"),
                        shape = RoundedCornerShape(50),
                        color = semantic.headerGlass
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Edit,
                                contentDescription = "Edit profile",
                                tint = semantic.onHeader,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(modifier = Modifier.width(5.dp))
                            Text(
                                text = "Edit",
                                style = MaterialTheme.typography.labelMedium,
                                color = semantic.onHeader,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }

                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier
                                .size(86.dp)
                                .clickable { showPhotoSourceDialog = true }
                                .testTag("edit_profile_photo_button"),
                            contentAlignment = Alignment.Center
                        ) {
                            FlmsProfileAvatar(
                                name = resolvedName,
                                photoLocalPath = profile?.photoLocalPath.orEmpty(),
                                photoBase64 = profile?.photoBase64.orEmpty(),
                                size = 80.dp,
                                modifier = Modifier.border(2.5.dp, MaterialTheme.colorScheme.surface, CircleShape)
                            )
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(MaterialTheme.colorScheme.secondary)
                                    .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.CameraAlt,
                                    contentDescription = "Add or change profile photo",
                                    tint = MaterialTheme.colorScheme.onSecondary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = resolvedName,
                            style = MaterialTheme.typography.headlineSmall,
                            color = semantic.onHeader,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = "${profile?.designation?.ifBlank { "Relationship Manager" } ?: "Relationship Manager"} · ${profile?.role ?: "RM"}",
                            style = MaterialTheme.typography.bodyMedium,
                            color = semantic.onHeaderMuted
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = if (hasProfilePhoto) "Tap photo to change" else "Tap photo to add profile picture",
                            style = MaterialTheme.typography.labelSmall,
                            color = semantic.onHeaderMuted
                        )
                    }
                }
            }
        }

        // Overlapping 3-column stat row
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .offset(y = (-24).dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                ProfileStatBox(
                    value = leads.size.toString(),
                    label = "Leads",
                    modifier = Modifier.weight(1f)
                )
                ProfileStatBox(
                    value = followUpsCount.toString(),
                    label = "Follow-ups",
                    modifier = Modifier.weight(1f)
                )
                ProfileStatBox(
                    value = approvedCount.toString(),
                    label = "Approved",
                    modifier = Modifier.weight(1f)
                )
            }
        }

        if (photoErrorMessage != null) {
            item {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 10.dp),
                    shape = RoundedCornerShape(12.dp),
                    color = semantic.dangerBg
                ) {
                    Text(
                        text = photoErrorMessage.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }

        // Personal details card with Edit action
        item {
            FlmsCard(
                modifier = Modifier
                    .padding(horizontal = 16.dp)
                    .offset(y = (-10).dp),
                cornerRadius = 20.dp
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Personal details",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        fontWeight = FontWeight.Bold
                    )
                    TextButton(
                        onClick = { showEditProfileDialog = true },
                        modifier = Modifier.testTag("edit_profile_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Edit,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                            tint = MaterialTheme.colorScheme.secondary
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "Update profile",
                            color = MaterialTheme.colorScheme.secondary,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))

                ProfileDetailRow("Full name", resolvedName)
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow("Employee ID", profile?.employeeId?.ifBlank { "EMP-0142" } ?: "EMP-0142")
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow("FLMS Login ID", profile?.loginId?.ifBlank { "Not linked" } ?: "Not linked")
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow(
                    "Mobile",
                    if (profile?.mobile.isNullOrBlank()) "Not linked" else FlmsFormatters.maskMobile(profile.mobile)
                )
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow(
                    "Email",
                    profile?.contactEmail?.ifBlank { profile.email }?.ifBlank { "name@company.com" } ?: "name@company.com"
                )
                if (!profile?.department.isNullOrBlank()) {
                    HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                    ProfileDetailRow("Department", profile?.department.orEmpty())
                }
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow("Branch", profile?.branchName?.ifBlank { "Unassigned" } ?: "Unassigned")
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow("Reports to", profile?.reportsTo?.ifBlank { "Branch Manager" } ?: "Branch Manager")
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                ProfileDetailRow("Monthly target", "${profile?.monthlyTarget ?: 20L} leads")
            }
        }

        // Settings card
        item {
            FlmsCard(
                modifier = Modifier.padding(horizontal = 16.dp),
                cornerRadius = 20.dp
            ) {
                val biometricSubtitle = when (biometricReadiness) {
                    BiometricReadiness.StrongHardwareReady -> "Hardware KeyStore biometric unlock ready"
                    BiometricReadiness.DeviceCredentialReady -> "Device PIN / biometric fallback ready"
                    is BiometricReadiness.Unavailable -> biometricReadiness.reason
                }
                ProfileToggleRow(
                    icon = Icons.Outlined.Shield,
                    iconBg = semantic.infoBg,
                    iconFg = semantic.infoFg,
                    title = "Biometric unlock",
                    subtitle = biometricSubtitle,
                    checked = biometricEnabled,
                    onCheckedChange = { enabled ->
                        if (!enabled) {
                            onUpdatePreferences(false, notificationsEnabled, darkThemeEnabled)
                        } else if (biometricReadiness is BiometricReadiness.Unavailable) {
                            photoErrorMessage = biometricReadiness.reason
                        } else if (biometricReadiness is BiometricReadiness.StrongHardwareReady) {
                            showEnrollBiometricDialog = true
                        } else {
                            onUpdatePreferences(true, notificationsEnabled, darkThemeEnabled)
                        }
                    },
                    testTag = "toggle_biometric"
                )
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 6.dp))
                ProfileToggleRow(
                    icon = Icons.Outlined.Notifications,
                    iconBg = semantic.warningBg,
                    iconFg = semantic.warningFg,
                    title = "Notifications",
                    checked = notificationsEnabled,
                    onCheckedChange = { enabled ->
                        if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            val granted = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.POST_NOTIFICATIONS
                            ) == PackageManager.PERMISSION_GRANTED
                            if (granted) {
                                onUpdatePreferences(biometricEnabled, true, darkThemeEnabled)
                            } else {
                                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        } else {
                            onUpdatePreferences(biometricEnabled, enabled, darkThemeEnabled)
                        }
                    },
                    testTag = "toggle_notifications"
                )
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 6.dp))
                ProfileToggleRow(
                    icon = Icons.Outlined.DarkMode,
                    iconBg = semantic.skyBg,
                    iconFg = semantic.skyFg,
                    title = "Dark theme",
                    checked = darkThemeEnabled,
                    onCheckedChange = { enabled ->
                        onUpdatePreferences(biometricEnabled, notificationsEnabled, enabled)
                    },
                    testTag = "toggle_dark_theme"
                )
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 6.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { showChangePasswordDialog = true }
                        .testTag("change_password_row"),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(semantic.dangerBg),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Lock,
                            contentDescription = null,
                            tint = semantic.dangerFg,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Change password",
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Reauthenticate & rotate your FLMS password",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 6.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(semantic.infoBg),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Schedule,
                            contentDescription = null,
                            tint = semantic.infoFg,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Session security timeout",
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "5-min auto sign-out active (60s warning prompt)",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }

        // Sign out button
        item {
            Spacer(modifier = Modifier.height(14.dp))
            FlmsOutlinedButton(
                text = "Sign out",
                onClick = onSignOut,
                contentColor = semantic.dangerFg,
                borderColor = semantic.dangerBorder,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                testTag = "sign_out_button"
            )
        }
    }

    if (showPhotoSourceDialog) {
        AlertDialog(
            onDismissRequest = { showPhotoSourceDialog = false },
            title = { Text(if (hasProfilePhoto) "Update profile photo" else "Add profile photo") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    PhotoActionRow(
                        icon = Icons.Outlined.PhotoLibrary,
                        title = "Choose from gallery",
                        onClick = {
                            showPhotoSourceDialog = false
                            photoPickerLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        },
                        testTag = "profile_photo_gallery_option"
                    )
                    PhotoActionRow(
                        icon = Icons.Outlined.CameraAlt,
                        title = "Take camera photo",
                        onClick = {
                            showPhotoSourceDialog = false
                            launchProfileCamera()
                        },
                        testTag = "profile_photo_camera_option"
                    )
                    if (hasProfilePhoto) {
                        PhotoActionRow(
                            icon = Icons.Outlined.DeleteOutline,
                            title = "Remove current photo",
                            tint = semantic.dangerFg,
                            onClick = {
                                showPhotoSourceDialog = false
                                onUpdateProfilePhoto("", "")
                            },
                            testTag = "profile_photo_remove_option"
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showPhotoSourceDialog = false }) {
                    Text("Cancel")
                }
            }
        )
    }

    if (showEditProfileDialog) {
        val isAdminRole = profile?.role?.equals("ADMIN", ignoreCase = true) == true
        EditProfileDialog(
            initialName = resolvedName,
            initialMobile = profile?.mobile.orEmpty(),
            initialDesignation = profile?.designation?.ifBlank { "Relationship Manager" } ?: "Relationship Manager",
            initialBranchId = profile?.branchId.orEmpty(),
            initialBranchName = profile?.branchName?.ifBlank { "Unassigned" } ?: "Unassigned",
            initialReportsTo = profile?.reportsTo?.ifBlank { "Branch Manager" } ?: "Branch Manager",
            initialMonthlyTarget = (profile?.monthlyTarget ?: 20L).toString(),
            photoLocalPath = profile?.photoLocalPath.orEmpty(),
            photoBase64 = profile?.photoBase64.orEmpty(),
            branches = branches,
            canEditHrFields = isAdminRole,
            onChangePhoto = {
                showPhotoSourceDialog = true
            },
            onDismiss = { showEditProfileDialog = false },
            onSave = { name, mobile, designation, branchId, branchName, reportsTo, target ->
                onUpdateProfileDetails(
                    name,
                    mobile,
                    designation,
                    branchId,
                    branchName,
                    reportsTo,
                    target
                ) {
                    showEditProfileDialog = false
                }
            }
        )
    }

    if (showChangePasswordDialog) {
        var currentPw by remember { mutableStateOf("") }
        var newPw by remember { mutableStateOf("") }
        var confirmPw by remember { mutableStateOf("") }
        var showPw by remember { mutableStateOf(false) }
        var isSubmitting by remember { mutableStateOf(false) }
        var errorMsg by remember { mutableStateOf<String?>(null) }
        var successMsg by remember { mutableStateOf<String?>(null) }

        val pwVisual = if (showPw) VisualTransformation.None else PasswordVisualTransformation()

        AlertDialog(
            onDismissRequest = { if (!isSubmitting) showChangePasswordDialog = false },
            title = {
                Text("Change Password")
            },
            text = {
                Column(
                    modifier = Modifier
                        .verticalScroll(rememberScrollState())
                        .imePadding(),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    FlmsLabeledTextField(
                        label = "Current password",
                        value = currentPw,
                        onValueChange = {
                            currentPw = it
                            errorMsg = null
                            successMsg = null
                        },
                        placeholder = "Enter current password",
                        visualTransformation = pwVisual,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        trailingIcon = {
                            IconButton(onClick = { showPw = !showPw }) {
                                Icon(
                                    imageVector = if (showPw) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = if (showPw) "Hide password" else "Show password"
                                )
                            }
                        },
                        testTag = "current_password_input"
                    )

                    FlmsLabeledTextField(
                        label = "New password",
                        value = newPw,
                        onValueChange = {
                            newPw = it
                            errorMsg = null
                            successMsg = null
                        },
                        placeholder = "Min 8 chars, upper, lower, digit, symbol",
                        visualTransformation = pwVisual,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        trailingIcon = {
                            IconButton(onClick = { showPw = !showPw }) {
                                Icon(
                                    imageVector = if (showPw) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = if (showPw) "Hide password" else "Show password"
                                )
                            }
                        },
                        testTag = "new_password_input"
                    )

                    FlmsLabeledTextField(
                        label = "Confirm password",
                        value = confirmPw,
                        onValueChange = {
                            confirmPw = it
                            errorMsg = null
                            successMsg = null
                        },
                        placeholder = "Re-enter password",
                        visualTransformation = pwVisual,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        testTag = "confirm_password_input"
                    )

                    if (errorMsg != null) {
                        Text(
                            text = errorMsg.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                    if (successMsg != null) {
                        Text(
                            text = successMsg.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = semantic.successFg
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isSubmitting,
                    onClick = {
                        isSubmitting = true
                        errorMsg = null
                        successMsg = null
                        scope.launch {
                            val res = onChangePassword(currentPw, newPw, confirmPw)
                            isSubmitting = false
                            res.onSuccess {
                                successMsg = "Password updated cleanly."
                                currentPw = ""
                                newPw = ""
                                confirmPw = ""
                            }.onFailure { err ->
                                errorMsg = FlmsErrorMapper.toUserMessage(err, "Password update failed")
                            }
                        }
                    },
                    modifier = Modifier.testTag("save_password_button")
                ) {
                    Text(
                        text = if (isSubmitting) "Saving..." else "Update Password",
                        fontWeight = FontWeight.Bold
                    )
                }
            },
            dismissButton = {
                TextButton(enabled = !isSubmitting, onClick = { showChangePasswordDialog = false }) {
                    Text("Close")
                }
            }
        )
    }

    if (showEnrollBiometricDialog) {
        var enrollPw by remember { mutableStateOf("") }
        var showEnrollPw by remember { mutableStateOf(false) }
        var enrolling by remember { mutableStateOf(false) }
        var enrollErr by remember { mutableStateOf<String?>(null) }

        AlertDialog(
            onDismissRequest = { if (!enrolling) showEnrollBiometricDialog = false },
            title = { Text("Enable Hardware Biometric Login") },
            text = {
                Column(
                    modifier = Modifier.imePadding(),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "Enter your FLMS password once to seal it with Android KeyStore AES-GCM encryption requiring your fingerprint or face.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    FlmsLabeledTextField(
                        label = "Current FLMS password",
                        value = enrollPw,
                        onValueChange = {
                            enrollPw = it
                            enrollErr = null
                        },
                        placeholder = "Enter password",
                        visualTransformation = if (showEnrollPw) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        trailingIcon = {
                            IconButton(onClick = { showEnrollPw = !showEnrollPw }) {
                                Icon(
                                    imageVector = if (showEnrollPw) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = if (showEnrollPw) "Hide password" else "Show password"
                                )
                            }
                        },
                        testTag = "enroll_biometric_password_input"
                    )
                    if (enrollErr != null) {
                        Text(
                            text = enrollErr.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !enrolling,
                    onClick = {
                        enrolling = true
                        enrollErr = null
                        onEnrollBiometricLogin(enrollPw) { result ->
                            enrolling = false
                            result.onSuccess {
                                onUpdatePreferences(true, notificationsEnabled, darkThemeEnabled)
                                showEnrollBiometricDialog = false
                            }.onFailure { err ->
                                enrollErr = FlmsErrorMapper.toUserMessage(err, "Biometric enrollment failed")
                            }
                        }
                    },
                    modifier = Modifier.testTag("confirm_enroll_biometric_button")
                ) {
                    Text(if (enrolling) "Verifying..." else "Seal & Enable", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !enrolling,
                    onClick = {
                        showEnrollBiometricDialog = false
                    }
                ) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun PhotoActionRow(
    icon: ImageVector,
    title: String,
    tint: Color = MaterialTheme.colorScheme.primary,
    onClick: () -> Unit,
    testTag: String
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .testTag(testTag),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceVariant
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = icon,
                contentDescription = title,
                tint = tint,
                modifier = Modifier.size(20.dp)
            )
            Spacer(modifier = Modifier.width(12.dp))
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
        }
    }
}

@Composable
private fun EditProfileDialog(
    initialName: String,
    initialMobile: String,
    initialDesignation: String,
    initialBranchId: String,
    initialBranchName: String,
    initialReportsTo: String,
    initialMonthlyTarget: String,
    photoLocalPath: String,
    photoBase64: String,
    branches: List<BranchConfig>,
    canEditHrFields: Boolean = false,
    onChangePhoto: () -> Unit,
    onDismiss: () -> Unit,
    onSave: (
        name: String,
        mobile: String,
        designation: String,
        branchId: String,
        branchName: String,
        reportsTo: String,
        monthlyTarget: Long
    ) -> Unit
) {
    var name by remember { mutableStateOf(initialName) }
    var mobile by remember { mutableStateOf(initialMobile) }
    var designation by remember { mutableStateOf(initialDesignation) }
    var selectedBranchId by remember { mutableStateOf(initialBranchId) }
    var selectedBranchName by remember { mutableStateOf(initialBranchName) }
    var reportsTo by remember { mutableStateOf(initialReportsTo) }
    var targetInput by remember { mutableStateOf(initialMonthlyTarget) }
    var errorText by remember { mutableStateOf<String?>(null) }

    val branchOptions = remember(branches, selectedBranchName) {
        val list = branches.map { it.name }.distinct()
        if (list.isNotEmpty()) list else listOf(selectedBranchName.ifBlank { "Unassigned" })
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Update profile") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FlmsProfileAvatar(
                        name = name.ifBlank { initialName },
                        photoLocalPath = photoLocalPath,
                        photoBase64 = photoBase64,
                        size = 52.dp,
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                        initialsColor = MaterialTheme.colorScheme.primary
                    )
                    Spacer(modifier = Modifier.width(12.dp))
                    TextButton(onClick = onChangePhoto) {
                        Icon(Icons.Outlined.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Change photo")
                    }
                }

                FlmsLabeledTextField(
                    label = "Full name",
                    value = name,
                    onValueChange = {
                        name = it
                        errorText = null
                    },
                    placeholder = "Enter full name",
                    testTag = "edit_profile_name_input"
                )
                FlmsLabeledTextField(
                    label = "Mobile number",
                    value = mobile,
                    onValueChange = {
                        mobile = it.filter { ch -> ch.isDigit() }.take(10)
                        errorText = null
                    },
                    placeholder = "10-digit mobile",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    testTag = "edit_profile_mobile_input"
                )
                if (canEditHrFields) {
                    FlmsLabeledTextField(
                        label = "Designation",
                        value = designation,
                        onValueChange = {
                            designation = it
                            errorText = null
                        },
                        placeholder = "Relationship Manager",
                        testTag = "edit_profile_designation_input"
                    )
                    FlmsDropdownField(
                        label = "Branch",
                        selectedValue = selectedBranchName,
                        placeholder = "Select branch",
                        options = branchOptions,
                        onOptionSelected = { pickedName ->
                            selectedBranchName = pickedName
                            selectedBranchId = branches.firstOrNull { it.name == pickedName }?.id ?: selectedBranchId
                        },
                        testTag = "edit_profile_branch_input"
                    )
                    FlmsLabeledTextField(
                        label = "Reports to",
                        value = reportsTo,
                        onValueChange = {
                            reportsTo = it
                            errorText = null
                        },
                        placeholder = "Branch Manager",
                        testTag = "edit_profile_reports_to_input"
                    )
                    FlmsLabeledTextField(
                        label = "Monthly lead target",
                        value = targetInput,
                        onValueChange = {
                            targetInput = it.filter { ch -> ch.isDigit() }.take(4)
                            errorText = null
                        },
                        placeholder = "20",
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        testTag = "edit_profile_target_input"
                    )
                } else {
                    ReadOnlyHrFieldRow(
                        label = "Designation (Admin-managed)",
                        value = designation.ifBlank { "Relationship Manager" },
                        testTag = "edit_profile_designation_readonly"
                    )
                    ReadOnlyHrFieldRow(
                        label = "Branch (Admin-managed)",
                        value = selectedBranchName.ifBlank { "Unassigned" },
                        testTag = "edit_profile_branch_readonly"
                    )
                    ReadOnlyHrFieldRow(
                        label = "Reports to (Admin-managed)",
                        value = reportsTo.ifBlank { "Branch Manager" },
                        testTag = "edit_profile_reports_to_readonly"
                    )
                    ReadOnlyHrFieldRow(
                        label = "Monthly lead target (Admin-managed)",
                        value = "$targetInput leads",
                        testTag = "edit_profile_target_readonly"
                    )
                }

                if (errorText != null) {
                    Text(
                        text = errorText.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val trimmedName = name.trim()
                    val parsedTarget = targetInput.toLongOrNull() ?: 0L
                    when {
                        trimmedName.length < 2 -> errorText = "Enter your full name (min 2 characters)"
                        mobile.isNotBlank() && mobile.length != 10 -> errorText = "Enter a valid 10-digit mobile number"
                        canEditHrFields && parsedTarget !in 1L..1000L -> errorText = "Monthly target must be between 1 and 1000"
                        else -> onSave(
                            trimmedName,
                            mobile,
                            designation.trim().ifBlank { "Relationship Manager" },
                            selectedBranchId,
                            selectedBranchName,
                            reportsTo.trim().ifBlank { "Branch Manager" },
                            if (parsedTarget in 1L..1000L) parsedTarget else 20L
                        )
                    }
                },
                modifier = Modifier.testTag("save_profile_button")
            ) {
                Text("Save", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}

@Composable
private fun ReadOnlyHrFieldRow(
    label: String,
    value: String,
    testTag: String
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .testTag(testTag),
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
        ) {
            Text(
                text = value,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
            )
        }
    }
}

@Composable
private fun ProfileStatBox(
    value: String,
    label: String,
    modifier: Modifier = Modifier
) {
    val semantic = LocalFlmsColors.current
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, semantic.cardBorder),
        shadowElevation = 2.dp
    ) {
        Column(
            modifier = Modifier.padding(vertical = 14.dp, horizontal = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                text = value,
                style = MaterialTheme.typography.headlineSmall.merge(FlmsNumericStyle),
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = label,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun ProfileDetailRow(
    label: String,
    value: String
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.width(12.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun ProfileToggleRow(
    icon: ImageVector,
    iconBg: Color,
    iconFg: Color,
    title: String,
    subtitle: String? = null,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    testTag: String
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(if (subtitle != null) 60.dp else 52.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(iconBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconFg,
                modifier = Modifier.size(18.dp)
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
            if (subtitle != null) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            modifier = Modifier.testTag(testTag)
        )
    }
}
