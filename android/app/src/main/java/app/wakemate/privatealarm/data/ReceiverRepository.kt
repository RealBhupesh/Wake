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
import app.wakemate.privatealarm.network.PairCodeResult
import app.wakemate.privatealarm.network.PolicyState
import app.wakemate.privatealarm.network.ReadinessPayload
import app.wakemate.privatealarm.network.RegisterDeviceRequest
import app.wakemate.privatealarm.network.RegisterDeviceResult
import app.wakemate.privatealarm.network.ReportReadinessRequest
import app.wakemate.privatealarm.network.SetPolicyRequest
import app.wakemate.privatealarm.network.WakeApi
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

/**
 * The receiver's local state machine. Every alarm decision is made here first and
 * with no network: persisted authority, local terminal state and the local clock
 * decide whether a push may make a sound.
 */
class ReceiverRepository(
    private val prefs: ReceiverPrefs,
    private val database: WakeMateDatabase,
    private val api: WakeApi,
) {
    private val dao = database.dao()
    private val mutex = Mutex()

    data class ReserveResult(val reserved: Boolean, val reason: String, val attempt: AttemptEntity?)

    suspend fun localAuthority(): LocalAuthority {
        val authority = prefs.snapshot()
        return LocalAuthority(
            deviceId = authority.deviceId,
            registrationEpoch = authority.deviceRegistrationEpoch,
            pairId = authority.pairId,
            pairEpoch = authority.pairEpoch,
            policyRevision = authority.policyRevision,
            armed = authority.armed,
            remoteBlockedLocally = authority.remoteBlockedLocally,
            allowedDays = authority.allowedDays,
            startMinute = authority.startMinute,
            endMinute = authority.endMinute,
            timezone = authority.timezone,
        )
    }

    suspend fun registerDevice(fcmToken: String, confirmReplace: Boolean = false): RegisterDeviceResult {
        val installationId = prefs.ensureInstallationId()
        val result = api.registerDevice(
            RegisterDeviceRequest(
                installationId = installationId,
                fcmToken = fcmToken,
                appVersion = api.appVersion(),
                confirmReplace = confirmReplace,
            ),
        )
        prefs.setDevice(result.deviceId, result.registrationEpoch, result.policyRevision)
        return result
    }

    suspend fun refreshFromServer() {
        val state = api.getMyState()
        val receiver = state.receiver ?: return
        val pair = state.pair
        if (pair != null && pair.status == "ACTIVE") {
            prefs.setPair(pair.pairId, pair.pairEpoch)
        }
        // The server is authoritative for the window and for a deliberate disarm.
        // It can never re-arm a phone that was disarmed locally without the owner.
        val locallyBlocked = prefs.snapshot().remoteBlockedLocally
        prefs.setPolicy(
            armed = receiver.armed && !locallyBlocked,
            allowedDays = receiver.allowedDays.toSet(),
            startMinute = receiver.startMinute,
            endMinute = receiver.endMinute,
            timezone = receiver.timezone,
            requireConfirmation = receiver.requireConfirmation,
            localRepeatEnabled = receiver.localRepeatEnabled,
            maxRingSeconds = receiver.maxRingSeconds,
            policyRevision = receiver.policyRevision,
        )
    }

    /** Arming goes through the server first; disarming is local first. */
    suspend fun setArmed(armed: Boolean): PolicyState? {
        val authority = prefs.snapshot()
        if (!armed) {
            prefs.setPolicy(
                armed = false,
                allowedDays = authority.allowedDays,
                startMinute = authority.startMinute,
                endMinute = authority.endMinute,
                timezone = authority.timezone,
                requireConfirmation = authority.requireConfirmation,
                localRepeatEnabled = authority.localRepeatEnabled,
                maxRingSeconds = authority.maxRingSeconds,
                policyRevision = authority.policyRevision,
            )
            prefs.setRemoteBlockedLocally(true)
            return runCatching {
                api.setPolicy(SetPolicyRequest(expectedRevision = authority.policyRevision, armed = false))
            }.getOrNull()?.also { persistPolicy(it) }
        }

        val state = api.setPolicy(SetPolicyRequest(expectedRevision = authority.policyRevision, armed = true))
        prefs.setRemoteBlockedLocally(false)
        persistPolicy(state)
        return state
    }

    suspend fun updateWindow(
        allowedDays: Set<Int>,
        startMinute: Int,
        endMinute: Int,
        timezone: String,
        requireConfirmation: Boolean,
        localRepeatEnabled: Boolean,
        maxRingSeconds: Int,
    ): PolicyState {
        val authority = prefs.snapshot()
        val state = api.setPolicy(
            SetPolicyRequest(
                expectedRevision = authority.policyRevision,
                allowedDays = allowedDays.sorted(),
                startMinute = startMinute,
                endMinute = endMinute,
                timezone = timezone,
                requireConfirmation = requireConfirmation,
                localRepeatEnabled = localRepeatEnabled,
                maxRingSeconds = maxRingSeconds,
            ),
        )
        persistPolicy(state)
        return state
    }

    private suspend fun persistPolicy(state: PolicyState) {
        prefs.setPolicy(
            armed = state.armed,
            allowedDays = state.allowedDays.toSet(),
            startMinute = state.startMinute,
            endMinute = state.endMinute,
            timezone = state.timezone,
            requireConfirmation = state.requireConfirmation,
            localRepeatEnabled = state.localRepeatEnabled,
            maxRingSeconds = state.maxRingSeconds,
            policyRevision = state.policyRevision,
        )
    }

    suspend fun reportReadiness(readiness: ReadinessPayload) {
        val authority = prefs.snapshot()
        val deviceId = authority.deviceId ?: return
        api.reportReadiness(
            ReportReadinessRequest(
                deviceId = deviceId,
                policyRevision = authority.policyRevision,
                appVersion = api.appVersion(),
                readiness = readiness,
            ),
        )
    }

    suspend fun createPairCode(): PairCodeResult = api.createPairCode()

    suspend fun resolvePair(pairId: String, approve: Boolean) {
        val summary = api.resolvePair(pairId, approve)
        if (summary.status == "ACTIVE") prefs.setPair(summary.pairId, summary.pairEpoch)
    }

    suspend fun revokePair() {
        val authority = prefs.snapshot()
        val pairId = authority.pairId ?: return
        runCatching { api.revokePair(pairId) }
        prefs.clearAuthority()
    }

    /**
     * Atomically reserves an attempt after the full local authorization check.
     * A duplicate attempt id, a terminal attempt or a locally disarmed phone all
     * refuse without touching playback.
     */
    suspend fun reserveAttempt(command: RemoteCommand, nowMs: Long = System.currentTimeMillis()): ReserveResult =
        mutex.withLock {
            recoverInterruptedAttempts(nowMs)
            val authority = localAuthority()
            val terminal = prefs.isTerminalAttempt(command.attemptId)
            val awake = prefs.isSessionAwake(command.sessionId)
            when (val check = RemoteCommandValidator.authorize(command, authority, nowMs, terminal, awake)) {
                is CommandCheck.Rejected -> return ReserveResult(false, check.reason, null)
                is CommandCheck.Accepted -> Unit
            }

            val entity = AttemptEntity(
                attemptId = command.attemptId,
                sessionId = command.sessionId,
                sequence = command.sequence,
                requestedAtMs = command.issuedAtMs,
                expiresAtMs = command.expiresAtMs,
                ringSeconds = command.maxRingSeconds,
                pairEpoch = command.pairEpoch,
                policyRevision = command.policyRevision,
                deviceId = command.deviceId,
                state = "RESERVED",
                createdAtMs = nowMs,
            )
            val rowId = dao.insertAttempt(entity)
            if (rowId == -1L) return ReserveResult(false, "duplicate_attempt", dao.attempt(command.attemptId))

            val ringing = dao.otherActiveAttempt(command.attemptId)
            if (ringing != null) {
                dao.updateAttemptState(command.attemptId, "FAILED", null, nowMs, "busy")
                return ReserveResult(false, "already_ringing", entity)
            }
            ReserveResult(true, "ok", entity)
        }

    /**
     * A process death during an alarm leaves a RESERVED/RINGING row behind, which
     * would otherwise block every future alarm as "already ringing". Called on app
     * start and before a new attempt is reserved.
     */
    suspend fun recoverInterruptedAttempts(nowMs: Long = System.currentTimeMillis()): Int {
        val active = dao.activeAttempt() ?: return 0
        val count = dao.interruptActiveAttempts(nowMs, "process_death")
        if (count > 0) {
            prefs.markTerminalAttempt(active.attemptId)
            dao.insertAck(
                AckEventEntity(
                    eventId = UUID.randomUUID().toString(),
                    sessionId = active.sessionId,
                    attemptId = active.attemptId,
                    eventType = "INTERRUPTED",
                    localOccurredAtMs = nowMs,
                    createdAtMs = nowMs,
                ),
            )
        }
        return count
    }

    suspend fun markRinging(attemptId: String, nowMs: Long) {
        dao.updateAttemptState(attemptId, "RINGING", nowMs, null, null)
    }

    suspend fun finishAttempt(attemptId: String, state: String, reason: String, nowMs: Long) {
        dao.updateAttemptState(attemptId, state, null, nowMs, reason)
        prefs.markTerminalAttempt(attemptId)
    }

    suspend fun confirmAwake(sessionId: String, attemptId: String, nowMs: Long) {
        prefs.markSessionAwake(sessionId)
        finishAttempt(attemptId, "STOPPED", "AWAKE_CONFIRMED", nowMs)
    }

    /** Queues an acknowledgment durably. Nothing depends on the network being up. */
    suspend fun queueAck(sessionId: String, attemptId: String, eventType: String, occurredAtMs: Long, reason: String? = null) {
        dao.insertAck(
            AckEventEntity(
                eventId = UUID.randomUUID().toString(),
                sessionId = sessionId,
                attemptId = attemptId,
                eventType = eventType,
                localOccurredAtMs = occurredAtMs,
                createdAtMs = System.currentTimeMillis(),
            ),
        )
    }

    /** Returns the number of events submitted. Transient failures stay queued. */
    suspend fun flushAcks(): Int {
        val authority = prefs.snapshot()
        val deviceId = authority.deviceId ?: return 0
        var submitted = 0
        for (event in dao.pendingAcks()) {
            try {
                api.ack(
                    AckRequest(
                        deviceId = deviceId,
                        sessionId = event.sessionId,
                        attemptId = event.attemptId,
                        eventId = event.eventId,
                        eventType = event.eventType,
                        localOccurredAtMs = event.localOccurredAtMs,
                        reason = null,
                        appVersion = api.appVersion(),
                    ),
                )
                dao.markAckSubmitted(event.eventId, System.currentTimeMillis())
                submitted += 1
            } catch (error: ApiException) {
                if (error.status in 500..599 || error.reason == "TEMPORARILY_UNAVAILABLE") return submitted
                dao.markAckSubmitted(event.eventId, System.currentTimeMillis())
            } catch (error: java.io.IOException) {
                return submitted
            }
        }
        return submitted
    }

    suspend fun pendingAckCount(): Int = dao.pendingAckCount()

    suspend fun recentAttempts(limit: Int = 20): List<AttemptEntity> = dao.recentAttempts(limit)

    suspend fun activeAttempt(): AttemptEntity? = dao.activeAttempt()
}
