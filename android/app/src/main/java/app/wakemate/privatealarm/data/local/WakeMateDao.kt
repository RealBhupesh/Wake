package app.wakemate.privatealarm.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface WakeMateDao {

    /** Returns -1 when the attempt already exists, which is how duplicates are dropped. */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAttempt(attempt: AttemptEntity): Long

    @Query("SELECT * FROM attempts WHERE attemptId = :attemptId")
    suspend fun attempt(attemptId: String): AttemptEntity?

    @Query("SELECT * FROM attempts WHERE state IN ('RESERVED','RINGING') ORDER BY requestedAtMs DESC LIMIT 1")
    suspend fun activeAttempt(): AttemptEntity?

    @Query("SELECT * FROM attempts WHERE sessionId = :sessionId")
    suspend fun sessionAttempts(sessionId: String): List<AttemptEntity>

    @Query("SELECT COUNT(*) FROM attempts WHERE requestedAtMs >= :since AND deviceId = :deviceId")
    suspend fun dayCount(deviceId: String, since: Long): Int

    @Query("DELETE FROM attempts WHERE createdAtMs < :beforeMs AND state NOT IN ('RESERVED','RINGING')")
    suspend fun pruneHistory(beforeMs: Long)

    @Query(
        "UPDATE attempts SET state = :state, startedAtMs = COALESCE(:startedAtMs, startedAtMs), endedAtMs = :endedAtMs, " +
            "terminalReason = :terminalReason WHERE attemptId = :attemptId AND state IN ('RESERVED','RINGING')",
    )
    suspend fun updateAttemptState(
        attemptId: String,
        state: String,
        startedAtMs: Long?,
        endedAtMs: Long?,
        terminalReason: String?,
    ): Int

    @Query("SELECT * FROM attempts WHERE deviceId = :deviceId ORDER BY requestedAtMs DESC LIMIT 30")
    fun recentAttempts(deviceId: String): kotlinx.coroutines.flow.Flow<List<AttemptEntity>>

    @Query("SELECT COUNT(*) FROM ack_events WHERE submittedAtMs IS NULL AND deviceId = :deviceId")
    fun pendingCount(deviceId: String): kotlinx.coroutines.flow.Flow<Int>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAck(event: AckEventEntity): Long

    @Query("SELECT * FROM ack_events WHERE submittedAtMs IS NULL ORDER BY rowid ASC LIMIT 50")
    suspend fun pendingAcks(): List<AckEventEntity>

    @Query("UPDATE ack_events SET submittedAtMs = :submittedAtMs WHERE eventId = :eventId")
    suspend fun markAckSubmitted(eventId: String, submittedAtMs: Long)

    @Query("DELETE FROM ack_events WHERE submittedAtMs IS NOT NULL AND submittedAtMs < :beforeMs")
    suspend fun pruneSubmittedAcks(beforeMs: Long)

    @Query("SELECT COUNT(*) FROM ack_events WHERE submittedAtMs IS NULL")
    suspend fun pendingAckCount(): Int
}
