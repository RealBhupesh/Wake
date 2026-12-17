package app.wakemate.privatealarm

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.wakemate.privatealarm.alarms.RemoteCommand
import app.wakemate.privatealarm.data.ReceiverRepository
import app.wakemate.privatealarm.data.local.WakeMateDatabase
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs
import app.wakemate.privatealarm.network.*
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/** Real Room and DataStore, no credentials, network, audio or personal phone state. */
@RunWith(AndroidJUnit4::class)
class AlarmServiceInstrumentationTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun isolated(test: suspend (ReceiverRepository, WakeMateDatabase, ReceiverPrefs, RemoteCommand) -> Unit) =
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
            val storeFile = File(context.cacheDir, "${UUID.randomUUID()}.preferences_pb")
            val prefs = ReceiverPrefs(PreferenceDataStoreFactory.create(scope = scope) { storeFile })
            val db = Room.inMemoryDatabaseBuilder(context, WakeMateDatabase::class.java).build()
            try {
                prefs.bindAccount("owner")
                val device = prefs.snapshot().installationId
                prefs.setDevice("owner", device, 1, 1, false)
                val days = (0..6).toList()
                val pair = UUID.randomUUID().toString()
                prefs.applySnapshot(MyState(uid = "owner", role = "receiver", pair = PairState(pair, "ACTIVE", 2),
                    receiver = ReceiverState(policyRevision = 1, allowedDays = days, startMinute = 0, endMinute = 0,
                        device = DeviceState(deviceId = device, enabled = true, registrationEpoch = 1))))
                prefs.savePolicy(prefs.snapshot(), PolicyState(2, true, days, 0, 0), arm = true)
                val now = System.currentTimeMillis()
                val command = RemoteCommand(UUID.randomUUID().toString(), UUID.randomUUID().toString(), 1,
                    pair, 2, 2, device, 1, now, now + 30_000, 90)
                test(repository(prefs, db), db, prefs, command)
            } finally {
                scope.coroutineContext[Job]?.cancelAndJoin()
                db.close()
                storeFile.delete()
            }
        }

    private fun repository(prefs: ReceiverPrefs, db: WakeMateDatabase) =
        ReceiverRepository(prefs, db, WakeApi(OkHttpClient(), "https://example.invalid")) {}

    @Test fun concurrentDuplicatesDoNotInterruptOrRegressRinging() = isolated { repo, db, _, cmd ->
        val accepted = coroutineScope {
            List(4) { async(Dispatchers.Default) { repo.reserveAttempt(cmd) } }.awaitAll()
        }
        assertEquals(1, accepted.count { it })
        repo.transition(cmd.attemptId, "RINGING", "player_started")
        repo.recoverInterruptedAttempts()
        assertFalse(repo.reserveAttempt(cmd))
        assertEquals("RINGING", db.dao().activeAttempt()?.state)
        repo.transition(cmd.attemptId, "STOPPED", "local_stop")
        repo.transition(cmd.attemptId, "RINGING", "late")
        assertNull(db.dao().activeAttempt())
        assertEquals(listOf("RECEIVED", "RINGING", "STOPPED"), db.dao().pendingAcks().map { it.eventType })
        assertEquals("local_stop", db.dao().pendingAcks().last().reason)
    }

    @Test fun restartAndLocalBlockAreFailClosed() = isolated { repo, db, prefs, cmd ->
        assertTrue(repo.reserveAttempt(cmd))
        assertNotNull(repo.commandForPlayback(cmd.sessionId, cmd.attemptId))
        repo.disableLocally(revoke = true)
        assertNull(repo.commandForPlayback(cmd.sessionId, cmd.attemptId))
        assertEquals(cmd.pairId, prefs.snapshot().pendingRevocation)
        val fresh = repository(prefs, db)
        fresh.recoverInterruptedAttempts()
        fresh.recoverInterruptedAttempts()
        assertEquals(listOf("RECEIVED", "INTERRUPTED"), db.dao().pendingAcks().map { it.eventType })
        assertFalse(fresh.reserveAttempt(cmd))
    }

    @Test fun awakeBlocksAnotherSessionInTheSameWindow() = isolated { repo, db, _, cmd ->
        assertTrue(repo.reserveAttempt(cmd))
        repo.transition(cmd.attemptId, "AWAKE_CONFIRMED", "owner_confirmed")
        val next = cmd.copy(attemptId = UUID.randomUUID().toString(), sessionId = UUID.randomUUID().toString())
        assertFalse(repo.reserveAttempt(next))
        assertEquals("session_already_awake", db.dao().pendingAcks().last().reason)
    }
}
