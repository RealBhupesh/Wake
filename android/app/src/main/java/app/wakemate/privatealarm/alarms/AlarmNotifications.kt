package app.wakemate.privatealarm.alarms

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import app.wakemate.privatealarm.R

/**
 * Notification channels and the alarm notification. The alarm notification always
 * carries a Stop action, so the user can silence it even when the OS denies the
 * full-screen activity.
 */
object AlarmNotifications {

    const val CHANNEL_ALARM = "wakemate_alarm"
    const val CHANNEL_STATUS = "wakemate_status"
    const val NOTIFICATION_ALARM = 1001
    const val NOTIFICATION_DEGRADED = 1002

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return

        val alarm = NotificationChannel(
            CHANNEL_ALARM,
            context.getString(R.string.channel_alarm_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.channel_alarm_description)
            setSound(null, null) // the foreground service plays the actual audio
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        val status = NotificationChannel(
            CHANNEL_STATUS,
            context.getString(R.string.channel_status_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply { description = context.getString(R.string.channel_status_description) }

        manager.createNotificationChannel(alarm)
        manager.createNotificationChannel(status)
    }

    fun alarmNotification(context: Context, sessionId: String, attemptId: String, senderName: String?): Notification {
        val openIntent = Intent(context, RingingActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(RingingActivity.EXTRA_SESSION_ID, sessionId)
            putExtra(RingingActivity.EXTRA_ATTEMPT_ID, attemptId)
            putExtra(RingingActivity.EXTRA_SENDER, senderName)
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            attemptId.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = Intent(context, AlarmPlaybackService::class.java).apply {
            action = AlarmPlaybackService.ACTION_STOP
            putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, attemptId)
            putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, sessionId)
        }
        val stopPending = PendingIntent.getService(
            context,
            attemptId.hashCode() + 1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(context, CHANNEL_ALARM)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle(context.getString(R.string.alarm_notification_title))
            .setContentText(senderName ?: "Remote wake-up")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            // No setSilent here: the channel already carries no sound, and a silent
            // notification can lose its heads-up, which is the fallback when the
            // full-screen intent is denied.
            .apply { if (canUseFullScreen(context)) setFullScreenIntent(contentIntent, true) }
            .setContentIntent(contentIntent)
            .addAction(0, context.getString(R.string.alarm_notification_stop), stopPending)
            .build()
    }

    /** Full-screen intents can be denied on Android 14+; the app must cope. */
    fun canUseFullScreen(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        return manager.canUseFullScreenIntent()
    }

    /** Honest degraded notice when playback could not start. */
    fun degraded(context: Context, reason: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            android.content.pm.PackageManager.PERMISSION_GRANTED) return
        val notification = NotificationCompat.Builder(context, CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle("Alarm could not start")
            .setContentText(reason)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .build()
        runCatching {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_DEGRADED, notification)
        }
    }
}
