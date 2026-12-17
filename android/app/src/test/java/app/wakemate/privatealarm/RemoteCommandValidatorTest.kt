package app.wakemate.privatealarm

import app.wakemate.privatealarm.alarms.CommandCheck
import app.wakemate.privatealarm.alarms.LocalAuthority
import app.wakemate.privatealarm.alarms.NextOccurrence
import app.wakemate.privatealarm.alarms.RemoteCommand
import app.wakemate.privatealarm.alarms.RemoteCommandValidator
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

class RemoteCommandValidatorTest {

    private val now = istInstant(2026, 12, 17, 6, 0)

    private val validPayload = mapOf(
        "v" to "1",
        "type" to "REMOTE_ALARM",
        "sessionId" to "6f1a3c9e-1c4a-4b8f-9c1e-0a1b2c3d4e5f",
        "attemptId" to "9b2d4e6f-2d5b-4c90-ad2f-1b2c3d4e5f60",
        "sequence" to "1",
        "pairId" to "3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071",
        "pairEpoch" to "3",
        "policyRevision" to "8",
        "deviceId" to "5e6f7081-4f7d-4e12-8f41-3d4e5f607182",
        "registrationEpoch" to "2",
        "issuedAtMs" to now.toString(),
        "expiresAtMs" to (now + 30_000).toString(),
        "maxRingSeconds" to "90",
    )

    private val authority = LocalAuthority(
        deviceId = "5e6f7081-4f7d-4e12-8f41-3d4e5f607182",
        registrationEpoch = 2,
        pairId = "3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071",
        pairEpoch = 3,
        policyRevision = 8,
        armed = true,
        remoteBlockedLocally = false,
        allowedDays = (0..6).toSet(),
        startMinute = 5 * 60 + 30,
        endMinute = 7 * 60,
        timezone = "Asia/Kolkata",
    )

    private fun parsed(): RemoteCommand = (RemoteCommandValidator.parse(validPayload) as CommandCheck.Accepted).command

    @Test
    fun `parses a valid payload`() {
        val command = parsed()
        assertThat(command.sequence).isEqualTo(1)
        assertThat(command.maxRingSeconds).isEqualTo(90)
    }

    @Test
    fun `rejects missing and malformed fields`() {
        assertThat(RemoteCommandValidator.parse(validPayload - "attemptId")).isInstanceOf(CommandCheck.Rejected::class.java)
        assertThat(RemoteCommandValidator.parse(validPayload + ("sequence" to "0"))).isInstanceOf(CommandCheck.Rejected::class.java)
        assertThat(RemoteCommandValidator.parse(validPayload + ("maxRingSeconds" to "300"))).isInstanceOf(CommandCheck.Rejected::class.java)
        assertThat(RemoteCommandValidator.parse(validPayload + ("type" to "CALL"))).isInstanceOf(CommandCheck.Rejected::class.java)
        assertThat(RemoteCommandValidator.parse(validPayload + ("expiresAtMs" to now.toString()))).isInstanceOf(CommandCheck.Rejected::class.java)
    }

    @Test
    fun `rejects wrong identity, epoch and revision`() {
        val command = parsed()
        assertThat(reason(command, authority.copy(deviceId = "other"))).isEqualTo("device_mismatch")
        assertThat(reason(command, authority.copy(registrationEpoch = 1))).isEqualTo("registration_epoch_mismatch")
        assertThat(reason(command, authority.copy(pairId = "other"))).isEqualTo("pair_mismatch")
        assertThat(reason(command, authority.copy(pairEpoch = 2))).isEqualTo("pair_epoch_mismatch")
        assertThat(reason(command, authority.copy(policyRevision = 7))).isEqualTo("policy_revision_mismatch")
    }

    @Test
    fun `fails closed without authority or while disarmed`() {
        val command = parsed()
        assertThat(reason(command, authority.copy(deviceId = null))).isEqualTo("device_mismatch")
        assertThat(reason(command, authority.copy(armed = false))).isEqualTo("remote_disabled")
        assertThat(reason(command, authority.copy(remoteBlockedLocally = true))).isEqualTo("remote_blocked_locally")
    }

    @Test
    fun `rejects expired commands and terminal attempts`() {
        val command = parsed()
        assertThat(reason(command, authority, at = command.expiresAtMs + 1)).isEqualTo("expired")
        val terminal = RemoteCommandValidator.authorize(command, authority, now, alreadyTerminal = true)
        assertThat((terminal as CommandCheck.Rejected).reason).isEqualTo("attempt_already_terminal")
        val awake = RemoteCommandValidator.authorize(command, authority, now, sessionAwake = true)
        assertThat((awake as CommandCheck.Rejected).reason).isEqualTo("session_already_awake")
    }

