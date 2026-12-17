package app.wakemate.privatealarm.network

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
val apiJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
}

@Serializable
data class RegisterDeviceRequest(
    val installationId: String,
    val fcmToken: String,
    val appVersion: String,
    val platform: String = "android",
    val confirmReplace: Boolean = false,
)

@Serializable
data class RegisterDeviceResult(
    val deviceId: String,
    val registrationEpoch: Int,
    val policyRevision: Int,
    val armed: Boolean,
    val replacedDevice: Boolean,
)

@Serializable
data class ReadinessPayload(
    val notifications: Boolean,
    val foregroundService: Boolean,
    val fullScreen: Boolean,
    val exactAlarm: Boolean,
    val dndAllowsAlarms: Boolean = false,
    val alarmVolumeAudible: Boolean = false,
) {
    val ready: Boolean get() = notifications && foregroundService && dndAllowsAlarms && alarmVolumeAudible
}

@Serializable
data class ReadinessResult(
    val ready: Boolean,
    val stalePolicy: Boolean,
    val policyRevision: Int,
    val armed: Boolean,
)

@Serializable
data class UnregisterResult(
    val deviceId: String,
    val policyRevision: Int,
    val armed: Boolean,
)

@Serializable
data class ReportReadinessRequest(
    val deviceId: String,
    val policyRevision: Int,
    val appVersion: String,
    val readiness: ReadinessPayload,
)

@Serializable
data class SetPolicyRequest(
    val expectedRevision: Int,
    val armed: Boolean? = null,
    val allowedDays: List<Int>? = null,
    val startMinute: Int? = null,
    val endMinute: Int? = null,
    val timezone: String? = null,
    val requireConfirmation: Boolean? = null,
    val localRepeatEnabled: Boolean? = null,
    val maxRingSeconds: Int? = null,
)

@Serializable
data class PolicyState(
    val policyRevision: Int,
    val armed: Boolean,
    val allowedDays: List<Int> = emptyList(),
    val startMinute: Int = 330,
    val endMinute: Int = 420,
    val timezone: String = "Asia/Kolkata",
    val requireConfirmation: Boolean = false,
    val localRepeatEnabled: Boolean = false,
    val maxRingSeconds: Int = 90,
)

@Serializable
data class PairCodeResult(val code: String, val expiresAtMs: Long)

@Serializable
data class PairSummary(val pairId: String, val status: String, val pairEpoch: Int)

@Serializable
data class ResolvePairRequest(val pairId: String, val decision: String)

@Serializable
data class AckRequest(
    val deviceId: String,
    val sessionId: String,
    val attemptId: String,
    val eventId: String,
    val eventType: String,
    val localOccurredAtMs: Long,
    val reason: String? = null,
    val appVersion: String? = null,
)

@Serializable
data class AckResult(
    val accepted: Boolean = false,
    val ignoredReason: String? = null,
    val sessionStatus: String = "OPEN",
    val deviceStatus: String = "NO_ACK",
)

@Serializable
data class DeviceState(
    val deviceId: String = "",
    val enabled: Boolean = false,
    val ready: Boolean = false,
    val registrationEpoch: Int = 0,
    val lastContactAtMs: Long? = null,
    val fcmTokenValid: Boolean = true,
    val appVersion: String = "",
)

@Serializable
data class PairState(
    val pairId: String,
    val status: String,
    val pairEpoch: Int,
    val receiverDisplayName: String = "",
    val controllerDisplayName: String = "",
    val approvedAtMs: Long? = null,
)

@Serializable
data class ReceiverState(
    val displayName: String = "",
    val armed: Boolean = false,
    val policyRevision: Int = 0,
    val allowedDays: List<Int> = emptyList(),
    val startMinute: Int = 330,
    val endMinute: Int = 420,
    val timezone: String = "Asia/Kolkata",
    val requireConfirmation: Boolean = false,
    val localRepeatEnabled: Boolean = false,
    val maxRingSeconds: Int = 90,
    val pendingPairId: String? = null,
    val device: DeviceState? = null,
)

@Serializable
data class AttemptState(
    val attemptId: String = "",
    val sequence: Int = 0,
    val dispatchStatus: String = "",
    val deviceStatus: String = "NO_ACK",
    val requestedAtMs: Long = 0,
    val expiresAtMs: Long = 0,
    val startedAtMs: Long? = null,
    val endedAtMs: Long? = null,
    val terminalReason: String? = null,
)

@Serializable
data class SessionState(
    val sessionId: String,
    val status: String,
    val attemptCount: Int = 0,
    val maxAttempts: Int = 5,
    val nextRetryAtMs: Long? = null,
    val expiresAtMs: Long = 0,
    val confirmedAtMs: Long? = null,
    val terminalReason: String? = null,
    val activeAttempt: AttemptState? = null,
)

@Serializable
data class MyState(
    val serverTimeMs: Long = 0,
    val role: String = "",
    val uid: String = "",
    val displayName: String = "",
    val pair: PairState? = null,
    val receiver: ReceiverState? = null,
    val session: SessionState? = null,
)

@Serializable
data class ApiEnvelope<T>(val result: T? = null, val error: ApiErrorBody? = null)

@Serializable
data class ApiErrorBody(
    val reason: String = "INTERNAL",
    val message: String = "Request failed.",
)
