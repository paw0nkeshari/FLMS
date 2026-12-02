package com.example.util

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.MainActivity
import com.example.R

object FlmsNotificationHelper {
    const val CHANNEL_ALERTS = "flms_alerts"
    const val CHANNEL_OVERDUE = "flms_overdue"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val alertsChannel = NotificationChannel(
                CHANNEL_ALERTS,
                "Lead & KYC Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Manager approvals, KYC rejections, and lead reassignments"
            }
            val overdueChannel = NotificationChannel(
                CHANNEL_OVERDUE,
                "Overdue Follow-ups",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Reminders for overdue customer follow-up tasks"
            }
            manager.createNotificationChannels(listOf(alertsChannel, overdueChannel))
        }
    }

    fun showAlertNotification(
        context: Context,
        notificationId: Int,
        title: String,
        message: String,
        isOverdue: Boolean = false
    ) {
        ensureChannels(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val channelId = if (isOverdue) CHANNEL_OVERDUE else CHANNEL_ALERTS
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentTitle(title.ifBlank { "FLMS Alert" })
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setPriority(if (isOverdue) NotificationCompat.PRIORITY_DEFAULT else NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        runCatching {
            NotificationManagerCompat.from(context).notify(notificationId, builder.build())
        }
    }
}