    @Test
    fun `accepts inside the window and rejects outside it`() {
        val command = parsed()
        assertThat(RemoteCommandValidator.authorize(command, authority, istInstant(2026, 12, 17, 6, 0)))
            .isInstanceOf(CommandCheck.Accepted::class.java)
        val outside = istInstant(2026, 12, 17, 3, 0)
        val rejected = RemoteCommandValidator.authorize(
            command.copy(issuedAtMs = outside, expiresAtMs = outside + 30_000), authority, outside,
        )
        assertThat((rejected as CommandCheck.Rejected).reason).isEqualTo("outside_window")
    }

    @Test
    fun `handles a window that crosses midnight`() {
        val night = authority.copy(startMinute = 22 * 60, endMinute = 6 * 60)
        val thursday = ZonedDateTime.of(2026, 12, 17, 0, 0, 0, 0, ZoneId.of("Asia/Kolkata")).dayOfWeek.value % 7
        val friday = (thursday + 1) % 7
        assertThat(RemoteCommandValidator.isWithinWindow(night.copy(allowedDays = setOf(thursday)), istInstant(2026, 12, 17, 23, 0))).isTrue()
        assertThat(RemoteCommandValidator.isWithinWindow(night.copy(allowedDays = setOf(thursday)), istInstant(2026, 12, 18, 5, 0))).isTrue()
        assertThat(RemoteCommandValidator.isWithinWindow(night.copy(allowedDays = setOf(friday)), istInstant(2026, 12, 18, 5, 0))).isFalse()
    }

    @Test
    fun `fallback next occurrence is in the future and respects days`() {
        val next = NextOccurrence.next(now, 6 * 60 + 5, (0..6).toSet(), "Asia/Kolkata")
        assertThat(next).isNotNull()
        assertThat(next!!).isGreaterThan(now)
        val local = ZonedDateTime.ofInstant(Instant.ofEpochMilli(next), ZoneId.of("Asia/Kolkata"))
        assertThat(local.hour).isEqualTo(6)
        assertThat(local.minute).isEqualTo(5)
        assertThat(NextOccurrence.next(now, 6 * 60 + 5, emptySet(), "Asia/Kolkata")).isNull()
    }

    @Test
    fun strictWireFormatAndSafetyCaps() {
        for ((key, value) in mapOf(
            "unexpected" to "local-test", "attemptId" to "local-test", "pairEpoch" to "0",
            "policyRevision" to "+8", "sequence" to "6", "maxRingSeconds" to "01",
            "registrationEpoch" to "-1", "expiresAtMs" to (now + 30_001).toString(),
        )) {
            assertThat(RemoteCommandValidator.parse(validPayload + (key to value)))
                .isInstanceOf(CommandCheck.Rejected::class.java)
        }
        val command = parsed()
        assertThat(reason(command, authority.copy(maxRingSeconds = 45))).isEqualTo("duration_not_allowed")
        assertThat(reason(command, authority, command.expiresAtMs)).isEqualTo("expired")
        assertThat(reason(command, authority, now - 5_001)).isEqualTo("issued_in_future")
        assertThat(reason(command.copy(maxRingSeconds = 10), authority, now + 10_000)).isEqualTo("expired")
        assertThat(RemoteCommandValidator.remainingMillis(command, now + 10_000)).isEqualTo(80_000L)
        assertThat(RemoteCommandValidator.remainingMillis(command, now - 100)).isEqualTo(90_000L)
    }

    @Test
    fun awakeWindowKeepsItsStartDateOverMidnight() {
        val night = authority.copy(startMinute = 22 * 60, endMinute = 6 * 60)
        assertThat(RemoteCommandValidator.windowKey(night, istInstant(2026, 12, 18, 1, 0))).isEqualTo("2026-12-17")
        assertThat(RemoteCommandValidator.windowKey(night, istInstant(2026, 12, 18, 6, 0))).isNull()
    }

    private fun istInstant(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long =
        ZonedDateTime.of(year, month, day, hour, minute, 0, 0, ZoneId.of("Asia/Kolkata")).toInstant().toEpochMilli()

    private fun reason(command: RemoteCommand, authority: LocalAuthority, at: Long = command.issuedAtMs + 1_000): String =
        (RemoteCommandValidator.authorize(command, authority, at) as CommandCheck.Rejected).reason
}
