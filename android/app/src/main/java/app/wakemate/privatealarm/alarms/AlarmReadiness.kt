package app.wakemate.privatealarm.alarms

import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import app.wakemate.privatealarm.network.ReadinessPayload

/** Observe system state. Never modify volume, DND, notification channels or special access. */
object AlarmReadiness {
    fun read(context: Context): ReadinessPayload {
        val notifications = context.getSystemService(NotificationManager::class.java)
        val audio = context.getSystemService(AudioManager::class.java)
        val channel = notifications?.getNotificationChannel(AlarmNotifications.CHANNEL_ALARM)
        val allowed = when (notifications?.currentInterruptionFilter) {
            NotificationManager.INTERRUPTION_FILTER_ALL, NotificationManager.INTERRUPTION_FILTER_ALARMS -> true
            NotificationManager.INTERRUPTION_FILTER_PRIORITY -> runCatching {
                Build.VERSION.SDK_INT >= 28 &&
                    (checkNotNull(notifications).notificationPolicy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS) != 0
            }.getOrDefault(false)
            else -> false
        }
        return ReadinessPayload(
            notifications = notifications?.areNotificationsEnabled() == true && channel != null &&
                channel.importance != NotificationManager.IMPORTANCE_NONE,
            foregroundService = context.checkSelfPermission("android.permission.FOREGROUND_SERVICE") ==
                android.content.pm.PackageManager.PERMISSION_GRANTED || Build.VERSION.SDK_INT < 28,
            fullScreen = AlarmNotifications.canUseFullScreen(context),
            exactAlarm = LocalFallbackScheduler.canScheduleExact(context),
            dndAllowsAlarms = allowed,
            alarmVolumeAudible = audio != null && !AlarmTonePlayer.alarmVolumeIsZero(audio),
        )
    }
}
