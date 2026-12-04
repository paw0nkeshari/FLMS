package com.example.ui.screens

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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Analytics
import androidx.compose.material.icons.outlined.Calculate
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.WhereToVote
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.PendingFormEntity
import com.example.data.model.EmployeeProfile
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import com.example.data.model.TaskType
import com.example.data.model.UiState
import com.example.ui.components.FlmsAvatarCircle
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsProfileAvatar
import com.example.ui.components.StatusPill
import com.example.ui.theme.FlmsApricot
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

@Composable
fun HomeDashboardScreen(
    profileState: UiState<EmployeeProfile?>,
    fallbackDisplayName: String = "",
    leadsState: UiState<List<Lead>>,
    offlineLeads: List<OfflineLeadEntity>,
    pendingForms: List<PendingFormEntity>,
    isOnline: Boolean,
    isSyncing: Boolean,
    alertsUnreadCount: Int = 0,
    siteVisitsCount: Int = 0,
    lastSyncMillis: Long = 0L,
    offlineTasksCount: Int = 0,
    onRetrySync: () -> Unit,
    onResumePendingForm: (PendingFormEntity) -> Unit,
    onOpenPipeline: () -> Unit,
    onOpenCalculators: () -> Unit,
    onOpenLeadDetails: (String) -> Unit,
    onOpenLeads: () -> Unit = {},
    onOpenTasks: () -> Unit = {},
    onOpenProfile: () -> Unit = {},
    onOpenAlerts: () -> Unit = {},
    onOpenDisbursements: () -> Unit = {},
    onOpenSiteVisits: () -> Unit = {},
    onOpenAdminPortal: () -> Unit = {},
    onOpenOutbox: () -> Unit = {}
) {
    val semantic = LocalFlmsColors.current
    val totalOutboxCount = offlineLeads.size + offlineTasksCount
    val profile = (profileState as? UiState.Success)?.data
    val leads = (leadsState as? UiState.Success)?.data.orEmpty()

    val roleLabel = profile?.designation?.ifBlank { "Relationship Manager" } ?: "Relationship Manager"
    val userName = profile?.name?.ifBlank { fallbackDisplayName }?.ifBlank { roleLabel }
        ?: fallbackDisplayName.ifBlank { roleLabel }
    val monthlyTarget = (profile?.monthlyTarget ?: 20L).coerceAtLeast(1L)

    val cal = Calendar.getInstance()
    val currentMonth = cal.get(Calendar.MONTH)
    val currentYear = cal.get(Calendar.YEAR)
    val thisMonthLeads = leads.count { lead ->
        val ts = lead.createdAt ?: return@count true
        val c = Calendar.getInstance().apply { time = ts.toDate() }
        c.get(Calendar.MONTH) == currentMonth && c.get(Calendar.YEAR) == currentYear
    }
    val targetPercent = ((leads.size.toFloat() / monthlyTarget.toFloat()) * 100f)
        .toInt()
        .coerceIn(0, 100)

    val followUpLeads = leads.filter {
        val status = LeadStatus.fromCode(it.status)
        !it.isDisbursed && status != LeadStatus.REJECTED && it.nextFollowUpLabel.isNotBlank()
    }
    val pendingLeadsCount = leads.count { LeadStatus.fromCode(it.status) == LeadStatus.PENDING }
    val approvedCount = leads.count {
        val st = LeadStatus.fromCode(it.status)
        st == LeadStatus.APPROVED || it.isDisbursed
    }
    val totalDisbursedInr = leads.sumOf { it.disbursedAmount ?: 0L }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(bottom = 110.dp)
    ) {
        item {
            FlmsHeaderContainer(bottomCornerRadius = 30.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(onClick = onOpenProfile)
                            .testTag("home_profile_greeting_row")
                    ) {
                        FlmsProfileAvatar(
                            name = userName,
                            photoLocalPath = profile?.photoLocalPath.orEmpty(),
                            photoBase64 = profile?.photoBase64.orEmpty(),
                            size = 46.dp,
                            containerColor = semantic.headerGlass,
                            initialsColor = semantic.onHeader
                        )
                        Spacer(modifier = Modifier.width(12.dp))
                        Column {
                            Text(
                                text = "${greetingText()},",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.onHeaderMuted
                            )
                            Text(
                                text = userName,
                                style = MaterialTheme.typography.titleLarge,
                                color = semantic.onHeader,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = roleLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = semantic.onHeaderMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        // Notification bell with unread badge
                        Box(
                            modifier = Modifier
                                .clip(CircleShape)
                                .clickable(onClick = onOpenAlerts)
                                .testTag("home_alerts_button")
                        ) {
                            Surface(
                                shape = CircleShape,
                                color = semantic.headerGlass,
                                modifier = Modifier.size(36.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Outlined.Notifications,
                                        contentDescription = "Alerts and overdue notifications",
                                        tint = semantic.onHeader,
                                        modifier = Modifier.size(19.dp)
                                    )
                                }
                            }
                            if (alertsUnreadCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .size(16.dp)
                                        .clip(CircleShape)
                                        .background(MaterialTheme.colorScheme.secondary),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = if (alertsUnreadCount > 9) "9+" else alertsUnreadCount.toString(),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }

                        // Online / Offline indicator matching Page 2
                        Surface(
                            shape = RoundedCornerShape(50),
                            color = semantic.headerGlass,
                            modifier = Modifier.testTag("connectivity_pill")
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(if (isOnline) Color(0xFF4ADE80) else FlmsApricot)
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    text = if (isOnline) "Online" else "Offline",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = semantic.onHeader
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))

                // Monthly target progress card inside header -> opens Lead Pipeline (Screen 9)
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .clickable(onClick = onOpenPipeline)
                        .testTag("monthly_target_card"),
                    color = semantic.headerGlass,
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Monthly target",
                                style = MaterialTheme.typography.titleSmall,
                                color = semantic.onHeaderMuted
                            )
                            Text(
                                text = "$targetPercent%",
                                style = MaterialTheme.typography.titleLarge.merge(FlmsNumericStyle),
                                color = semantic.onHeader
                            )
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(8.dp)
                                .clip(RoundedCornerShape(50))
                                .background(semantic.progressTrack)
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth((targetPercent / 100f).coerceIn(0.02f, 1f))
                                    .height(8.dp)
                                    .clip(RoundedCornerShape(50))
                                    .background(semantic.progressAmber)
                            )
                        }
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Disbursed: ${FlmsFormatters.formatCompactInr(totalDisbursedInr)}",
                                style = MaterialTheme.typography.labelMedium,
                                color = semantic.onHeader
                            )
                            Text(
                                text = "$siteVisitsCount site visit${if (siteVisitsCount == 1) "" else "s"} logged",
                                style = MaterialTheme.typography.labelMedium,
                                color = FlmsApricot,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
                Spacer(modifier = Modifier.height(18.dp))
            }
        }

        // Overlapping 2x2 KPI Grid matching Page 2
        item {
            Column(
                modifier = Modifier
                    .padding(horizontal = 16.dp)
                    .offset(y = (-16).dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    KpiStatCard(
                        icon = Icons.Outlined.PersonOutline,
                        iconBg = semantic.infoBg,
                        iconFg = semantic.infoFg,
                        badgeText = "+$thisMonthLeads",
                        badgeBg = semantic.successBg,
                        badgeFg = semantic.successFg,
                        value = leads.size.toString(),
                        label = "Total leads",
                        onClick = onOpenLeads,
                        modifier = Modifier.weight(1f),
                        testTag = "kpi_total_leads"
                    )
                    KpiStatCard(
                        icon = Icons.Outlined.Schedule,
                        iconBg = semantic.warningBg,
                        iconFg = semantic.warningFg,
                        badgeText = "Due",
                        badgeBg = semantic.dangerBg,
                        badgeFg = semantic.dangerFg,
                        value = followUpLeads.size.toString(),
                        label = "Follow-ups",
                        onClick = onOpenTasks,
                        modifier = Modifier.weight(1f),
                        testTag = "kpi_follow_ups"
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    KpiStatCard(
                        icon = Icons.Outlined.Description,
                        iconBg = semantic.dangerBg,
                        iconFg = semantic.dangerFg,
                        badgeText = null,
                        badgeBg = Color.Transparent,
                        badgeFg = Color.Transparent,
                        value = pendingLeadsCount.toString(),
                        label = "Pending leads",
                        onClick = onOpenLeads,
                        modifier = Modifier.weight(1f),
                        testTag = "kpi_docs_pending"
                    )
                    KpiStatCard(
                        icon = Icons.Outlined.Check,
                        iconBg = semantic.successBg,
                        iconFg = semantic.successFg,
                        badgeText = null,
                        badgeBg = Color.Transparent,
                        badgeFg = Color.Transparent,
                        value = approvedCount.toString(),
                        label = "Approved",
                        onClick = onOpenLeads,
                        modifier = Modifier.weight(1f),
                        testTag = "kpi_approved"
                    )
                }
            }
        }

        // Offline sync banner matching Page 2 -> opens Pending Outbox or retries immediately
        if (totalOutboxCount > 0) {
            item {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 14.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .clickable(onClick = onOpenOutbox)
                        .testTag("offline_sync_banner"),
                    shape = RoundedCornerShape(14.dp),
                    color = semantic.warningBannerBg
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "$totalOutboxCount offline item${if (totalOutboxCount == 1) "" else "s"} waiting to sync",
                                style = MaterialTheme.typography.titleSmall,
                                color = semantic.warningFg
                            )
                            Text(
                                text = "Tap to review in Pending Outbox",
                                style = MaterialTheme.typography.bodySmall,
                                color = semantic.warningFg.copy(alpha = 0.85f)
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        if (isSyncing) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp,
                                color = semantic.warningFg
                            )
                        } else {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Text(
                                    text = "Review",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = semantic.warningFg,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(onClick = onOpenOutbox)
                                        .padding(horizontal = 8.dp, vertical = 6.dp)
                                        .testTag("outbox_banner_review_button")
                                )
                                Text(
                                    text = "Retry",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.Bold,
                                    color = semantic.warningFg,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(onClick = onRetrySync)
                                        .padding(horizontal = 8.dp, vertical = 6.dp)
                                        .testTag("retry_sync_button")
                                )
                            }
                        }
                    }
                }
            }
        }

        // Pending incomplete forms awaiting completion
        if (pendingForms.isNotEmpty()) {
            item {
                FlmsCard(
                    modifier = Modifier
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 14.dp)
                        .testTag("home_pending_forms_card"),
                    cornerRadius = 20.dp
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Pending forms",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            fontWeight = FontWeight.Bold
                        )
                        StatusPill(
                            text = "${pendingForms.size} draft${if (pendingForms.size == 1) "" else "s"}",
                            bg = semantic.warningBg,
                            fg = semantic.warningFg
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    pendingForms.take(3).forEachIndexed { idx, draft ->
                        val displayName = draft.customerName.ifBlank { "Unnamed lead draft" }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { onResumePendingForm(draft) }
                                .padding(vertical = 8.dp)
                                .testTag("home_pending_form_${draft.pendingId}"),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FlmsAvatarCircle(name = displayName, size = 40.dp)
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = displayName,
                                    style = MaterialTheme.typography.titleSmall,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "Step ${draft.currentStep} of 4 · ${draft.product.ifBlank { "Tap to complete" }}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "Resume",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        if (idx < pendingForms.take(3).lastIndex) {
                            HorizontalDivider(color = semantic.cardBorder)
                        }
                    }
                }
            }
        }

        // Quick navigation actions to Pipeline, Calculators, Disbursements, Site Visits & Admin Portal
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(onClick = onOpenPipeline)
                            .testTag("open_pipeline_button"),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(1.dp, semantic.cardBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Analytics,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "Lead pipeline",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(onClick = onOpenCalculators)
                            .testTag("open_calculators_button"),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(1.dp, semantic.cardBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Calculate,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "EMI calculators",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(onClick = onOpenDisbursements)
                            .testTag("open_disbursements_button"),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(1.dp, semantic.cardBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.AccountBalance,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "Disbursements",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Surface(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .clickable(onClick = onOpenSiteVisits)
                            .testTag("open_site_visits_button"),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(1.dp, semantic.cardBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.WhereToVote,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "Site visits",
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .clickable(onClick = onOpenOutbox)
                        .testTag("open_outbox_button"),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = androidx.compose.foundation.BorderStroke(1.dp, semantic.cardBorder)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.CloudSync,
                                contentDescription = "Pending Outbox",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(10.dp))
                            Column {
                                Text(
                                    text = "Pending Outbox",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = if (lastSyncMillis > 0L) {
                                        val syncedLabel = SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(Date(lastSyncMillis))
                                        "Last synced: $syncedLabel"
                                    } else {
                                        "Review local Room queue & sync to cloud"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        StatusPill(
                            text = if (totalOutboxCount == 0) "Synced" else "$totalOutboxCount queued",
                            bg = if (totalOutboxCount == 0) semantic.successBg else semantic.warningBg,
                            fg = if (totalOutboxCount == 0) semantic.successFg else semantic.warningFg
                        )
                    }
                }

                if (profile?.isManagerOrAdmin == true) {
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .clickable(onClick = onOpenAdminPortal)
                            .testTag("open_admin_portal_button"),
                        shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.primaryContainer,
                        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.secondary.copy(alpha = 0.5f))
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                Icon(
                                    imageVector = Icons.Outlined.AdminPanelSettings,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(24.dp)
                                )
                                Spacer(modifier = Modifier.width(12.dp))
                                Column {
                                    Text(
                                        text = "Manager & Admin Portal",
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = "Review KYC, approve/reassign leads & manage catalog",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.8f),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            StatusPill(
                                text = profile.role.uppercase(),
                                bg = MaterialTheme.colorScheme.secondary,
                                fg = Color.White
                            )
                        }
                    }
                }
            }
        }

        // Today's follow-ups header & list matching Page 2
        item {
            Text(
                text = "Today's follow-ups",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
            )
        }

        item {
            if (leadsState is UiState.Loading) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator()
                }
            } else if (followUpLeads.isEmpty()) {
                FlmsEmptyState(
                    icon = Icons.Outlined.Schedule,
                    title = "No follow-ups scheduled",
                    subtitle = "Tap + below to add a new field lead and schedule follow-ups.",
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            } else {
                FlmsCard(
                    modifier = Modifier.padding(horizontal = 16.dp),
                    cornerRadius = 20.dp
                ) {
                    followUpLeads.take(5).forEachIndexed { index, lead ->
                        val typeLabel = TaskType.fromCode(lead.nextFollowUpType).label
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { onOpenLeadDetails(lead.id) }
                                .padding(vertical = 8.dp)
                                .testTag("home_followup_${lead.id}"),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FlmsAvatarCircle(name = lead.customerName, size = 44.dp)
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = lead.customerName,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "${lead.nextFollowUpLabel} · $typeLabel",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            StatusPill(
                                text = lead.productCode.ifBlank { "BL" },
                                bg = if (lead.productCode == "HL") semantic.successBg else semantic.infoBg,
                                fg = if (lead.productCode == "HL") semantic.successFg else semantic.infoFg
                            )
                        }
                        if (index < followUpLeads.take(5).lastIndex) {
                            HorizontalDivider(
                                color = semantic.cardBorder,
                                modifier = Modifier.padding(vertical = 4.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiStatCard(
    icon: ImageVector,
    iconBg: Color,
    iconFg: Color,
    badgeText: String?,
    badgeBg: Color,
    badgeFg: Color,
    value: String,
    label: String,
    testTag: String,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    FlmsCard(
        onClick = onClick,
        modifier = modifier.testTag(testTag),
        cornerRadius = 20.dp
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(iconBg),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = label,
                    tint = iconFg,
                    modifier = Modifier.size(20.dp)
                )
            }
            if (badgeText != null) {
                StatusPill(text = badgeText, bg = badgeBg, fg = badgeFg)
            }
        }
        Spacer(modifier = Modifier.height(14.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.displaySmall.merge(FlmsNumericStyle),
            color = MaterialTheme.colorScheme.onSurface
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

private fun greetingText(): String {
    val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    return when {
        hour < 12 -> "Good morning"
        hour < 17 -> "Good afternoon"
        else -> "Good evening"
    }
}
