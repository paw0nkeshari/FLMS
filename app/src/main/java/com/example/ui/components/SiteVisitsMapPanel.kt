package com.example.ui.components

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CenterFocusStrong
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.BuildConfig
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.SiteVisitLog
import com.example.ui.theme.LocalFlmsColors
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.BitmapDescriptorFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.launch
import java.util.Locale

data class PlottedSiteVisit(
    val visit: SiteVisitLog,
    val leadStatus: LeadStatus
)

fun resolveSiteVisitLeadStatus(visit: SiteVisitLog, leads: List<Lead>): LeadStatus {
    val matched = leads.firstOrNull { visit.leadId.isNotBlank() && it.id == visit.leadId }
        ?: leads.firstOrNull { visit.leadNumber.isNotBlank() && it.leadNumber == visit.leadNumber }
    return LeadStatus.fromCode(matched?.status)
}

fun hasValidVisitCoordinates(visit: SiteVisitLog): Boolean {
    return visit.latitude.isFinite() &&
        visit.longitude.isFinite() &&
        (visit.latitude != 0.0 || visit.longitude != 0.0)
}

fun markerHueForLeadStatus(status: LeadStatus): Float {
    return when (status) {
        LeadStatus.NEW -> 270f
        LeadStatus.CONTACTED, LeadStatus.INTERESTED -> 210f
        LeadStatus.DOCUMENTS -> 30f
        LeadStatus.UNDERWRITING -> 45f
        LeadStatus.APPROVED, LeadStatus.DISBURSED -> 120f
        LeadStatus.REJECTED -> 0f
    }
}

private fun isGoogleMapsKeyConfigured(): Boolean {
    val key = BuildConfig.MAPS_API_KEY.trim()
    return key.isNotBlank() && key != "MY_MAPS_API_KEY"
}

