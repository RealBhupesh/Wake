package app.wakemate.privatealarm.alarms

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * Pure next-occurrence math for the local fallback alarm, kept separate from
 * AlarmManager so it can be unit tested, including across DST changes.
 */
object NextOccurrence {

    /** Next instant strictly after [fromMs] on an allowed local day at [minuteOfDay]. */
    fun next(fromMs: Long, minuteOfDay: Int, allowedDays: Set<Int>, timezone: String): Long? {
        if (allowedDays.isEmpty()) return null
        val zone = runCatching { ZoneId.of(timezone) }.getOrNull() ?: return null
        val hour = minuteOfDay / 60
        val minute = minuteOfDay % 60
        val start = ZonedDateTime.ofInstant(Instant.ofEpochMilli(fromMs), zone)

        for (delta in 0..8) {
            val day = start.toLocalDate().plusDays(delta.toLong())
            val weekday = day.dayOfWeek.value % 7
            if (!allowedDays.contains(weekday)) continue
            val candidate = ZonedDateTime.of(day, LocalTime.of(hour, minute), zone)
            val instant = candidate.toInstant().toEpochMilli()
            if (instant > fromMs) return instant
        }
        return null
    }
}
