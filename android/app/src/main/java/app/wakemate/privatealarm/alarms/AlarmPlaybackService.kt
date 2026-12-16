package app.wakemate.privatealarm.alarms

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import app.wakemate.privatealarm.app.wakeMate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The only component that can make a sound. Non-exported, re-validates authority
 * immediately before playback, allows a single instance, and enforces a hard
 * monotonic timeout.
 */
class AlarmPlaybackService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val player = AlarmTonePlayer()
    private var timeoutJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var sessionId: String = ""
    private var attemptId: String = ""
    private var focusRequest: AudioFocusRequest? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> stopAlarm(STOPPED, "local_stop")
            ACTION_SNOOZE -> stopAlarm(STOPPED, "local_snooze")
            ACTION_AWAKE -> confirmAwake()
            ACTION_START -> startAlarm(intent)
            else -> {
                // Unknown action: refuse to do anything.
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    private fun startAlarm(intent: Intent) {
        sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty()
        attemptId = intent.getStringExtra(EXTRA_ATTEMPT_ID).orEmpty()
        val senderName = intent.getStringExtra(EXTRA_SENDER)
        val requestedSeconds = intent.getIntExtra(EXTRA_RING_SECONDS, 90)

        if (attemptId.isBlank() || sessionId.isBlank()) {
            stopSelf()
            return
        }
        if (activeAttemptId != null && activeAttemptId != attemptId) {
            // One playback instance: a second, unrelated alarm never stacks audio.
            stopSelf()
            return
        }
        activeAttemptId = attemptId

        val notification = AlarmNotifications.alarmNotification(this, sessionId, attemptId, senderName)
        try {
            ServiceCompat.startForeground(
                this,
                AlarmNotifications.NOTIFICATION_ALARM,
                notification,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                } else {
                    0
                },
            )
        } catch (error: Exception) {
            activeAttemptId = null
            AlarmNotifications.degraded(this, "Android refused to start the alarm service.")
            stopSelf()
            return
        }

        val repository = application.wakeMate.container.repository
        scope.launch {
            val authority = repository.localAuthority()
            val now = System.currentTimeMillis()
            val stillAllowed = authority.armed &&
                !authority.remoteBlockedLocally &&
                RemoteCommandValidator.isWithinWindow(authority, now)
            if (!stillAllowed) {
                repository.finishAttempt(attemptId, "REJECTED", "authority_changed", now)
                repository.queueAck(sessionId, attemptId, "REJECTED", now, "authority_changed")
                stopAlarmInternal()
                return@launch
            }

            val audioManager = getSystemService(AudioManager::class.java)
            val silent = audioManager != null && AlarmTonePlayer.alarmVolumeIsZero(audioManager)
            val dndActive = isDndActive()
            // Take transient focus so music ducks or pauses instead of playing over
            // the alarm. Failure is not fatal: the alarm still plays.
            requestFocus()
            if (!player.start()) {
                repository.finishAttempt(attemptId, "FAILED", "player_start_failed", now)
                repository.queueAck(sessionId, attemptId, "FAILED", now, "player_start_failed")
                AlarmNotifications.degraded(this@AlarmPlaybackService, "The alarm tone could not start.")
                stopAlarmInternal()
                return@launch
            }

            acquireWakeLock()
            repository.markRinging(attemptId, now)
            val reason = when {
                silent -> "alarm_volume_zero"
                dndActive -> "dnd_active"
                else -> "player_started"
            }
            repository.queueAck(sessionId, attemptId, "RINGING", now, reason)
            // The full-screen intent on the alarm notification is the supported way
            // to raise the lock-screen UI. Starting an activity directly from a
            // background service is blocked on Android 10+, so it is not attempted.

            val seconds = requestedSeconds.coerceIn(1, 90)
            timeoutJob?.cancel()
            timeoutJob = scope.launch {
                val started = SystemClock.elapsedRealtime()
                while (SystemClock.elapsedRealtime() - started < seconds * 1000L) {
                    delay(500)
                    val current = repository.localAuthority()
                    if (!current.armed || current.remoteBlockedLocally) {
                        stopAlarm(STOPPED, "disarmed")
                        return@launch
                    }
                }
                stopAlarm(TIMED_OUT, "timeout")
            }
        }
    }

    private fun confirmAwake() {
        val repository = application.wakeMate.container.repository
        val now = System.currentTimeMillis()
        scope.launch {
            repository.confirmAwake(sessionId, attemptId, now)
            repository.queueAck(sessionId, attemptId, "AWAKE_CONFIRMED", now, "owner_confirmed")
            stopAlarmInternal()
        }
    }

    private fun stopAlarm(state: String, reason: String) {
        val repository = application.wakeMate.container.repository
        val now = System.currentTimeMillis()
        scope.launch {
            if (attemptId.isNotBlank()) {
                repository.finishAttempt(attemptId, state, reason, now)
                repository.queueAck(sessionId, attemptId, state, now, reason)
            }
            stopAlarmInternal()
        }
    }

    private fun stopAlarmInternal() {
        timeoutJob?.cancel()
        player.stop()
        abandonFocus()
        releaseWakeLock()
        activeAttemptId = null
        runCatching {
            NotificationManagerCompat.from(this).cancel(AlarmNotifications.NOTIFICATION_ALARM)
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun isDndActive(): Boolean {
        val manager = getSystemService(NotificationManager::class.java) ?: return false
        return manager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
    }

    private fun requestFocus() {
        val manager = getSystemService(AudioManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                .setWillPauseWhenDucked(false)
                .setOnAudioFocusChangeListener { }
                .build()
            focusRequest = request
            manager.requestAudioFocus(request)
        } else {
            @Suppress("DEPRECATION")
            manager.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        }
    }

    private fun abandonFocus() {
        val manager = getSystemService(AudioManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { manager.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            manager.abandonAudioFocus(null)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock != null) return
        val power = getSystemService(PowerManager::class.java) ?: return
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wakemate:alarm").apply {
            setReferenceCounted(false)
            acquire(120_000L)
        }
    }

    private fun releaseWakeLock() {
        runCatching { wakeLock?.takeIf { it.isHeld }?.release() }
        wakeLock = null
    }

    override fun onDestroy() {
        timeoutJob?.cancel()
        player.stop()
        abandonFocus()
        releaseWakeLock()
        if (activeAttemptId == attemptId) activeAttemptId = null
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "app.wakemate.alarm.START"
        const val ACTION_STOP = "app.wakemate.alarm.STOP"
        const val ACTION_SNOOZE = "app.wakemate.alarm.SNOOZE"
        const val ACTION_AWAKE = "app.wakemate.alarm.AWAKE"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_ATTEMPT_ID = "attempt_id"
        const val EXTRA_SENDER = "sender"
        const val EXTRA_RING_SECONDS = "ring_seconds"

        const val STOPPED = "STOPPED"
        const val TIMED_OUT = "TIMED_OUT"

        @Volatile private var activeAttemptId: String? = null

        fun isRinging(): Boolean = activeAttemptId != null

        fun stop(context: Context) {
            val intent = Intent(context, AlarmPlaybackService::class.java).apply { action = ACTION_STOP }
            runCatching { context.startService(intent) }
        }
    }
}
