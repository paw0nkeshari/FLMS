package com.example.service

import android.util.Log
import com.example.R
import com.example.util.FlmsNotificationHelper
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class FlmsMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val uid = Firebase.auth.currentUser?.uid ?: return
        runCatching {
            val db = FirebaseFirestore.getInstance(
                applicationContext.getString(R.string.firestore_database_id)
            )
            db.collection("users").document(uid).update(
                mapOf(
                    "fcmToken" to token.take(512),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
        }.onFailure { err ->
            Log.w(TAG, "Unable to persist refreshed FCM token", err)
        }
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val title = remoteMessage.notification?.title
            ?: remoteMessage.data["title"]
            ?: "FLMS Update"
        val body = remoteMessage.notification?.body
            ?: remoteMessage.data["message"]
            ?: remoteMessage.data["body"]
            ?: "You have a new lead or follow-up update."
        val alertType = remoteMessage.data["alertType"].orEmpty()
        val isOverdue = alertType.equals("TASK_OVERDUE", ignoreCase = true)

        FlmsNotificationHelper.showAlertNotification(
            context = applicationContext,
            notificationId = (System.currentTimeMillis() % Int.MAX_VALUE).toInt(),
            title = title,
            message = body,
            isOverdue = isOverdue
        )
    }

    private companion object {
        const val TAG = "FlmsFCM"
    }
}