@Composable
fun SiteVisitsMapPanel(
    siteVisits: List<SiteVisitLog>,
    leads: List<Lead>,
    modifier: Modifier = Modifier,
    title: String = "Site Visits Map"
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    val coroutineScope = rememberCoroutineScope()

    val plottedVisits = remember(siteVisits, leads) {
        siteVisits
            .filter(::hasValidVisitCoordinates)
            .map { visit ->
                PlottedSiteVisit(
                    visit = visit,
                    leadStatus = resolveSiteVisitLeadStatus(visit, leads)
                )
            }
    }

    var selectedVisit by remember(plottedVisits) {
        mutableStateOf(plottedVisits.firstOrNull())
    }

    val mapsKeyConfigured = remember { isGoogleMapsKeyConfigured() }

    FlmsCard(
        modifier = modifier.testTag("site_visits_map_panel"),
        cornerRadius = 20.dp
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(semantic.infoBg),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Map,
                        contentDescription = null,
                        tint = semantic.infoFg,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Spacer(modifier = Modifier.width(10.dp))
                Column {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = "${plottedVisits.size} location-tagged pin${if (plottedVisits.size == 1) "" else "s"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            StatusPill(
                text = if (plottedVisits.isEmpty()) "No pins" else "Live GPS",
                bg = if (plottedVisits.isEmpty()) semantic.warningBg else semantic.successBg,
                fg = if (plottedVisits.isEmpty()) semantic.warningFg else semantic.successFg
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Color-coded Lead Status Legend
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            LegendChip("New", MaterialTheme.colorScheme.primary)
            LegendChip("Contacted / Int", semantic.skyFg)
            LegendChip("Docs Pending", MaterialTheme.colorScheme.secondary)
            LegendChip("Underwriting", MaterialTheme.colorScheme.tertiary)
            LegendChip("Approved / Disb", semantic.successFg)
            LegendChip("Rejected", semantic.dangerFg)
        }

        Spacer(modifier = Modifier.height(12.dp))

        if (plottedVisits.isEmpty()) {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "Log a customer site visit with GPS coordinates to plot pins on the map.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(14.dp)
                )
            }
        } else if (mapsKeyConfigured) {
            val firstPos = LatLng(plottedVisits.first().visit.latitude, plottedVisits.first().visit.longitude)
            val cameraPositionState = rememberCameraPositionState {
                position = CameraPosition.fromLatLngZoom(firstPos, 13f)
            }

            suspend fun fitBounds() {
                if (plottedVisits.size == 1) {
                    val only = plottedVisits.first().visit
                    cameraPositionState.animate(
                        CameraUpdateFactory.newLatLngZoom(LatLng(only.latitude, only.longitude), 15f)
                    )
                } else {
                    val builder = LatLngBounds.Builder()
                    plottedVisits.forEach { item ->
                        builder.include(LatLng(item.visit.latitude, item.visit.longitude))
                    }
                    runCatching {
                        cameraPositionState.animate(
                            CameraUpdateFactory.newLatLngBounds(builder.build(), 72)
                        )
                    }
                }
            }

            LaunchedEffect(plottedVisits) {
                fitBounds()
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(250.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .testTag("site_visits_google_map")
            ) {
                GoogleMap(
                    modifier = Modifier.fillMaxSize(),
                    cameraPositionState = cameraPositionState,
                    uiSettings = MapUiSettings(
                        zoomControlsEnabled = true,
                        mapToolbarEnabled = true,
                        compassEnabled = true
                    )
                ) {
                    plottedVisits.forEach { item ->
                        val v = item.visit
                        val markerState = remember(v.id, v.latitude, v.longitude) {
                            MarkerState(position = LatLng(v.latitude, v.longitude))
                        }
                        Marker(
                            state = markerState,
                            title = "${v.customerName} (${v.leadNumber})",
                            snippet = "${item.leadStatus.label} · ${v.ownerName}",
                            icon = BitmapDescriptorFactory.defaultMarker(
                                markerHueForLeadStatus(item.leadStatus)
                            ),
                            onClick = {
                                selectedVisit = item
                                false
                            }
                        )
                    }
                }

                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
                    shadowElevation = 3.dp,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(10.dp)
                        .clip(CircleShape)
                        .clickable { coroutineScope.launch { fitBounds() } }
                        .testTag("site_visits_fit_pins_button")
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.CenterFocusStrong,
                            contentDescription = "Fit all pins",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "Fit pins",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }
        } else {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = semantic.warningBannerBg,
                border = BorderStroke(1.dp, semantic.cardBorder),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("site_visits_maps_key_notice")
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = "Configure MAPS_API_KEY in AI Studio Secrets for embedded Google Map tiles. Tap any plotted visit below to open in Google Maps:",
                        style = MaterialTheme.typography.bodySmall,
                        color = semantic.warningFg
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        plottedVisits.forEach { item ->
                            val isSel = selectedVisit?.visit?.id == item.visit.id
                            Surface(
                                shape = RoundedCornerShape(50),
                                color = if (isSel) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, semantic.cardBorder),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .clickable { selectedVisit = item }
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(8.dp)
                                            .clip(CircleShape)
                                            .background(statusChipColor(item.leadStatus))
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = item.visit.customerName.ifBlank { item.visit.leadNumber },
                                        style = MaterialTheme.typography.labelMedium,
                                        color = if (isSel) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        selectedVisit?.let { item ->
            Spacer(modifier = Modifier.height(10.dp))
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "${item.visit.customerName} (${item.visit.leadNumber})",
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            LeadStatusBadge(status = item.leadStatus)
                        }
                        Text(
                            text = String.format(
                                Locale.US,
                                "%.5f, %.5f · %s",
                                item.visit.latitude,
                                item.visit.longitude,
                                item.visit.ownerName
                            ),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    TextButton(
                        onClick = {
                            val label = Uri.encode("${item.visit.customerName} (${item.leadStatus.label})")
                            val uri = Uri.parse(
                                "geo:${item.visit.latitude},${item.visit.longitude}?q=${item.visit.latitude},${item.visit.longitude}($label)"
                            )
                            val intent = Intent(Intent.ACTION_VIEW, uri)
                            runCatching { context.startActivity(intent) }
                        }
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.OpenInNew,
                            contentDescription = "Open in Google Maps",
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Maps")
                    }
                }
            }
        }
    }
}

@Composable
private fun LegendChip(label: String, dotColor: Color) {
    val semantic = LocalFlmsColors.current
    Surface(
        shape = RoundedCornerShape(50),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, semantic.cardBorder)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(dotColor)
            )
            Spacer(modifier = Modifier.width(5.dp))
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
        }
    }
}

@Composable
private fun statusChipColor(status: LeadStatus): Color {
    val semantic = LocalFlmsColors.current
    return when (status) {
        LeadStatus.NEW -> MaterialTheme.colorScheme.primary
        LeadStatus.CONTACTED, LeadStatus.INTERESTED -> semantic.skyFg
        LeadStatus.DOCUMENTS -> MaterialTheme.colorScheme.secondary
        LeadStatus.UNDERWRITING -> MaterialTheme.colorScheme.tertiary
        LeadStatus.APPROVED, LeadStatus.DISBURSED -> semantic.successFg
        LeadStatus.REJECTED -> semantic.dangerFg
    }
}
