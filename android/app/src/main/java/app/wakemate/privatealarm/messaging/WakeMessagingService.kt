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
import kotlinx.coroutines.withTimeoutOrNull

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
        runBlocking {
            withTimeoutOrNull(15_000) {
                runCatching { application.wakeMate.container.repository.registerDevice(token) }
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        if (data.isEmpty()) return
        if (data["type"] != "REMOTE_ALARM") return

        when (val parsed = RemoteCommandValidator.parse(data)) {
            is CommandCheck.Rejected -> return
            is CommandCheck.Accepted -> runBlocking {
                withTimeoutOrNull(15_000) { handle(parsed.command) }
            }
        }
    }

    private suspend fun handle(command: RemoteCommand) {
        val repository = application.wakeMate.container.repository
        val now = System.currentTimeMillis()
        val reservation = repository.reserveAttempt(command, now)
        if (!reservation.reserved) {
            repository.queueAck(command.sessionId, command.attemptId, "REJECTED", now, reservation.reason)
            return
        }
        repository.queueAck(command.sessionId, command.attemptId, "RECEIVED", now, null)

        val intent = Intent(this, AlarmPlaybackService::class.java).apply {
            action = AlarmPlaybackService.ACTION_START
            putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, command.sessionId)
            putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, command.attemptId)
            putExtra(AlarmPlaybackService.EXTRA_RING_SECONDS, command.maxRingSeconds)
        }
        try {
            ContextCompat.startForegroundService(this, intent)
        } catch (error: Exception) {
            val blocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                error is ForegroundServiceStartNotAllowedException
            val reason = if (blocked) "foreground_service_blocked" else "service_start_failed"
            val at = System.currentTimeMillis()
            repository.finishAttempt(command.attemptId, "FAILED", reason, at)
            repository.queueAck(command.sessionId, command.attemptId, "FAILED", at, reason)
            AlarmNotifications.degraded(
                this,
                "Android did not allow the alarm to start. Open WakeMate and check setup.",
            )
        }
    }
}
