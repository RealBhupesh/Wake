package app.wakemate.privatealarm.alarms

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/**
 * Plays a generated two-tone wake pattern through an alarm-usage AudioTrack.
 *
 * The tone is generated in code rather than shipped as an asset: it is original,
 * needs no licence, and cannot be replaced by a remote URL. Audio attributes use
 * USAGE_ALARM, which follows the device's alarm volume and DND rules instead of
 * the ringer, and the level ramps up over the first seconds.
 */
class AlarmTonePlayer {

    private var track: AudioTrack? = null
    @Volatile private var playing = false
    private var thread: Thread? = null

    fun start(onAudioWritten: () -> Unit, onFailure: () -> Unit): Boolean {
        if (playing) return true
        val sampleRate = 44_100
        val minBuffer = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuffer <= 0) return false

        val created = try {
            AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build(),
                )
                .setBufferSizeInBytes(minBuffer * 2)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
        } catch (error: Throwable) {
            return false
        }

        track = created
        return try {
            created.play()
            playing = true
            thread = Thread({
                runCatching { pump(created, sampleRate, onAudioWritten) }
                if (playing && !Thread.currentThread().isInterrupted) onFailure()
            }, "wakemate-tone").apply {
                priority = Thread.MAX_PRIORITY
                start()
            }
            true
        } catch (error: Throwable) {
            playing = false
            release()
            false
        }
    }

    private fun pump(audioTrack: AudioTrack, sampleRate: Int, onAudioWritten: () -> Unit) {
        val frame = ShortArray(2048)
        var reported = false
        var elapsedFrames = 0L
        var phase = 0.0
        // Pattern: 440 Hz for 0.6 s, silence 0.25 s, 660 Hz for 0.6 s, silence 0.45 s.
        val pattern = doubleArrayOf(440.0, 0.0, 660.0, 0.0)
        val durations = doubleArrayOf(0.6, 0.25, 0.6, 0.45)
        var segment = 0
        var segmentFrames = 0L

        while (playing && !Thread.currentThread().isInterrupted) {
            for (index in frame.indices) {
                val elapsedSeconds = elapsedFrames.toDouble() / sampleRate
                val ramp = min(1.0, 0.15 + elapsedSeconds / 6.0)
                val frequency = pattern[segment]
                val value = if (frequency > 0.0) {
                    phase += 2.0 * PI * frequency / sampleRate
                    (sin(phase) * Short.MAX_VALUE * 0.55 * ramp).toInt().toShort()
                } else {
                    0.toShort()
                }
                frame[index] = value
                elapsedFrames += 1
                segmentFrames += 1
                if (segmentFrames >= (durations[segment] * sampleRate).toLong()) {
                    segment = (segment + 1) % pattern.size
                    segmentFrames = 0
                }
            }
            val written = audioTrack.write(frame, 0, frame.size)
            if (written <= 0) break
            if (!reported && audioTrack.playState == AudioTrack.PLAYSTATE_PLAYING) {
                reported = true
                onAudioWritten()
            }
        }
    }

    fun stop() {
        playing = false
        thread?.interrupt()
        thread = null
        release()
    }

    private fun release() {
        val current = track ?: return
        track = null
        runCatching {
            if (current.playState == AudioTrack.PLAYSTATE_PLAYING) {
                current.pause()
                current.flush()
            }
        }
        runCatching { current.release() }
    }

    companion object {
        /** True when the device is at zero alarm volume, which the app reports instead of pretending. */
        fun alarmVolumeIsZero(audioManager: AudioManager): Boolean {
            val volume = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                audioManager.getStreamVolume(AudioManager.STREAM_ALARM)
            } else {
                @Suppress("DEPRECATION")
                audioManager.getStreamVolume(AudioManager.STREAM_ALARM)
            }
            return volume == 0
        }
    }
}
