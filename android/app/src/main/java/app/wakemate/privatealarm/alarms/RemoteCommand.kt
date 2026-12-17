package app.wakemate.privatealarm.alarms

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * The only thing a push may ever do: ask for one alarm attempt. Everything here
 * is pure Kotlin so the rules can be unit tested without Android.
 */
data class RemoteCommand(
    val sessionId: String,
    val attemptId: String,
    val sequence: Int,
    val pairId: String,
    val pairEpoch: Int,
    val policyRevision: Int,
    val deviceId: String,
    val registrationEpoch: Int,
    val issuedAtMs: Long,
    val expiresAtMs: Long,
    val maxRingSeconds: Int,
)

data class LocalAuthority(
    val deviceId: String?,
    val registrationEpoch: Int,
    val pairId: String?,
    val pairEpoch: Int,
    val policyRevision: Int,
    val armed: Boolean,
    val remoteBlockedLocally: Boolean,
    val allowedDays: Set<Int>,
    val startMinute: Int,
    val endMinute: Int,
    val timezone: String,
    val maxRingSeconds: Int = 90,
)

sealed interface CommandCheck {
    data class Accepted(val command: RemoteCommand) : CommandCheck
    data class Rejected(val reason: String) : CommandCheck
}

object RemoteCommandValidator {

