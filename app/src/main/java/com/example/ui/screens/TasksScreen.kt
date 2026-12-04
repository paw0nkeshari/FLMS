package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import android.app.DatePickerDialog
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.ui.platform.LocalContext
import com.example.data.local.OfflineLeadEntity
import com.example.data.local.OfflineTaskEntity
import com.example.data.model.FieldTask
import com.example.data.model.Lead
import com.example.data.model.TaskHistoryEntry
import com.example.data.model.TaskPriority
import com.example.data.model.TaskProgressStatus
import com.example.data.model.TaskType
import com.example.data.model.UiState
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsDropdownField
import com.example.ui.components.FlmsEmptyState
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.StatusPill
import com.example.ui.components.TaskTypeBadge
import com.example.ui.theme.LocalFlmsColors
import com.google.firebase.Timestamp
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private enum class TasksTab(val label: String) {
    TODAY("Today"),
    UPCOMING("Upcoming"),
    DONE("Done")
}

private enum class PriorityFilter(val label: String, val priority: TaskPriority?) {
    ALL("All Priorities", null),
    URGENT("Urgent", TaskPriority.URGENT),
    HIGH("High", TaskPriority.HIGH),
    MEDIUM("Medium", TaskPriority.MEDIUM),
    LOW("Low", TaskPriority.LOW)
}

private enum class TaskCategoryFilter(val label: String) {
    ALL("All"),
    CALLS("Calls"),
    VISITS("Visits"),
    DOCS("Docs"),
    KYC("KYC"),
    OVERDUE("Overdue")
}

