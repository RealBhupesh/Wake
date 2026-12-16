package app.wakemate.privatealarm.alarms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import app.wakemate.privatealarm.app.WakeMateApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/**
 * Fires the owner-configured local fallback through the same playback service as a
 * remote alarm, so audio can never stack. It also reschedules the next occurrence.
 */
class FallbackReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_FALLBACK) return
        val application = context.applicationContext as WakeMateApplication
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val pending = goAsync()

        scope.launch {
            try {
                val authority = application.container.prefs.snapshot()
                if (!authority.fallbackEnabled) return@launch
                if (AlarmPlaybackService.isRinging()) return@launch

                val now = System.currentTimeMillis()
                val today = LocalDate.now(ZoneId.of(authority.timezone))
                val start = Intent(context, AlarmPlaybackService::class.java).apply {
                    action = AlarmPlaybackService.ACTION_START
                    putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, "fallback-$today")
                    putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, "fallback-$now")
                    putExtra(AlarmPlaybackService.EXTRA_RING_SECONDS, authority.maxRingSeconds)
                    putExtra(AlarmPlaybackService.EXTRA_SENDER, "Your fallback alarm")
                }
                try {
                    ContextCompat.startForegroundService(context, start)
                } catch (error: Exception) {
                    AlarmNotifications.degraded(context, "The fallback alarm could not start.")
                }

                LocalFallbackScheduler.reschedule(context, authority, now + 60_000)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_FALLBACK = "app.wakemate.alarm.FALLBACK"
    }
}
