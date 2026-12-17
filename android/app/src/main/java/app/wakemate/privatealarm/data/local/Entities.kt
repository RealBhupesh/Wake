package app.wakemate.privatealarm.data.local

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * One row per reserved alarm attempt. The primary key is the server's attempt id,
 * so a duplicated push can never start a second playback.
 */
@Entity(tableName = "attempts")
data class AttemptEntity(
    @PrimaryKey val attemptId: String,
    val sessionId: String,
    val sequence: Int,
    val requestedAtMs: Long,
    val expiresAtMs: Long,
    val ringSeconds: Int,
    val pairEpoch: Int,
    val policyRevision: Int,
    val deviceId: String,
    val state: String,
    val pairId: String? = null,
    val registrationEpoch: Int? = null,
    val startedAtMs: Long? = null,
    val endedAtMs: Long? = null,
    val terminalReason: String? = null,
    val createdAtMs: Long,
)

/**
 * Durable acknowledgment queue. Rows are written before any network attempt and
 * marked submitted only after the server accepts them.
 */
@Entity(tableName = "ack_events", indices = [Index("submittedAtMs")])
data class AckEventEntity(
    @PrimaryKey val eventId: String,
    val sessionId: String,
    val attemptId: String,
    val eventType: String,
    val localOccurredAtMs: Long,
    val createdAtMs: Long,
    val submittedAtMs: Long? = null,
    val reason: String? = null,
    val deviceId: String? = null,
)
