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

    /** Any *other* attempt still holding the single playback slot. */
    @Query(
        "SELECT * FROM attempts WHERE state IN ('RESERVED','RINGING') AND attemptId != :attemptId " +
            "ORDER BY requestedAtMs DESC LIMIT 1",
    )
    suspend fun otherActiveAttempt(attemptId: String): AttemptEntity?

    @Query(
        "UPDATE attempts SET state = 'INTERRUPTED', endedAtMs = :nowMs, terminalReason = :reason " +
            "WHERE state IN ('RESERVED','RINGING')",
    )
    suspend fun interruptActiveAttempts(nowMs: Long, reason: String): Int

    @Query(
        "UPDATE attempts SET state = :state, startedAtMs = :startedAtMs, endedAtMs = :endedAtMs, " +
            "terminalReason = :terminalReason WHERE attemptId = :attemptId",
    )
    suspend fun updateAttemptState(
        attemptId: String,
        state: String,
        startedAtMs: Long?,
        endedAtMs: Long?,
        terminalReason: String?,
    )

    @Query("SELECT * FROM attempts ORDER BY requestedAtMs DESC LIMIT :limit")
    suspend fun recentAttempts(limit: Int): List<AttemptEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAck(event: AckEventEntity): Long

    @Query("SELECT * FROM ack_events WHERE submittedAtMs IS NULL ORDER BY createdAtMs ASC LIMIT 50")
    suspend fun pendingAcks(): List<AckEventEntity>

    @Query("UPDATE ack_events SET submittedAtMs = :submittedAtMs WHERE eventId = :eventId")
    suspend fun markAckSubmitted(eventId: String, submittedAtMs: Long)

    @Query("DELETE FROM ack_events WHERE submittedAtMs IS NOT NULL AND submittedAtMs < :beforeMs")
    suspend fun pruneSubmittedAcks(beforeMs: Long)

    @Query("SELECT COUNT(*) FROM ack_events WHERE submittedAtMs IS NULL")
    suspend fun pendingAckCount(): Int
}
