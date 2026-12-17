package app.wakemate.privatealarm.data

import app.wakemate.privatealarm.alarms.CommandCheck
import app.wakemate.privatealarm.alarms.LocalAuthority
import app.wakemate.privatealarm.alarms.RemoteCommand
import app.wakemate.privatealarm.alarms.RemoteCommandValidator
import app.wakemate.privatealarm.data.local.AckEventEntity
import app.wakemate.privatealarm.data.local.AttemptEntity
import app.wakemate.privatealarm.data.local.WakeMateDatabase
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs
import app.wakemate.privatealarm.network.AckRequest
import app.wakemate.privatealarm.network.ApiException
import app.wakemate.privatealarm.network.ReadinessPayload
import app.wakemate.privatealarm.network.RegisterDeviceRequest
import app.wakemate.privatealarm.network.RegisterDeviceResult
import app.wakemate.privatealarm.network.ReportReadinessRequest
import app.wakemate.privatealarm.network.SetPolicyRequest
import app.wakemate.privatealarm.network.WakeApi
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

import androidx.room.withTransaction
import app.wakemate.privatealarm.network.MyState
import java.time.Instant
import java.time.ZoneId

/** The network never owns the playback slot, and local disable never waits for HTTP. */
class ReceiverRepository(
    private val prefs: ReceiverPrefs,
    private val database: WakeMateDatabase,
    private val api: WakeApi,
    private val scheduleSync: () -> Unit,
) {
    private val dao = database.dao()
    private val playback = Mutex()
    private val drain = Mutex()
    private val reconciliation = Mutex()
    private val registration = Mutex()
    private val policy = Mutex()
    private var recovered = false
    private var disableGeneration = 0L

    fun ReceiverPrefs.Authority.local() = LocalAuthority(
        deviceId, deviceRegistrationEpoch, pairId, pairEpoch, policyRevision, armed,
        remoteBlockedLocally, allowedDays, startMinute, endMinute, timezone, maxRingSeconds,
    )

    suspend fun registerDevice(fcmToken: String, confirmReplace: Boolean = false): RegisterDeviceResult =
        registration.withLock {
            val before = prefs.snapshot()
            val owner = checkNotNull(before.ownerUid)
            val result = api.registerDevice(RegisterDeviceRequest(
                before.installationId, fcmToken, api.appVersion(), confirmReplace = confirmReplace,
            ))
            prefs.setDevice(owner, result.deviceId, result.registrationEpoch, result.policyRevision, result.armed)
            result
        }

    suspend fun refreshFromServer(): MyState {
        val state = api.getMyState()
        check(state.role == "receiver" && state.uid == prefs.snapshot().ownerUid)
        prefs.applySnapshot(state)
        return state
    }

    suspend fun disableLocally(revoke: Boolean = false) = policy.withLock {
        disableGeneration++
        prefs.block(revoke)
        scheduleSync()
    }

    suspend fun arm() {
        val (before, generation) = policy.withLock { prefs.snapshot() to disableGeneration }
        check(before.hasAuthority && before.pendingRevocation == null)
        val result = api.setPolicy(SetPolicyRequest(expectedRevision = before.policyRevision, armed = true))
        policy.withLock {
            if (generation != disableGeneration) {
                scheduleSync()
                return
            }
            prefs.savePolicy(before, result, arm = true)
        }
    }

    suspend fun updateWindow(
        allowedDays: Set<Int>, startMinute: Int, endMinute: Int, timezone: String,
        requireConfirmation: Boolean, localRepeatEnabled: Boolean, maxRingSeconds: Int,
    ) {
        val before = prefs.snapshot()
        val result = api.setPolicy(SetPolicyRequest(
            expectedRevision = before.policyRevision, allowedDays = allowedDays.sorted(),
            startMinute = startMinute, endMinute = endMinute, timezone = timezone,
            requireConfirmation = requireConfirmation, localRepeatEnabled = localRepeatEnabled,
            maxRingSeconds = maxRingSeconds,
        ))
        prefs.savePolicy(before, result)
    }

    suspend fun reportReadiness(readiness: ReadinessPayload) {
        val authority = prefs.snapshot()
        val deviceId = authority.deviceId ?: return
        val result = api.reportReadiness(
            ReportReadinessRequest(deviceId, authority.policyRevision, api.appVersion(), readiness),
        )
        if (result.stalePolicy || result.armed != authority.armed) refreshFromServer()
    }

    // The intent to unpair survives offline transitions. Never silently re-pair on refresh.
    suspend fun reconcileDisable() = reconciliation.withLock {
        val before = prefs.snapshot()
        if (!before.remoteBlockedLocally || before.ownerUid == null) return@withLock
        val state = refreshFromServer()
        if (before.pendingRevocation != null) {
            if (state.pair?.pairId == before.pendingRevocation && state.pair.status == "ACTIVE") {
                api.revokePair(before.pendingRevocation)
            }
            prefs.revoked(before.pendingRevocation)
            refreshFromServer()
        }
        val current = prefs.snapshot()
        if (current.deviceId != null && current.remoteBlockedLocally && state.receiver?.armed == true &&
            state.receiver.device?.deviceId == current.deviceId && before.pendingRevocation == null) {
            prefs.savePolicy(current, api.setPolicy(SetPolicyRequest(current.policyRevision, armed = false)))
        }
    }

    private suspend fun insertEvent(
        deviceId: String, session: String, attempt: String, type: String, now: Long, reason: String? = null,
    ) {
        dao.insertAck(AckEventEntity(UUID.randomUUID().toString(), session, attempt, type, now,
            System.currentTimeMillis(), reason = reason, deviceId = deviceId))
    }

    // Only the first caller after process creation recovers. Subsequent pushes
    // (including duplicates) cannot interrupt a live reservation or a ringing row.
    suspend fun recoverInterruptedAttempts() = playback.withLock { recoverOnce() }

    private suspend fun recoverOnce() {
        if (recovered) return
        val now = System.currentTimeMillis()
        database.withTransaction {
            while (true) {
                val row = dao.activeAttempt() ?: break
                dao.updateAttemptState(row.attemptId, "INTERRUPTED", null, now, "process_death")
                insertEvent(row.deviceId, row.sessionId, row.attemptId, "INTERRUPTED", now, "process_death")
            }
            dao.pruneHistory(now - 30 * 86_400_000L)
            dao.pruneSubmittedAcks(now - 86_400_000L)
        }
        recovered = true
    }

    suspend fun reserveAttempt(command: RemoteCommand, now: Long = System.currentTimeMillis()): Boolean =
        playback.withLock {
            recoverOnce()
            val owner = prefs.snapshot()
            val authority = owner.local()
            if (authority.deviceId != command.deviceId) return false
            val awake = prefs.isSessionAwake(command.sessionId) ||
                (owner.awakeWindow != null && owner.awakeWindow == RemoteCommandValidator.windowKey(authority, now))
            val check = RemoteCommandValidator.authorize(command, authority, now, sessionAwake = awake)
            val accepted = database.withTransaction {
                if (dao.attempt(command.attemptId) != null) return@withTransaction false
                val reason = if (check is CommandCheck.Rejected) check.reason else {
                    val dayStart = Instant.ofEpochMilli(now).atZone(ZoneId.of(authority.timezone))
                        .let { it.toLocalDate().atStartOfDay(it.zone).toInstant().toEpochMilli() }
                    val history = dao.sessionAttempts(command.sessionId)
                    when {
                        dao.activeAttempt() != null -> "already_ringing"
                        history.any { it.sequence >= command.sequence } -> "stale_sequence"
                        history.any { command.issuedAtMs - it.requestedAtMs < 30_000 } -> "cooldown"
                        history.any { now - it.requestedAtMs >= 600_000 } -> "session_expired"
                        history.size >= 5 || dao.dayCount(command.deviceId, dayStart) >= 10 -> "attempt_limit"
                        else -> null
                    }
                }
                if (reason != null) {
                    insertEvent(command.deviceId, command.sessionId, command.attemptId, "REJECTED", now, reason)
                    return@withTransaction false
                }
                val row = AttemptEntity(
                    attemptId = command.attemptId, sessionId = command.sessionId, sequence = command.sequence,
                    requestedAtMs = command.issuedAtMs, expiresAtMs = command.expiresAtMs, ringSeconds = command.maxRingSeconds,
                    pairId = command.pairId, pairEpoch = command.pairEpoch, policyRevision = command.policyRevision,
                    deviceId = command.deviceId, registrationEpoch = command.registrationEpoch, state = "RESERVED", createdAtMs = now,
                )
                if (dao.insertAttempt(row) == -1L) return@withTransaction false
                insertEvent(row.deviceId, row.sessionId, row.attemptId, "RECEIVED", now)
                true
            }
            scheduleSync()
            accepted
        }

    suspend fun commandForPlayback(session: String, id: String): RemoteCommand? {
        val row = dao.attempt(id) ?: return null
        if (row.sessionId != session || row.state != "RESERVED") return null
        val command = RemoteCommand(session, id, row.sequence, row.pairId ?: return null,
            row.pairEpoch, row.policyRevision, row.deviceId, row.registrationEpoch ?: return null,
            row.requestedAtMs, row.expiresAtMs, row.ringSeconds)
        val owner = prefs.snapshot()
        val authority = owner.local()
        val awake = prefs.isSessionAwake(session)
        val now = System.currentTimeMillis()
        if (owner.awakeWindow != null && owner.awakeWindow == RemoteCommandValidator.windowKey(authority, now)) return null
        return (RemoteCommandValidator.authorize(command, authority, now, sessionAwake = awake) as? CommandCheck.Accepted)?.command
    }

    suspend fun transition(id: String, type: String, reason: String, at: Long = System.currentTimeMillis()) =
        playback.withLock {
            val ringing = type == "RINGING"
            val confirmed = type == "AWAKE_CONFIRMED"
            val row = dao.attempt(id) ?: return@withLock
            if (row.state !in setOf("RESERVED", "RINGING")) return@withLock
            if (confirmed) {
                val window = RemoteCommandValidator.windowKey(prefs.snapshot().local(), at)
                prefs.markSessionAwake(row.sessionId, window)
            }
            database.withTransaction {
                val changed = dao.updateAttemptState(id, if (confirmed) "STOPPED" else type,
                    at.takeIf { ringing }, at.takeUnless { ringing }, reason)
                if (changed == 1) insertEvent(row.deviceId, row.sessionId, id, type, at, reason)
            }
            scheduleSync()
        }

    /** Stable UUIDs and insertion order across restarts; transient errors stay queued. */
    suspend fun flushAcks(): Boolean = drain.withLock {
        val deviceId = prefs.snapshot().deviceId ?: return true
        for (event in dao.pendingAcks()) {
            if (event.deviceId == null || event.deviceId == deviceId) {
                try {
                    api.ack(AckRequest(deviceId, event.sessionId, event.attemptId, event.eventId, event.eventType,
                        event.localOccurredAtMs, event.reason, api.appVersion()))
                } catch (e: ApiException) {
                    if (e.status >= 500 || e.status in listOf(401, 408, 429)) return false
                    // A permanent rejection must not block fresh alarms.
                }
            }
            dao.markAckSubmitted(event.eventId, System.currentTimeMillis())
        }
        dao.pendingAckCount() == 0
    }
}
