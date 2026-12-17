package app.wakemate.privatealarm.boot

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.wakemate.privatealarm.alarms.LocalFallbackScheduler
import app.wakemate.privatealarm.app.WakeMateApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Restores only future, explicitly enabled fallback alarms after boot, a time zone
 * change or an exact-alarm permission change. It never starts playback and never
 * replays an old remote command.
 */
class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_TIME_CHANGED, AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> Unit
            else -> return
        }
        val application = context.applicationContext as WakeMateApplication
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val pending = goAsync()

        scope.launch {
            try {
                val authority = application.container.prefs.snapshot()
                LocalFallbackScheduler.reschedule(context, authority)
            } finally {
                pending.finish()
            }
        }
    }
}
