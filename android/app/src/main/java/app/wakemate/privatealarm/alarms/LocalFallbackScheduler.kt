package app.wakemate.privatealarm.alarms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs

/**
 * The owner-controlled local fallback. Exact scheduling is used only when the
 * platform grants it; otherwise the alarm is approximate and the UI says so.
 * Nothing here depends on the network or on a remote command.
 */
object LocalFallbackScheduler {

    private const val REQUEST_CODE = 4201

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, FallbackReceiver::class.java).apply {
            action = FallbackReceiver.ACTION_FALLBACK
        }
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val manager = context.getSystemService(AlarmManager::class.java) ?: return false
        return manager.canScheduleExactAlarms()
    }

    /** Schedules the next occurrence, or cancels when disabled. Returns the next fire instant. */
    fun reschedule(context: Context, authority: ReceiverPrefs.Authority, nowMs: Long = System.currentTimeMillis()): Long? {
        val manager = context.getSystemService(AlarmManager::class.java) ?: return null
        val pending = pendingIntent(context)

        if (!authority.fallbackEnabled) {
            manager.cancel(pending)
            return null
        }
        val next = NextOccurrence.next(nowMs, authority.fallbackMinute, authority.fallbackDays, authority.timezone)
            ?: run {
                manager.cancel(pending)
                return null
            }

        try {
            if (canScheduleExact(context)) {
                val showIntent = Intent(context, app.wakemate.privatealarm.app.MainActivity::class.java)
                val showPending = PendingIntent.getActivity(
                    context,
                    REQUEST_CODE + 1,
                    showIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(next, showPending), pending)
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
            }
        } catch (error: SecurityException) {
            // Exact-alarm access revoked between the check and the call.
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
        }
        return next
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java)?.cancel(pendingIntent(context))
    }
}
