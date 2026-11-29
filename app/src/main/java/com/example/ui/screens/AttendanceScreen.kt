package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccessTime
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.WhereToVote
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.example.data.model.AttendanceRecord
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.SiteVisitLog
import com.example.data.model.UiState
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.components.LeadStatusBadge
import com.example.ui.components.SiteVisitsMapPanel
import com.example.ui.components.StatusPill
import com.example.ui.components.resolveSiteVisitLeadStatus
import com.example.ui.theme.LocalFlmsColors
import com.example.util.LocationHelper
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class GpsPendingAction {
    SHIFT_CHECK_IN,
    SHIFT_CHECK_OUT,
    SITE_VISIT
}

@Composable
fun AttendanceScreen(
    todayAttendance: AttendanceRecord?,
    attendanceHistory: List<AttendanceRecord>,
    siteVisits: List<SiteVisitLog>,
    leadsState: UiState<List<Lead>>,
    onBack: () -> Unit,
    onCheckInShift: (Double, Double, Double?, String) -> Unit,
    onCheckOutShift: (AttendanceRecord, Double, Double, String) -> Unit,
    onLogSiteVisit: (Lead, Double, Double, Double?, String, () -> Unit) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val semantic = LocalFlmsColors.current
    val allLeads = (leadsState as? UiState.Success)?.data.orEmpty()
    val leads = allLeads
        .filter { !it.status.equals(LeadStatus.REJECTED.code, ignoreCase = true) }

    var selectedLeadLabel by remember(leads) {
        mutableStateOf(leads.firstOrNull()?.let { "${it.customerName} (${it.leadNumber})" }.orEmpty())
    }
    var visitNotes by remember { mutableStateOf("") }
    var isLocating by remember { mutableStateOf(false) }
    var locationError by remember { mutableStateOf<String?>(null) }
    var pendingAction by remember { mutableStateOf<GpsPendingAction?>(null) }

    BackHandler { onBack() }

    fun executeGpsAction(action: GpsPendingAction) {
        isLocating = true
        locationError = null
        scope.launch {
            LocationHelper.fetchCurrentLocation(context)
                .onSuccess { gps ->
                    isLocating = false
                    val coordsLabel = "%.5f, %.5f (±%.0fm)".format(gps.latitude, gps.longitude, gps.accuracyMeters)
                    when (action) {
                        GpsPendingAction.SHIFT_CHECK_IN -> {
                            onCheckInShift(gps.latitude, gps.longitude, gps.accuracyMeters, coordsLabel)
                        }
                        GpsPendingAction.SHIFT_CHECK_OUT -> {
                            todayAttendance?.let { rec ->
                                onCheckOutShift(rec, gps.latitude, gps.longitude, coordsLabel)
                            }
                        }
                        GpsPendingAction.SITE_VISIT -> {
                            val targetLead = leads.firstOrNull { "${it.customerName} (${it.leadNumber})" == selectedLeadLabel }
                            if (targetLead != null) {
                                onLogSiteVisit(
                                    targetLead,
                                    gps.latitude,
                                    gps.longitude,
                                    gps.accuracyMeters,
                                    visitNotes.ifBlank { "Geo-tagged field verification visit" }
                                ) {
                                    visitNotes = ""
                                }
                            } else {
                                locationError = "Select a lead for site visit check-in."
                            }
                        }
                    }
                }
                .onFailure { err ->
                    isLocating = false
                    locationError = err.localizedMessage ?: "Unable to capture GPS location."
                }
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { perms ->
        val granted = perms[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            perms[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        val action = pendingAction
        pendingAction = null
        if (granted && action != null) {
            executeGpsAction(action)
        } else {
            locationError = "Location permission is required for GPS-verified check-in."
        }
    }

    fun requestAndRun(action: GpsPendingAction) {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (fine || coarse) {
            executeGpsAction(action)
        } else {
            pendingAction = action
            permissionLauncher.launch(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            )
        }
    }

    val todayLabel = remember { SimpleDateFormat("EEE, dd MMM yyyy", Locale.getDefault()).format(Date()) }
    val timeFmt = remember { SimpleDateFormat("hh:mm a", Locale.getDefault()) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 32.dp)
    ) {
        item {
            FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        FlmsBackButton(onClick = onBack)
                        Spacer(modifier = Modifier.width(12.dp))
                        Column {
                            Text(
                                text = "Field attendance",
                                style = MaterialTheme.typography.headlineSmall,
                                color = semantic.onHeader
                            )
                            Text(
                                text = todayLabel,
                                style = MaterialTheme.typography.bodyMedium,
                                color = semantic.onHeaderMuted
                            )
                        }
                    }

                    StatusPill(
                        text = when (todayAttendance?.status) {
                            "CHECKED_IN" -> "On shift"
                            "CHECKED_OUT" -> "Checked out"
                            else -> "Off duty"
                        },
                        bg = semantic.headerGlass,
                        fg = semantic.onHeader
                    )
                }
            }
        }

        // Daily Shift Card
        item {
            Spacer(modifier = Modifier.height(14.dp))
            FlmsCard(
                modifier = Modifier.padding(horizontal = 16.dp),
                cornerRadius = 20.dp
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(42.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(semantic.infoBg),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.AccessTime,
                            contentDescription = null,
                            tint = semantic.infoFg
                        )
                    }
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Daily shift check-in",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        val checkInTime = todayAttendance?.checkInAt?.toDate()?.let { timeFmt.format(it) }
                        val checkOutTime = todayAttendance?.checkOutAt?.toDate()?.let { timeFmt.format(it) }
                        Text(
                            text = when (todayAttendance?.status) {
                                "CHECKED_IN" -> "Checked in at ${checkInTime ?: "today"} · ${todayAttendance.visitCount} site visit(s)"
                                "CHECKED_OUT" -> "Shift: ${checkInTime ?: "--"} to ${checkOutTime ?: "--"} · ${todayAttendance.visitCount} visit(s)"
                                else -> "Capture GPS to start today's field shift"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                if (locationError != null) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Text(
                        text = locationError.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.dangerFg
                    )
                }

                Spacer(modifier = Modifier.height(14.dp))

                if (isLocating) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                        Spacer(modifier = Modifier.width(10.dp))
                        Text("Capturing GPS coordinates...", style = MaterialTheme.typography.bodyMedium)
                    }
                } else {
                    when (todayAttendance?.status) {
                        null -> FlmsPrimaryButton(
                            text = "Check in shift (GPS)",
                            icon = Icons.Outlined.LocationOn,
                            onClick = { requestAndRun(GpsPendingAction.SHIFT_CHECK_IN) },
                            modifier = Modifier.fillMaxWidth(),
                            testTag = "shift_check_in_button"
                        )
                        "CHECKED_IN" -> FlmsOutlinedButton(
                            text = "Check out shift (GPS)",
                            icon = Icons.Outlined.LocationOn,
                            onClick = { requestAndRun(GpsPendingAction.SHIFT_CHECK_OUT) },
                            modifier = Modifier.fillMaxWidth(),
                            testTag = "shift_check_out_button"
                        )
                        else -> StatusPill(
                            text = "Today's attendance recorded",
                            bg = semantic.successBg,
                            fg = semantic.successFg
                        )
                    }
                }
            }
        }

        // Geo-tagged Site Visit Check-In Card
        item {
            Spacer(modifier = Modifier.height(14.dp))
            FlmsCard(
                modifier = Modifier.padding(horizontal = 16.dp),
                cornerRadius = 20.dp
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(42.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(semantic.successBg),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.WhereToVote,
                            contentDescription = null,
                            tint = semantic.successFg
                        )
                    }
                    Spacer(modifier = Modifier.width(12.dp))
                    Column {
                        Text(
                            text = "Customer site visit check-in",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Verifies distance from lead business coordinates",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))

                if (leads.isEmpty()) {
                    Text(
                        text = "Create or receive an assigned lead to log a site visit.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    FlmsDropdownField(
                        label = "Select customer lead",
                        selectedValue = selectedLeadLabel,
                        placeholder = "Choose lead",
                        options = leads.map { "${it.customerName} (${it.leadNumber})" },
                        onOptionSelected = { selectedLeadLabel = it }
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    FlmsLabeledTextField(
                        label = "Site observation notes",
                        value = visitNotes,
                        onValueChange = { visitNotes = it },
                        placeholder = "Shop open, stock verified, customer met...",
                        testTag = "site_visit_notes_input"
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    FlmsPrimaryButton(
                        text = "Log site visit (GPS)",
                        icon = Icons.Outlined.WhereToVote,
                        enabled = !isLocating && selectedLeadLabel.isNotBlank(),
                        onClick = { requestAndRun(GpsPendingAction.SITE_VISIT) },
                        modifier = Modifier.fillMaxWidth(),
                        testTag = "site_visit_checkin_button"
                    )
                }
            }
        }

        item {
            Text(
                text = "Recent site visits (${siteVisits.size})",
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 18.dp, bottom = 8.dp)
            )
        }

        item {
            SiteVisitsMapPanel(
                siteVisits = siteVisits,
                leads = allLeads,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)
            )
        }

        if (siteVisits.isEmpty()) {
            item {
                FlmsEmptyState(
                    icon = Icons.Outlined.WhereToVote,
                    title = "No site visits logged",
                    subtitle = "Geo-tagged field verification check-ins appear here.",
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            }
        } else {
            items(siteVisits.take(15), key = { it.id }) { visit ->
                val timeStr = visit.checkedInAt?.toDate()?.let {
                    SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(it)
                } ?: "Just now"
                FlmsCard(
                    cornerRadius = 18.dp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 5.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "${visit.customerName} (${visit.leadNumber})",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = timeStr,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            LeadStatusBadge(status = resolveSiteVisitLeadStatus(visit, allLeads))
                            if (visit.distanceFromLeadMeters != null) {
                                StatusPill(
                                    text = "${visit.distanceFromLeadMeters}m from pin",
                                    bg = semantic.skyBg,
                                    fg = semantic.skyFg
                                )
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = visit.notes,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }
        }

        if (attendanceHistory.isNotEmpty()) {
            item {
                Text(
                    text = "Shift history",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 18.dp, bottom = 8.dp)
                )
            }
            items(attendanceHistory.take(10), key = { it.id }) { rec ->
                FlmsCard(
                    cornerRadius = 16.dp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(rec.dateKey, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            Text(
                                text = "${rec.branchName} · ${rec.visitCount} visit(s)",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        StatusPill(
                            text = if (rec.status == "CHECKED_OUT") "Completed" else "Checked in",
                            bg = if (rec.status == "CHECKED_OUT") semantic.successBg else semantic.infoBg,
                            fg = if (rec.status == "CHECKED_OUT") semantic.successFg else semantic.infoFg
                        )
                    }
                }
            }
        }
    }
}
