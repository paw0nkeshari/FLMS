package com.example.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.AssignmentInd
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.FlmsAlert
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.StatusPill
import com.example.ui.theme.LocalFlmsColors
import java.text.SimpleDateFormat
import java.util.Locale

@Composable
fun AlertsScreen(
    alerts: List<FlmsAlert>,
    onBack: () -> Unit,
    onAlertClick: (FlmsAlert) -> Unit,
    onMarkAllRead: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val unreadCount = alerts.count { !it.read }

    BackHandler { onBack() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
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
                            text = "Alerts & overdue",
                            style = MaterialTheme.typography.headlineSmall,
                            color = semantic.onHeader
                        )
                        Text(
                            text = if (unreadCount > 0) "$unreadCount unread notifications" else "All caught up",
                            style = MaterialTheme.typography.bodyMedium,
                            color = semantic.onHeaderMuted
                        )
                    }
                }

                if (unreadCount > 0) {
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable(onClick = onMarkAllRead)
                            .testTag("alerts_mark_all_read"),
                        shape = RoundedCornerShape(50),
                        color = semantic.headerGlass
                    ) {
                        Text(
                            text = "Mark read",
                            style = MaterialTheme.typography.labelLarge,
                            color = semantic.onHeader,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }

        if (alerts.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(16.dp),
                contentAlignment = Alignment.TopCenter
            ) {
                FlmsEmptyState(
                    icon = Icons.Outlined.NotificationsNone,
                    title = "No alerts yet",
                    subtitle = "Manager status updates, KYC rejections, lead reassignments, and overdue task reminders appear here."
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(alerts, key = { it.id }) { alert ->
                    val (bg, fg, icon) = when (alert.alertType) {
                        "KYC_REJECTED" -> Triple(semantic.dangerBg, semantic.dangerFg, Icons.Outlined.ErrorOutline)
                        "TASK_OVERDUE" -> Triple(semantic.warningBg, semantic.warningFg, Icons.Outlined.Schedule)
                        "LEAD_ASSIGNED" -> Triple(semantic.skyBg, semantic.skyFg, Icons.Outlined.AssignmentInd)
                        "DISBURSEMENT" -> Triple(semantic.successBg, semantic.successFg, Icons.Outlined.AccountBalance)
                        "STATUS_UPDATE" -> Triple(semantic.infoBg, semantic.infoFg, Icons.Outlined.Verified)
                        else -> Triple(semantic.infoBg, semantic.infoFg, Icons.Outlined.NotificationsActive)
                    }
                    val timeStr = alert.createdAt?.toDate()?.let { date ->
                        SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(date)
                    } ?: "Just now"

                    FlmsCard(
                        onClick = { onAlertClick(alert) },
                        cornerRadius = 18.dp,
                        modifier = Modifier.testTag("alert_card_${alert.id}")
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.Top
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(bg),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = icon,
                                    contentDescription = alert.title,
                                    tint = fg,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = alert.title,
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        fontWeight = if (!alert.read) FontWeight.Bold else FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    if (!alert.read) {
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Box(
                                            modifier = Modifier
                                                .size(9.dp)
                                                .clip(CircleShape)
                                                .background(MaterialTheme.colorScheme.secondary)
                                        )
                                    }
                                }
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = alert.message,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Spacer(modifier = Modifier.height(8.dp))
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "${alert.actorName} · $timeStr",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    if (alert.leadNumber.isNotBlank()) {
                                        StatusPill(
                                            text = alert.leadNumber,
                                            bg = semantic.infoBg,
                                            fg = semantic.infoFg
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
