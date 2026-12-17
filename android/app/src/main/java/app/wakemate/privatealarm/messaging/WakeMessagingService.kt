package app.wakemate.privatealarm.messaging

import android.app.ForegroundServiceStartNotAllowedException
import android.content.Intent
import android.os.Build
import androidx.core.content.ContextCompat
import app.wakemate.privatealarm.alarms.AlarmNotifications
import app.wakemate.privatealarm.alarms.AlarmPlaybackService
import app.wakemate.privatealarm.alarms.CommandCheck
import app.wakemate.privatealarm.alarms.RemoteCommand
import app.wakemate.privatealarm.alarms.RemoteCommandValidator
import app.wakemate.privatealarm.app.wakeMate
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.runBlocking

/**
 * Receives the data-only alarm command. This service only validates and reserves;
 * playback belongs to AlarmPlaybackService. Nothing here trusts the payload.
 *
 * Both callbacks block until their work is done: FirebaseMessagingService stops the
 * process shortly after the callback returns, so handing the work to a detached
 * coroutine can lose the command entirely.
 */
class WakeMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        // Retrieve the current token at execution time. A stale WorkManager retry
        // must never overwrite a newer token or replace another owner's phone.
        app.wakemate.privatealarm.work.TokenWorker.enqueue(application)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        if (data.isEmpty()) return
        if (data["type"] != "REMOTE_ALARM") return

        when (val parsed = RemoteCommandValidator.parse(data)) {
            is CommandCheck.Rejected -> return
            is CommandCheck.Accepted -> runBlocking {
                runCatching { handle(parsed.command, message.priority == RemoteMessage.PRIORITY_HIGH) }
                    .onFailure { AlarmNotifications.degraded(this@WakeMessagingService, "Could not verify the wake-up request.") }
            }
        }
    }

    private suspend fun handle(command: RemoteCommand, highPriority: Boolean) {
        val repository = application.wakeMate.container.repository
        if (!repository.reserveAttempt(command)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !highPriority) {
            repository.transition(command.attemptId, "FAILED", "priority_downgraded")
            AlarmNotifications.degraded(this, "Delivery was delayed. Check your backup alarm.")
            return
        }
        val intent = Intent(this, AlarmPlaybackService::class.java).apply {
            action = AlarmPlaybackService.ACTION_START
            putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, command.sessionId)
            putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, command.attemptId)
        }
        try {
            ContextCompat.startForegroundService(this, intent)
        } catch (error: Exception) {
            val blocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                error is ForegroundServiceStartNotAllowedException
            val reason = if (blocked) "foreground_service_blocked" else "service_start_failed"
            repository.transition(command.attemptId, "FAILED", reason)
            AlarmNotifications.degraded(
                this,
                "Android did not allow the alarm to start. Open WakeMate and check setup.",
            )
        }
    }
}
