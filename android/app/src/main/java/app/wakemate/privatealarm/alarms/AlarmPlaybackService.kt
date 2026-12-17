package app.wakemate.privatealarm.alarms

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

    // All slot changes, including Stop, execute on the main looper. I/O suspends;
    // a stop delivered while authorization is suspended cancels startup.
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val player = AlarmTonePlayer()
    private val container get() = application.wakeMate.container
    private val repository get() = container.repository
    private var startup: Job? = null
    private var watchdog: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var focusRequest: AudioFocusRequest? = null
    private var ending = false
    private var source: String? = null
    private var latestStart = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStart = startId
        val action = intent?.action
        val id = intent?.getStringExtra(EXTRA_ATTEMPT_ID)
        val session = intent?.getStringExtra(EXTRA_SESSION_ID)
        val active = activeId.value
        when {
            action == ACTION_STOP || action == ACTION_AWAKE -> {
                if (active != null && id == active) {
                    val awake = action == ACTION_AWAKE && source == ACTION_START
                    finish(if (awake) "AWAKE_CONFIRMED" else "STOPPED", if (awake) "owner_confirmed" else "local_stop")
                } else if (active == null && !ending) stopSelf(startId)
            }
            action !in setOf(ACTION_TEST, ACTION_FALLBACK, ACTION_START) || id.isNullOrBlank() || session.isNullOrBlank() ->
                if (active == null && !ending) stopSelf(startId)
            active != null || ending -> {
                if (action == ACTION_START && id != active) record(id, "FAILED", "already_ringing")
            }
            else -> startAlarm(checkNotNull(action), id, session)
        }
        return START_NOT_STICKY
    }

    private fun startAlarm(action: String, id: String, session: String) {
        source = action
        activeId.value = id
        val label = when (action) {
            ACTION_TEST -> "Test alarm"
            ACTION_FALLBACK -> "Local backup"
            else -> null
        }
        try {
            val notification = AlarmNotifications.alarmNotification(this, session, id, label)
            ServiceCompat.startForeground(
                this, AlarmNotifications.NOTIFICATION_ALARM, notification,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0,
            )
        } catch (error: Exception) {
            finish("FAILED", "foreground_service_failed")
            AlarmNotifications.degraded(this, "Android refused to start the alarm service.")
            return
        }

        startup = scope.launch {
            try {
                val settings = container.prefs.snapshot()
                val command = if (action == ACTION_START) repository.commandForPlayback(session, id) else null
                val time = System.currentTimeMillis()
                val duration = when (action) {
                    ACTION_TEST -> 5_000L
                    ACTION_FALLBACK -> {
                        if (!settings.fallbackEnabled || settings.awakeWindow == session) 0L
                        else settings.maxRingSeconds.coerceIn(1, 90) * 1_000L
                    }
                    else -> if (command != null && time < command.expiresAtMs)
                        RemoteCommandValidator.remainingMillis(command, time) else 0L
                }
                if (duration <= 0L) {
                    finish("REJECTED", "authority_changed")
                    return@launch
                }
                val readiness = AlarmReadiness.read(this@AlarmPlaybackService)
                val blocked = when {
                    !readiness.notifications -> "notifications_blocked"
                    !readiness.alarmVolumeAudible -> "alarm_volume_zero"
                    !readiness.dndAllowsAlarms -> "dnd_active"
                    else -> null
                }
                if (blocked != null) {
                    finish("FAILED", blocked)
                    AlarmNotifications.degraded(this@AlarmPlaybackService, "Check notifications, alarm volume and Do Not Disturb.")
                    return@launch
                }
                requestFocus()
                acquireWakeLock()
                val deadline = SystemClock.elapsedRealtime() + duration
                val started = player.start(
                    onAudioWritten = {
                        scope.launch {
                            if (command != null && activeId.value == id) record(id, "RINGING", "player_started")
                        }
                    },
                    onFailure = { scope.launch { if (activeId.value == id) finish("FAILED", "audio_write_failed") } },
                )
                if (!started) {
                    finish("FAILED", "player_start_failed")
                    AlarmNotifications.degraded(this@AlarmPlaybackService, "The alarm tone could not start.")
                    return@launch
                }
                // Independent of storage, network, and wall clock changes.
                watchdog = scope.launch {
                    delay((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0))
                    if (activeId.value == id) finish("TIMED_OUT", "timeout")
                }
                if (action != ACTION_TEST) {
                    while (activeId.value == id) {
                        val current = container.prefs.snapshot()
                        if (command != null) {
                            val authority = with(repository) { current.local() }
                            val now = System.currentTimeMillis()
                            if (!authority.armed || authority.remoteBlockedLocally || authority.deviceId != command.deviceId ||
                                authority.registrationEpoch != command.registrationEpoch || authority.pairId != command.pairId ||
                                authority.pairEpoch != command.pairEpoch || authority.policyRevision != command.policyRevision ||
                                !RemoteCommandValidator.isWithinWindow(authority, now)) {
                                finish("STOPPED", "disarmed")
                                return@launch
                            }
                        } else if (!current.fallbackEnabled) {
                            finish("STOPPED", "backup_disabled")
                            return@launch
                        }
                        delay(250)
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                finish("FAILED", "playback_error")
            }
        }
    }

    private fun record(id: String, type: String, reason: String) {
        scope.launch { runCatching { repository.transition(id, type, reason) } }
    }

    private fun silence() {
        watchdog?.cancel()
        startup?.cancel()
        player.stop()
        runCatching { abandonFocus() }
        releaseWakeLock()
        activeId.value = null
    }

    private fun finish(type: String, reason: String) {
        val id = activeId.value ?: return
        ending = true
        silence()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        scope.launch {
            if (source == ACTION_START) runCatching { repository.transition(id, type, reason) }
            ending = false
            stopSelf(latestStart)
        }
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
        val id = activeId.value
        silence()
        scope.cancel()
        if (id != null && source == ACTION_START) {
            val repo = repository
            CoroutineScope(Dispatchers.IO).launch {
                runCatching { repo.transition(id, "INTERRUPTED", "service_destroyed") }
            }
        }
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "app.wakemate.alarm.START"
        const val ACTION_TEST = "app.wakemate.alarm.TEST"
        const val ACTION_FALLBACK = "app.wakemate.alarm.BACKUP"
        const val ACTION_STOP = "app.wakemate.alarm.STOP"
        const val ACTION_AWAKE = "app.wakemate.alarm.AWAKE"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_ATTEMPT_ID = "attempt_id"

        private val activeId = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)
        val active: kotlinx.coroutines.flow.StateFlow<String?> = activeId

        fun isRinging(): Boolean = activeId.value != null

        fun stop(context: Context, attempt: String? = activeId.value, awake: Boolean = false) {
            if (attempt == null || attempt != activeId.value) return
            val intent = Intent(context, AlarmPlaybackService::class.java).apply {
                action = if (awake) ACTION_AWAKE else ACTION_STOP
                putExtra(EXTRA_ATTEMPT_ID, attempt)
            }
            runCatching { context.startService(intent) }.onFailure {
                if (attempt == activeId.value) context.stopService(intent)
            }
        }
    }
}
