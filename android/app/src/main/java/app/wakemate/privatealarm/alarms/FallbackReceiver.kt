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

                val now = System.currentTimeMillis()
                // Reschedule even if this occurrence overlaps an active remote alarm.
                LocalFallbackScheduler.reschedule(context, authority, now + 60_000)
                val local = with(application.container.repository) { authority.local() }
                val today = RemoteCommandValidator.windowKey(local, now)
                    ?: LocalDate.now(ZoneId.of(authority.timezone)).toString()
                if (AlarmPlaybackService.isRinging() || authority.awakeWindow == today) return@launch
                val start = Intent(context, AlarmPlaybackService::class.java).apply {
                    action = AlarmPlaybackService.ACTION_FALLBACK
                    putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, today)
                    putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, "fallback-$now")
                }
                try {
                    ContextCompat.startForegroundService(context, start)
                } catch (error: Exception) {
                    AlarmNotifications.degraded(context, "The fallback alarm could not start.")
                }

            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_FALLBACK = "app.wakemate.alarm.FALLBACK"
    }
}
