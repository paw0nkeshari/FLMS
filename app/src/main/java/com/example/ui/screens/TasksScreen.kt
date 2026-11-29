package com.example.ui.screens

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.TaskAlt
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.OfflineLeadEntity
import com.example.data.model.FieldTask
import com.example.data.model.TaskType
import com.example.data.model.UiState
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.TaskTypeBadge
import com.example.ui.theme.LocalFlmsColors
import java.util.Calendar

private enum class TasksTab(val label: String) {
    TODAY("Today"),
    UPCOMING("Upcoming"),
    DONE("Done")
}

@Composable
fun TasksScreen(
    tasksState: UiState<List<FieldTask>>,
    offlineLeads: List<OfflineLeadEntity>,
    onToggleTask: (FieldTask) -> Unit,
    onRetrySync: () -> Unit,
    onOpenLead: (String) -> Unit,
    onOpenOutbox: () -> Unit = {}
) {
    val semantic = LocalFlmsColors.current
    var selectedTab by rememberSaveable { mutableStateOf(TasksTab.TODAY) }
    val allTasks = (tasksState as? UiState.Success)?.data.orEmpty()

    val startOfToday = remember {
        Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
    }
    val endOfToday = remember { startOfToday + 24L * 60L * 60L * 1000L - 1L }

    val openTasksCount = allTasks.count { !it.completed } + if (offlineLeads.isNotEmpty()) 1 else 0
    val doneTodayCount = allTasks.count { task ->
        if (!task.completed) return@count false
        val ms = task.completedAt?.toDate()?.time ?: task.updatedAt?.toDate()?.time ?: 0L
        ms in startOfToday..endOfToday
    }

    val overdueTasks = remember(allTasks, startOfToday) {
        allTasks.filter { !it.completed && (it.dueAt?.toDate()?.time ?: Long.MAX_VALUE) < startOfToday }
    }
    val todayTasks = remember(allTasks, startOfToday, endOfToday) {
        allTasks.filter { task ->
            val dueMs = task.dueAt?.toDate()?.time ?: startOfToday
            val isToday = dueMs in startOfToday..endOfToday
            val isDoneToday = task.completed && (task.completedAt?.toDate()?.time ?: dueMs) in startOfToday..endOfToday
            (!task.completed && isToday) || isDoneToday
        }
    }
    val upcomingTasks = remember(allTasks, endOfToday) {
        allTasks.filter { !it.completed && (it.dueAt?.toDate()?.time ?: 0L) > endOfToday }
    }
    val completedTasks = remember(allTasks) {
        allTasks.filter { it.completed }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Text(
                text = "Tasks",
                style = MaterialTheme.typography.headlineMedium,
                color = semantic.onHeader
            )
            Text(
                text = "$openTasksCount open · $doneTodayCount done today",
                style = MaterialTheme.typography.bodyMedium,
                color = semantic.onHeaderMuted
            )

            Spacer(modifier = Modifier.height(16.dp))

            // 3-segment pill tab switcher matching Page 4 of PDF
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = semantic.headerGlass
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(4.dp)
                ) {
                    TasksTab.entries.forEach { tab ->
                        val selected = tab == selectedTab
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp)
                                .clip(RoundedCornerShape(11.dp))
                                .background(if (selected) MaterialTheme.colorScheme.surface else Color.Transparent)
                                .clickable { selectedTab = tab }
                                .testTag("tasks_tab_${tab.name.lowercase()}"),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = tab.label,
                                style = MaterialTheme.typography.titleSmall,
                                color = if (selected) MaterialTheme.colorScheme.primary else semantic.onHeader,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
        }

        if (tasksState is UiState.Loading) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 110.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                when (selectedTab) {
                    TasksTab.TODAY -> {
                        if (overdueTasks.isNotEmpty()) {
                            item {
                                TaskGroupCard(
                                    title = "Overdue",
                                    titleColor = semantic.dangerFg,
                                    countText = "${overdueTasks.size} task${if (overdueTasks.size == 1) "" else "s"}",
                                    tasks = overdueTasks,
                                    onToggleTask = onToggleTask,
                                    onOpenLead = onOpenLead
                                )
                            }
                        }

                        val todayTotal = todayTasks.size + if (offlineLeads.isNotEmpty()) 1 else 0
                        if (todayTotal > 0) {
                            item {
                                TaskGroupCard(
                                    title = "Today",
                                    titleColor = MaterialTheme.colorScheme.onSurface,
                                    countText = "$todayTotal task${if (todayTotal == 1) "" else "s"}",
                                    tasks = todayTasks,
                                    offlinePendingCount = offlineLeads.size,
                                    onRetrySync = onRetrySync,
                                    onOpenOutbox = onOpenOutbox,
                                    onToggleTask = onToggleTask,
                                    onOpenLead = onOpenLead
                                )
                            }
                        } else if (overdueTasks.isEmpty()) {
                            item {
                                FlmsEmptyState(
                                    icon = Icons.Outlined.TaskAlt,
                                    title = "All caught up for today",
                                    subtitle = "Follow-ups, site visits, and KYC tasks scheduled for today will appear here."
                                )
                            }
                        }
                    }
                    TasksTab.UPCOMING -> {
                        if (upcomingTasks.isEmpty()) {
                            item {
                                FlmsEmptyState(
                                    icon = Icons.Outlined.TaskAlt,
                                    title = "No upcoming tasks",
                                    subtitle = "Schedule a follow-up from any Lead Details screen."
                                )
                            }
                        } else {
                            item {
                                TaskGroupCard(
                                    title = "Upcoming",
                                    titleColor = MaterialTheme.colorScheme.onSurface,
                                    countText = "${upcomingTasks.size} task${if (upcomingTasks.size == 1) "" else "s"}",
                                    tasks = upcomingTasks,
                                    onToggleTask = onToggleTask,
                                    onOpenLead = onOpenLead
                                )
                            }
                        }
                    }
                    TasksTab.DONE -> {
                        if (completedTasks.isEmpty()) {
                            item {
                                FlmsEmptyState(
                                    icon = Icons.Outlined.TaskAlt,
                                    title = "No completed tasks yet",
                                    subtitle = "Check off tasks from Today or Upcoming to track progress."
                                )
                            }
                        } else {
                            item {
                                TaskGroupCard(
                                    title = "Completed",
                                    titleColor = semantic.successFg,
                                    countText = "${completedTasks.size} task${if (completedTasks.size == 1) "" else "s"}",
                                    tasks = completedTasks,
                                    onToggleTask = onToggleTask,
                                    onOpenLead = onOpenLead
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TaskGroupCard(
    title: String,
    titleColor: Color,
    countText: String,
    tasks: List<FieldTask>,
    offlinePendingCount: Int = 0,
    onRetrySync: () -> Unit = {},
    onOpenOutbox: () -> Unit = {},
    onToggleTask: (FieldTask) -> Unit,
    onOpenLead: (String) -> Unit
) {
    val semantic = LocalFlmsColors.current
    FlmsCard(cornerRadius = 20.dp) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = titleColor,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = countText,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        if (offlinePendingCount > 0) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(onClick = onOpenOutbox)
                    .padding(vertical = 10.dp)
                    .testTag("task_retry_sync"),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(26.dp)
                        .clip(CircleShape)
                        .border(2.dp, MaterialTheme.colorScheme.outline, CircleShape)
                )
                Spacer(modifier = Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Pending Outbox · $offlinePendingCount offline lead${if (offlinePendingCount == 1) "" else "s"}",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = "Tap to review or retry sync",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Text(
                    text = "Sync",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(onClick = onRetrySync)
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .testTag("task_retry_sync_action")
                )
                Spacer(modifier = Modifier.width(6.dp))
                TaskTypeBadge(type = TaskType.SYNC)
            }
            if (tasks.isNotEmpty()) {
                HorizontalDivider(color = semantic.cardBorder)
            }
        }

        tasks.forEachIndexed { idx, task ->
            val taskType = TaskType.fromCode(task.taskType)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable { onToggleTask(task) }
                        .testTag("task_toggle_${task.id}"),
                    contentAlignment = Alignment.Center
                ) {
                    if (task.completed) {
                        Box(
                            modifier = Modifier
                                .size(26.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Check,
                                contentDescription = "Completed",
                                tint = MaterialTheme.colorScheme.onPrimary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .size(26.dp)
                                .clip(CircleShape)
                                .border(2.dp, MaterialTheme.colorScheme.outline, CircleShape)
                        )
                    }
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = task.leadId.isNotBlank()) { onOpenLead(task.leadId) }
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = task.title,
                        style = MaterialTheme.typography.titleSmall.copy(
                            textDecoration = if (task.completed) TextDecoration.LineThrough else TextDecoration.None
                        ),
                        color = if (task.completed) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = if (task.completed) "Completed" else "${task.leadNumber.ifBlank { task.customerName }} · ${task.dueLabel}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Spacer(modifier = Modifier.width(8.dp))
                TaskTypeBadge(type = taskType)
            }

            if (idx < tasks.lastIndex) {
                HorizontalDivider(color = semantic.cardBorder)
            }
        }
    }
}