@Composable
fun TasksScreen(
    tasksState: UiState<List<FieldTask>>,
    offlineLeads: List<OfflineLeadEntity>,
    offlineTasks: List<OfflineTaskEntity> = emptyList(),
    availableLeads: List<Lead> = emptyList(),
    canCreateTask: Boolean = true,
    canEditTask: Boolean = true,
    onToggleTask: (FieldTask) -> Unit,
    onUpdateTaskProgress: (FieldTask, TaskProgressStatus, String) -> Unit = { _, _, _ -> },
    onCreateTask: (String, String, TaskType, TaskPriority, Timestamp, String, () -> Unit) -> Unit = { _, _, _, _, _, _, _ -> },
    onCreateTaskWithLead: ((String, String, TaskType, TaskPriority, Timestamp, String, Lead?, () -> Unit) -> Unit)? = null,
    onRescheduleTask: (FieldTask, Timestamp, String, Boolean, String, () -> Unit) -> Unit = { _, _, _, _, _, d -> d() },
    onDeleteOfflineTask: (String) -> Unit = {},
    observeTaskHistory: (String) -> Flow<List<TaskHistoryEntry>> = { flowOf(emptyList()) },
    onRetrySync: () -> Unit,
    onOpenLead: (String) -> Unit,
    onOpenOutbox: () -> Unit = {}
) {
    val semantic = LocalFlmsColors.current
    var selectedTab by rememberSaveable { mutableStateOf(TasksTab.TODAY) }
    var priorityFilter by rememberSaveable { mutableStateOf(PriorityFilter.ALL) }
    var categoryFilter by rememberSaveable { mutableStateOf(TaskCategoryFilter.ALL) }
    var showCreateDialog by remember { mutableStateOf(false) }
    var inspectingTask by remember { mutableStateOf<FieldTask?>(null) }

    val allTasks = (tasksState as? UiState.Success)?.data.orEmpty()
    val filteredTasks = remember(allTasks, priorityFilter, categoryFilter) {
        val targetPriority = priorityFilter.priority
        allTasks.filter { task ->
            val prioOk = targetPriority == null || TaskPriority.fromCode(task.priority) == targetPriority
            val tType = TaskType.fromCode(task.taskType)
            val catOk = when (categoryFilter) {
                TaskCategoryFilter.ALL -> true
                TaskCategoryFilter.CALLS -> tType == TaskType.CALL
                TaskCategoryFilter.VISITS -> tType == TaskType.VISIT
                TaskCategoryFilter.DOCS -> tType == TaskType.DOCS
                TaskCategoryFilter.KYC -> tType == TaskType.KYC
                TaskCategoryFilter.OVERDUE -> task.isOverdue()
            }
            prioOk && catOk
        }
    }

    val startOfToday = remember {
        Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
    }
    val endOfToday = remember { startOfToday + 24L * 60L * 60L * 1000L - 1L }

    val openTasksCount = allTasks.count { !it.completed && it.resolvedStatus != TaskProgressStatus.COMPLETED } +
        offlineTasks.size +
        if (offlineLeads.isNotEmpty()) 1 else 0
    val doneTodayCount = allTasks.count { task ->
        if (!task.completed && task.resolvedStatus != TaskProgressStatus.COMPLETED) return@count false
        val ms = task.completedAt?.toDate()?.time ?: task.updatedAt?.toDate()?.time ?: 0L
        ms in startOfToday..endOfToday
    }

    val overdueTasks = remember(filteredTasks, startOfToday) {
        filteredTasks.filter {
            !it.completed &&
                it.resolvedStatus != TaskProgressStatus.COMPLETED &&
                (it.dueAt?.toDate()?.time ?: Long.MAX_VALUE) < startOfToday
        }
    }
    val todayTasks = remember(filteredTasks, startOfToday, endOfToday) {
        filteredTasks.filter { task ->
            val isDone = task.completed || task.resolvedStatus == TaskProgressStatus.COMPLETED
            val dueMs = task.dueAt?.toDate()?.time ?: startOfToday
            val isToday = dueMs in startOfToday..endOfToday
            val isDoneToday = isDone && (task.completedAt?.toDate()?.time ?: dueMs) in startOfToday..endOfToday
            (!isDone && isToday) || isDoneToday
        }
    }
    val upcomingTasks = remember(filteredTasks, endOfToday) {
        filteredTasks.filter {
            !it.completed &&
                it.resolvedStatus != TaskProgressStatus.COMPLETED &&
                (it.dueAt?.toDate()?.time ?: 0L) > endOfToday
        }
    }
    val completedTasks = remember(filteredTasks) {
        filteredTasks.filter { it.completed || it.resolvedStatus == TaskProgressStatus.COMPLETED }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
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
                }

                if (canCreateTask) {
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { showCreateDialog = true }
                            .testTag("create_task_header_button"),
                        shape = RoundedCornerShape(50),
                        color = semantic.headerGlass
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Add,
                                contentDescription = "New task",
                                tint = semantic.onHeader,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "New Task",
                                style = MaterialTheme.typography.labelLarge,
                                color = semantic.onHeader,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(16.dp))

            // 3-segment pill tab switcher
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
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 110.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                item {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TaskCategoryFilter.entries.forEach { cf ->
                            val selected = cf == categoryFilter
                            Surface(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .clickable { categoryFilter = cf }
                                    .testTag("task_category_filter_${cf.name.lowercase()}"),
                                shape = RoundedCornerShape(50),
                                color = if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface,
                                border = BorderStroke(
                                    1.dp,
                                    if (selected) MaterialTheme.colorScheme.primary else semantic.cardBorder
                                )
                            ) {
                                Text(
                                    text = cf.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                                )
                            }
                        }
                    }
                }

                item {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        PriorityFilter.entries.forEach { pf ->
                            val selected = pf == priorityFilter
                            Surface(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .clickable { priorityFilter = pf }
                                    .testTag("task_priority_filter_${pf.name.lowercase()}"),
                                shape = RoundedCornerShape(50),
                                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
                                border = BorderStroke(
                                    1.dp,
                                    if (selected) MaterialTheme.colorScheme.primary else semantic.cardBorder
                                )
                            ) {
                                Text(
                                    text = pf.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                                )
                            }
                        }
                    }
                }

                when (selectedTab) {
                    TasksTab.TODAY -> {
                        if (offlineTasks.isNotEmpty()) {
                            item {
                                FlmsCard(cornerRadius = 20.dp) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            text = "Queued Offline Tasks (${offlineTasks.size})",
                                            style = MaterialTheme.typography.titleMedium,
                                            color = semantic.warningFg,
                                            fontWeight = FontWeight.Bold
                                        )
                                        TextButton(onClick = onRetrySync) { Text("Sync") }
                                    }
                                    offlineTasks.forEachIndexed { idx, qTask ->
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(vertical = 6.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(qTask.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                                Text(
                                                    text = listOfNotNull(
                                                        qTask.dueLabel.takeIf { it.isNotBlank() },
                                                        qTask.leadNumber.ifBlank { qTask.customerName }.takeIf { it.isNotBlank() },
                                                        "Pending sync"
                                                    ).joinToString(" · "),
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                            StatusPill(text = "QUEUED", bg = semantic.warningBg, fg = semantic.warningFg)
                                            TextButton(
                                                onClick = { onDeleteOfflineTask(qTask.localId) },
                                                modifier = Modifier.testTag("tasks_delete_offline_${qTask.localId}")
                                            ) {
                                                Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete queued task", tint = semantic.dangerFg, modifier = Modifier.size(18.dp))
                                            }
                                        }
                                        if (idx < offlineTasks.lastIndex) {
                                            HorizontalDivider(color = semantic.cardBorder)
                                        }
                                    }
                                }
                            }
                        }

                        if (overdueTasks.isNotEmpty()) {
                            item {
                                TaskGroupCard(
                                    title = "Overdue",
                                    titleColor = semantic.dangerFg,
                                    countText = "${overdueTasks.size} task${if (overdueTasks.size == 1) "" else "s"}",
                                    tasks = overdueTasks,
                                    canEditTask = canEditTask,
                                    onToggleTask = onToggleTask,
                                    onCycleProgress = { task ->
                                        val next = nextProgressStatus(task.resolvedStatus)
                                        onUpdateTaskProgress(task, next, "Status updated to ${next.label}")
                                    },
                                    onInspectTask = { inspectingTask = it },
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
                                    canEditTask = canEditTask,
                                    onRetrySync = onRetrySync,
                                    onOpenOutbox = onOpenOutbox,
                                    onToggleTask = onToggleTask,
                                    onCycleProgress = { task ->
                                        val next = nextProgressStatus(task.resolvedStatus)
                                        onUpdateTaskProgress(task, next, "Status updated to ${next.label}")
                                    },
                                    onInspectTask = { inspectingTask = it },
                                    onOpenLead = onOpenLead
                                )
                            }
                        } else if (overdueTasks.isEmpty() && offlineTasks.isEmpty()) {
                            item {
                                FlmsEmptyState(
                                    icon = Icons.Outlined.TaskAlt,
                                    title = "All caught up for today",
                                    subtitle = "Follow-ups, site visits, KYC checks, and custom tasks scheduled for today will appear here."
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
                                    subtitle = "Tap + New Task above or schedule a follow-up from any Lead Details screen."
                                )
                            }
                        } else {
                            item {
                                TaskGroupCard(
                                    title = "Upcoming",
                                    titleColor = MaterialTheme.colorScheme.onSurface,
                                    countText = "${upcomingTasks.size} task${if (upcomingTasks.size == 1) "" else "s"}",
                                    tasks = upcomingTasks,
                                    canEditTask = canEditTask,
                                    onToggleTask = onToggleTask,
                                    onCycleProgress = { task ->
                                        val next = nextProgressStatus(task.resolvedStatus)
                                        onUpdateTaskProgress(task, next, "Status updated to ${next.label}")
                                    },
                                    onInspectTask = { inspectingTask = it },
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
                                    canEditTask = canEditTask,
                                    onToggleTask = onToggleTask,
                                    onCycleProgress = { task ->
                                        val next = nextProgressStatus(task.resolvedStatus)
                                        onUpdateTaskProgress(task, next, "Status updated to ${next.label}")
                                    },
                                    onInspectTask = { inspectingTask = it },
                                    onOpenLead = onOpenLead
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showCreateDialog) {
        CreateSelfTaskDialog(
            availableLeads = availableLeads,
            onDismiss = { showCreateDialog = false },
            onSubmit = { title, desc, type, priority, dueTs, dueLabel, linkedLead ->
                val done: () -> Unit = { showCreateDialog = false }
                if (onCreateTaskWithLead != null) {
                    onCreateTaskWithLead(title, desc, type, priority, dueTs, dueLabel, linkedLead, done)
                } else {
                    onCreateTask(title, desc, type, priority, dueTs, dueLabel, done)
                }
            }
        )
    }

    inspectingTask?.let { task ->
        val historyEntries by remember(task.id) { observeTaskHistory(task.id) }
            .collectAsStateWithLifecycle(initialValue = emptyList())
        TaskDetailHistoryDialog(
            task = task,
            history = historyEntries,
            canEditTask = canEditTask,
            onDismiss = { inspectingTask = null },
            onUpdateStatus = { newStatus, note ->
                onUpdateTaskProgress(task, newStatus, note)
                inspectingTask = null
            },
            onReschedule = { dueTs, dueLabel, isSnooze, reason ->
                onRescheduleTask(task, dueTs, dueLabel, isSnooze, reason) {
                    inspectingTask = null
                }
            },
            onOpenLead = { leadId ->
                inspectingTask = null
                onOpenLead(leadId)
            }
        )
    }
}

private fun nextProgressStatus(current: TaskProgressStatus): TaskProgressStatus = when (current) {
    TaskProgressStatus.OPEN -> TaskProgressStatus.IN_PROGRESS
    TaskProgressStatus.IN_PROGRESS -> TaskProgressStatus.COMPLETED
    TaskProgressStatus.COMPLETED -> TaskProgressStatus.OPEN
}

@Composable
private fun TaskGroupCard(
    title: String,
    titleColor: Color,
    countText: String,
    tasks: List<FieldTask>,
    offlinePendingCount: Int = 0,
    canEditTask: Boolean = true,
    onRetrySync: () -> Unit = {},
    onOpenOutbox: () -> Unit = {},
    onToggleTask: (FieldTask) -> Unit,
    onCycleProgress: (FieldTask) -> Unit,
    onInspectTask: (FieldTask) -> Unit,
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
            val priority = TaskPriority.fromCode(task.priority)
            val progress = task.resolvedStatus
            val isDone = task.completed || progress == TaskProgressStatus.COMPLETED
            val overdue = task.isOverdue()

            val (prioBg, prioFg) = when (priority) {
                TaskPriority.URGENT -> semantic.dangerBg to semantic.dangerFg
                TaskPriority.HIGH -> semantic.warningBg to semantic.warningFg
                TaskPriority.MEDIUM -> semantic.infoBg to semantic.infoFg
                TaskPriority.LOW -> semantic.skyBg to semantic.skyFg
            }
            val (progBg, progFg) = when (progress) {
                TaskProgressStatus.COMPLETED -> semantic.successBg to semantic.successFg
                TaskProgressStatus.IN_PROGRESS -> semantic.warningBg to semantic.warningFg
                TaskProgressStatus.OPEN -> semantic.infoBg to semantic.infoFg
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .clickable(enabled = canEditTask) { onToggleTask(task) }
                            .testTag("task_toggle_${task.id}"),
                        contentAlignment = Alignment.Center
                    ) {
                        if (isDone) {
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
                            .clickable { onInspectTask(task) }
                            .padding(horizontal = 4.dp, vertical = 2.dp)
                            .testTag("task_row_${task.id}")
                    ) {
                        Text(
                            text = task.title,
                            style = MaterialTheme.typography.titleSmall.copy(
                                textDecoration = if (isDone) TextDecoration.LineThrough else TextDecoration.None
                            ),
                            color = if (isDone) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        val leadOrDesc = listOfNotNull(
                            task.leadNumber.ifBlank { task.customerName }.takeIf { it.isNotBlank() },
                            task.dueLabel.takeIf { it.isNotBlank() }
                        ).joinToString(" · ")
                        Text(
                            text = if (isDone) "Completed" else leadOrDesc.ifBlank { task.description.ifBlank { "General task" } },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    Spacer(modifier = Modifier.width(6.dp))
                    TaskTypeBadge(type = taskType)
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 48.dp, top = 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    StatusPill(text = priority.label, bg = prioBg, fg = prioFg)
                    Surface(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable(enabled = canEditTask) { onCycleProgress(task) }
                            .testTag("task_progress_${task.id}"),
                        shape = RoundedCornerShape(50),
                        color = progBg
                    ) {
                        Text(
                            text = progress.label,
                            style = MaterialTheme.typography.labelSmall,
                            color = progFg,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                        )
                    }
                    if (overdue) {
                        StatusPill(text = "Overdue", bg = semantic.dangerBg, fg = semantic.dangerFg)
                    }
                    if (task.leadId.isNotBlank()) {
                        Spacer(modifier = Modifier.weight(1f))
                        Text(
                            text = "Lead →",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { onOpenLead(task.leadId) }
                                .padding(horizontal = 6.dp, vertical = 4.dp)
                        )
                    }
                }
            }

            if (idx < tasks.lastIndex) {
                HorizontalDivider(color = semantic.cardBorder)
            }
        }
    }
}

@Composable
private fun CreateSelfTaskDialog(
    availableLeads: List<Lead> = emptyList(),
    onDismiss: () -> Unit,
    onSubmit: (String, String, TaskType, TaskPriority, Timestamp, String, Lead?) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var taskType by remember { mutableStateOf(TaskType.GENERAL) }
    var priority by remember { mutableStateOf(TaskPriority.MEDIUM) }
    var selectedLead by remember { mutableStateOf<Lead?>(null) }
    val slotOptions = remember {
        listOf(
            "In 2 hours" to 2L,
            "Today 5:00 PM" to 5L,
            "Tomorrow 11:00 AM" to 24L,
            "In 3 days" to 72L
        )
    }
    var selectedSlot by remember { mutableStateOf(slotOptions[1]) }
    var err by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Create New Task") },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                FlmsLabeledTextField(
                    label = "Task title",
                    value = title,
                    onValueChange = { title = it; err = null },
                    placeholder = "Collect audited financials",
                    testTag = "create_task_title_input"
                )
                FlmsLabeledTextField(
                    label = "Description (optional)",
                    value = description,
                    onValueChange = { description = it },
                    placeholder = "Details, checklist, or customer notes",
                    testTag = "create_task_desc_input"
                )
                if (availableLeads.isNotEmpty()) {
                    FlmsDropdownField(
                        label = "Link to lead (optional)",
                        selectedValue = selectedLead?.let { "${it.leadNumber} · ${it.customerName}" } ?: "General / No Lead",
                        placeholder = "General / No Lead",
                        options = listOf("General / No Lead") + availableLeads.take(30).map { "${it.leadNumber} · ${it.customerName}" },
                        onOptionSelected = { label ->
                            selectedLead = if (label == "General / No Lead") null
                            else availableLeads.firstOrNull { "${it.leadNumber} · ${it.customerName}" == label }
                        },
                        testTag = "create_task_lead_dropdown"
                    )
                }
                FlmsDropdownField(
                    label = "Task type",
                    selectedValue = taskType.label,
                    placeholder = "Select type",
                    options = TaskType.entries.filter { it != TaskType.SYNC }.map { it.label },
                    onOptionSelected = { label ->
                        taskType = TaskType.entries.firstOrNull { it.label == label } ?: TaskType.GENERAL
                    }
                )
                FlmsDropdownField(
                    label = "Priority",
                    selectedValue = priority.label,
                    placeholder = "Select priority",
                    options = TaskPriority.entries.map { it.label },
                    onOptionSelected = { label ->
                        priority = TaskPriority.entries.firstOrNull { it.label == label } ?: TaskPriority.MEDIUM
                    }
                )
                FlmsDropdownField(
                    label = "Due",
                    selectedValue = selectedSlot.first,
                    placeholder = "Select due time",
                    options = slotOptions.map { it.first },
                    onOptionSelected = { label ->
                        selectedSlot = slotOptions.firstOrNull { it.first == label } ?: slotOptions[1]
                    }
                )
                if (err != null) {
                    Text(err.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val trimmed = title.trim()
                    if (trimmed.length < 3) {
                        err = "Enter a task title (min 3 characters)"
                    } else {
                        val dueTs = Timestamp(Date(System.currentTimeMillis() + selectedSlot.second * 3600L * 1000L))
                        onSubmit(trimmed, description.trim(), taskType, priority, dueTs, selectedSlot.first, selectedLead)
                    }
                },
                modifier = Modifier.testTag("confirm_create_task_button")
            ) {
                Text("Create Task", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}

@Composable
private fun TaskDetailHistoryDialog(
    task: FieldTask,
    history: List<TaskHistoryEntry>,
    canEditTask: Boolean,
    onDismiss: () -> Unit,
    onUpdateStatus: (TaskProgressStatus, String) -> Unit,
    onReschedule: (Timestamp, String, Boolean, String) -> Unit,
    onOpenLead: (String) -> Unit
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    val fmt = remember { SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()) }
    var note by remember { mutableStateOf("") }
    var scheduleReason by remember { mutableStateOf("") }
    val slotOptions = remember {
        listOf(
            "+2h" to 2L,
            "Tomorrow 11 AM" to 24L,
            "+3 days" to 72L
        )
    }
    var customRescheduleDateMs by remember { mutableStateOf<Long?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(task.title, style = MaterialTheme.typography.titleLarge)
                Text(
                    text = "${TaskPriority.fromCode(task.priority).label} · ${task.resolvedStatus.label}" +
                        if (task.dueLabel.isNotBlank()) " · Due ${task.dueLabel}" else "",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .imePadding(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (task.description.isNotBlank()) {
                    Text(
                        text = task.description,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                if (task.assignedByName.isNotBlank()) {
                    Text(
                        text = "Assigned by: ${task.assignedByName}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (task.leadId.isNotBlank()) {
                    TextButton(onClick = { onOpenLead(task.leadId) }) {
                        Text("Open linked lead (${task.leadNumber.ifBlank { task.customerName }})")
                    }
                }
                if (canEditTask) {
                    HorizontalDivider(color = semantic.cardBorder)
                    FlmsLabeledTextField(
                        label = "Progress update note (optional)",
                        value = note,
                        onValueChange = { note = it },
                        placeholder = "Called customer / verified docs"
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        TaskProgressStatus.entries.forEach { st ->
                            val selected = task.resolvedStatus == st
                            Surface(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { onUpdateStatus(st, note.trim()) },
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
                            ) {
                                Text(
                                    text = st.label,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.padding(vertical = 8.dp, horizontal = 6.dp)
                                )
                            }
                        }
                    }

                    HorizontalDivider(color = semantic.cardBorder)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Schedule, contentDescription = null, modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Reschedule / Snooze", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                    }
                    FlmsLabeledTextField(
                        label = "Schedule note (optional)",
                        value = scheduleReason,
                        onValueChange = { scheduleReason = it },
                        placeholder = "Customer asked to call back tomorrow"
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        slotOptions.forEach { (slotLabel, hours) ->
                            TextButton(
                                onClick = {
                                    val ts = Timestamp(Date(System.currentTimeMillis() + hours * 3600L * 1000L))
                                    onReschedule(ts, slotLabel, hours <= 2L, scheduleReason.trim())
                                },
                                modifier = Modifier.testTag("task_snooze_${hours}h")
                            ) {
                                Text(if (hours <= 2L) "Snooze $slotLabel" else slotLabel)
                            }
                        }
                        TextButton(
                            onClick = {
                                val cal = Calendar.getInstance()
                                DatePickerDialog(
                                    context,
                                    { _, year, month, day ->
                                        val picked = Calendar.getInstance().apply {
                                            set(year, month, day, 11, 0, 0)
                                        }
                                        customRescheduleDateMs = picked.timeInMillis
                                        val label = SimpleDateFormat("dd MMM yyyy", Locale.getDefault()).format(picked.time)
                                        onReschedule(Timestamp(picked.time), label, false, scheduleReason.trim())
                                    },
                                    cal.get(Calendar.YEAR),
                                    cal.get(Calendar.MONTH),
                                    cal.get(Calendar.DAY_OF_MONTH)
                                ).apply {
                                    datePicker.minDate = System.currentTimeMillis()
                                }.show()
                            },
                            modifier = Modifier.testTag("task_reschedule_picker_button")
                        ) {
                            Text("Pick Date")
                        }
                    }
                }
                HorizontalDivider(color = semantic.cardBorder)
                Text("Activity history", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                if (history.isEmpty()) {
                    Text(
                        text = "No history entries yet.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    history.forEach { entry ->
                        val ts = entry.createdAt?.toDate()?.let { fmt.format(it) } ?: "Just now"
                        Text(
                            text = "$ts · ${entry.actorName.ifBlank { "System" }}: ${entry.action}" +
                                if (entry.note.isNotBlank()) " — ${entry.note}" else "",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )
}