    private const val SUPPORTED_VERSION = "1"
    private const val SUPPORTED_TYPE = "REMOTE_ALARM"
    private const val MAX_CLOCK_SKEW_MS = 5_000L
    private const val MAX_VALIDITY_MS = 30_000L
    private val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}", RegexOption.IGNORE_CASE)
    private val positive = Regex("[1-9][0-9]{0,8}")
    private val timestamp = Regex("[0-9]{13}")
    private const val MAX_RING_SECONDS = 90

    /** Strict schema. Unknown fields, missing fields and wrong types are all rejected. */
    fun parse(data: Map<String, String>): CommandCheck {
        val required = listOf(
            "v", "type", "sessionId", "attemptId", "sequence", "pairId", "pairEpoch",
            "policyRevision", "deviceId", "registrationEpoch", "issuedAtMs", "expiresAtMs", "maxRingSeconds",
        )
        for (key in required) {
            if (data[key].isNullOrBlank()) return CommandCheck.Rejected("missing:$key")
        }
        if (data.size != required.size) return CommandCheck.Rejected("unknown_field")
        for (key in listOf("sessionId", "attemptId", "pairId", "deviceId")) {
            if (!uuid.matches(data.getValue(key))) return CommandCheck.Rejected("bad_id")
        }
        for (key in listOf("sequence", "pairEpoch", "policyRevision", "registrationEpoch", "maxRingSeconds")) {
            if (!positive.matches(data.getValue(key))) return CommandCheck.Rejected("bad_number")
        }
        for (key in listOf("issuedAtMs", "expiresAtMs")) {
            if (!timestamp.matches(data.getValue(key))) return CommandCheck.Rejected("bad_time")
        }
        if (data["v"] != SUPPORTED_VERSION) return CommandCheck.Rejected("unsupported_version")
        if (data["type"] != SUPPORTED_TYPE) return CommandCheck.Rejected("unsupported_type")

        val sequence = data["sequence"]!!.toIntOrNull() ?: return CommandCheck.Rejected("bad_sequence")
        val pairEpoch = data["pairEpoch"]!!.toIntOrNull() ?: return CommandCheck.Rejected("bad_pair_epoch")
        val policyRevision = data["policyRevision"]!!.toIntOrNull() ?: return CommandCheck.Rejected("bad_policy_revision")
        val registrationEpoch = data["registrationEpoch"]!!.toIntOrNull()
            ?: return CommandCheck.Rejected("bad_registration_epoch")
        val issuedAtMs = data["issuedAtMs"]!!.toLongOrNull() ?: return CommandCheck.Rejected("bad_issued_at")
        val expiresAtMs = data["expiresAtMs"]!!.toLongOrNull() ?: return CommandCheck.Rejected("bad_expires_at")
        val maxRingSeconds = data["maxRingSeconds"]!!.toIntOrNull() ?: return CommandCheck.Rejected("bad_ring_seconds")

        if (sequence !in 1..5) return CommandCheck.Rejected("bad_sequence")
        if (maxRingSeconds !in 1..MAX_RING_SECONDS) return CommandCheck.Rejected("ring_out_of_range")
        if (expiresAtMs <= issuedAtMs) return CommandCheck.Rejected("bad_validity")
        if (expiresAtMs - issuedAtMs > MAX_VALIDITY_MS) return CommandCheck.Rejected("validity_too_long")

        return CommandCheck.Accepted(
            RemoteCommand(
                sessionId = data["sessionId"]!!,
                attemptId = data["attemptId"]!!,
                sequence = sequence,
                pairId = data["pairId"]!!,
                pairEpoch = pairEpoch,
                policyRevision = policyRevision,
                deviceId = data["deviceId"]!!,
                registrationEpoch = registrationEpoch,
                issuedAtMs = issuedAtMs,
                expiresAtMs = expiresAtMs,
                maxRingSeconds = maxRingSeconds,
            ),
        )
    }

    /**
     * Local authorization. Fails closed: any missing or mismatched authority
     * rejects the command, and a locally disarmed phone rejects everything.
     */
    fun authorize(
        command: RemoteCommand,
        authority: LocalAuthority,
        nowMs: Long,
        alreadyTerminal: Boolean = false,
        sessionAwake: Boolean = false,
    ): CommandCheck {
        if (alreadyTerminal) return CommandCheck.Rejected("attempt_already_terminal")
        if (sessionAwake) return CommandCheck.Rejected("session_already_awake")
        if (authority.remoteBlockedLocally) return CommandCheck.Rejected("remote_blocked_locally")
        if (!authority.armed) return CommandCheck.Rejected("remote_disabled")
        if (authority.deviceId.isNullOrBlank() || authority.deviceId != command.deviceId) {
            return CommandCheck.Rejected("device_mismatch")
        }
        if (authority.registrationEpoch != command.registrationEpoch) {
            return CommandCheck.Rejected("registration_epoch_mismatch")
        }
        if (authority.pairId.isNullOrBlank() || authority.pairId != command.pairId) {
            return CommandCheck.Rejected("pair_mismatch")
        }
        if (authority.pairEpoch != command.pairEpoch) return CommandCheck.Rejected("pair_epoch_mismatch")
        if (authority.policyRevision != command.policyRevision) {
            return CommandCheck.Rejected("policy_revision_mismatch")
        }
        if (command.maxRingSeconds !in 1..authority.maxRingSeconds) return CommandCheck.Rejected("duration_not_allowed")
        if (nowMs >= command.expiresAtMs || remainingMillis(command, nowMs) <= 0) return CommandCheck.Rejected("expired")
        if (command.issuedAtMs - nowMs > MAX_CLOCK_SKEW_MS) return CommandCheck.Rejected("issued_in_future")
        if (!isWithinWindow(authority, nowMs)) return CommandCheck.Rejected("outside_window")
        return CommandCheck.Accepted(command)
    }

    // Starting late never extends the controller's original ring deadline.
    fun remainingMillis(command: RemoteCommand, nowMs: Long): Long {
        val limit = command.maxRingSeconds * 1000L
        return (command.issuedAtMs + limit - nowMs).coerceIn(0, limit)
    }

    /** Identifier of the local window's starting day, including across midnight. */
    fun windowKey(authority: LocalAuthority, nowMs: Long): String? {
        if (!isWithinWindow(authority, nowMs)) return null
        val local = Instant.ofEpochMilli(nowMs).atZone(ZoneId.of(authority.timezone))
        val yesterday = authority.startMinute > authority.endMinute &&
            local.hour * 60 + local.minute < authority.endMinute
        return local.toLocalDate().minusDays(if (yesterday) 1L else 0L).toString()
    }

    /**
     * Allowed hours in the owner's zone. The window is half-open [start, end);
     * a window whose start is later than its end crosses midnight and belongs to
     * the start day.
     */
    fun isWithinWindow(authority: LocalAuthority, nowMs: Long): Boolean {
        val zone = runCatching { ZoneId.of(authority.timezone) }.getOrNull() ?: return false
        val local = ZonedDateTime.ofInstant(Instant.ofEpochMilli(nowMs), zone)
        val minute = local.hour * 60 + local.minute
        val weekday = local.dayOfWeek.value % 7 // java.time Monday=1..Sunday=7 -> Sunday=0
        val start = authority.startMinute
        val end = authority.endMinute
        return when {
            start == end -> authority.allowedDays.contains(weekday)
            start < end -> authority.allowedDays.contains(weekday) && minute in start until end
            minute >= start -> authority.allowedDays.contains(weekday)
            minute < end -> authority.allowedDays.contains((weekday + 6) % 7)
            else -> false
        }
    }
}
