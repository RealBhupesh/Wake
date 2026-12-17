package app.wakemate.privatealarm.ui

import android.app.Application
import android.content.Intent
import androidx.core.content.ContextCompat
import app.wakemate.privatealarm.alarms.AlarmPlaybackService
import app.wakemate.privatealarm.alarms.AlarmReadiness
import app.wakemate.privatealarm.alarms.LocalFallbackScheduler
import app.wakemate.privatealarm.data.local.AttemptEntity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.wakemate.privatealarm.app.WakeMateApplication
import app.wakemate.privatealarm.auth.AuthRepository
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs
import app.wakemate.privatealarm.network.ApiException
import app.wakemate.privatealarm.network.MyState
import app.wakemate.privatealarm.network.PairCodeResult
import app.wakemate.privatealarm.network.ReadinessPayload
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

data class UiState(
    val configured: Boolean = true,
    val replaceDevice: Boolean = false,
    val history: List<AttemptEntity> = emptyList(),
    val pendingCount: Int = 0,
    val signedIn: Boolean = false,
    val approved: Boolean = false,
    val loading: Boolean = true,
    val authority: ReceiverPrefs.Authority? = null,
    val remote: MyState? = null,
    val error: String? = null,
    val notice: String? = null,
    val pairCode: PairCodeResult? = null,
    val readiness: ReadinessPayload? = null,
    val busy: Boolean = false,
)

/**
 * Screen state. Every mutation goes through the repository, which keeps local
 * authority authoritative over the server for disarm decisions.
 */
class AppViewModel(application: Application) : AndroidViewModel(application) {

    private val container = (application as WakeMateApplication).container
    private val auth = AuthRepository()

    private val app = application
    private val repo = container.repository
    private val _state = MutableStateFlow(UiState(configured = auth.configured, readiness = AlarmReadiness.read(application)))
    val state: StateFlow<UiState> = _state.asStateFlow()
    private var operation: Job? = null

    init {
        viewModelScope.launch {
            container.prefs.authority.collect { owner -> update { copy(authority = owner) } }
        }
        viewModelScope.launch {
            container.prefs.authority.map { it.installationId }.distinctUntilChanged().collectLatest { device ->
                container.database.dao().recentAttempts(device).collect { history -> update { copy(history = history) } }
            }
        }
        viewModelScope.launch {
            container.prefs.authority.map { it.installationId }.distinctUntilChanged().collectLatest { device ->
                container.database.dao().pendingCount(device).collect { count -> update { copy(pendingCount = count) } }
            }
        }
        update { copy(signedIn = auth.currentUser != null, loading = false) }
        if (auth.currentUser != null) connect()
    }

    private fun update(change: UiState.() -> UiState) { _state.value = _state.value.change() }

    /** UI actions are serialized. An owner disable preempts even an in-flight request. */
    private fun runAction(urgent: Boolean = false, block: suspend () -> Unit) {
        if (urgent) operation?.cancel() else if (_state.value.busy) return
        operation = viewModelScope.launch {
            update { copy(busy = true, error = null, notice = null) }
            try {
                block()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (e: ApiException) {
                if (e.reason == "UNAPPROVED" || e.status == 401) {
                    AlarmPlaybackService.stop(app)
                    repo.disableLocally()
                    update { copy(approved = false, remote = null, pairCode = null) }
                }
                update { copy(error = e.message ?: "Request failed. Try again.") }
            } catch (e: Exception) {
                update { copy(error = if (signedIn) "Could not sync. Check your connection and try again."
                    else "Could not sign in. Check your credentials and connection.") }
            } finally {
                if (kotlinx.coroutines.currentCoroutineContext()[Job]?.isActive == true) update { copy(busy = false) }
            }
        }
    }

    fun connect(email: String? = null, password: String? = null, replace: Boolean = false) = runAction {
        if (email != null && password != null) auth.signIn(email, password)
        val user = auth.currentUser ?: return@runAction
        update { copy(signedIn = true) }
        if (!auth.isApproved(forceRefresh = email != null)) {
            repo.disableLocally()
            update { copy(approved = false, error = "This account is not an approved receiver.") }
            return@runAction
        }
        container.prefs.bindAccount(user.uid)
        update { copy(approved = true) }
        val token = FirebaseMessaging.getInstance().token.await()
        try {
            repo.registerDevice(token, replace)
        } catch (e: ApiException) {
            if (e.reason != "PRECONDITION") throw e
            repo.disableLocally()
            update { copy(replaceDevice = true, error = "Another phone is registered. Replacing it will disable that phone.") }
            return@runAction
        }
        update { copy(replaceDevice = false) }
        if (container.prefs.snapshot().remoteBlockedLocally) repo.reconcileDisable()
        refresh()
        repo.reportReadiness(AlarmReadiness.read(app))
        container.scheduleSync()
    }

    fun signIn(email: String, password: String) = connect(email, password)

    fun signOut() = runAction(urgent = true) {
        AlarmPlaybackService.stop(app)
        val owner = container.prefs.snapshot()
        container.prefs.clearAuthority()
        LocalFallbackScheduler.cancel(app)
        val removed = owner.deviceId == null || runCatching {
            kotlinx.coroutines.withTimeout(5_000) { container.api.unregisterDevice(owner.deviceId) }
        }.isSuccess
        auth.signOut()
        _state.value = UiState(loading = false, readiness = AlarmReadiness.read(app),
            error = if (!removed) "Signed out locally. Reconnect and remove the phone to confirm server cleanup." else null)
    }

    private suspend fun refresh() {
        val snapshot = repo.refreshFromServer()
        val owner = container.prefs.snapshot()
        LocalFallbackScheduler.reschedule(app, owner)
        update { copy(remote = snapshot, authority = owner,
            pairCode = pairCode?.takeIf { snapshot.pair == null && snapshot.serverTimeMs < it.expiresAtMs }) }
    }

    fun syncFromServer() = runAction {
        if (container.prefs.snapshot().pendingRevocation != null) repo.reconcileDisable()
        refresh()
    }

    fun onResume() {
        val actual = AlarmReadiness.read(app)
        update { copy(readiness = actual) }
        if (_state.value.approved) runAction {
            if (container.prefs.snapshot().remoteBlockedLocally) repo.reconcileDisable()
            refresh()
            repo.reportReadiness(actual)
        }
    }

    fun setArmed(armed: Boolean) {
        if (!armed) AlarmPlaybackService.stop(app)
        runAction(urgent = !armed) {
            if (!armed) {
                repo.disableLocally()
                update { copy(notice = "Remote wake-ups are off on this phone.") }
                repo.reconcileDisable()
            } else {
                val actual = AlarmReadiness.read(app)
                update { copy(readiness = actual) }
                if (!actual.ready) {
                    update { copy(error = "Check setup before arming.") }
                    return@runAction
                }
                repo.reportReadiness(actual)
                repo.arm()
                update { copy(notice = "Remote wake-ups on.") }
            }
            refresh()
        }
    }

    fun testAlarm() {
        val actual = AlarmReadiness.read(app)
        update { copy(readiness = actual, error = null) }
        if (!actual.ready) {
            update { copy(error = "Check notifications, Do Not Disturb and alarm volume.") }
            return
        }
        runCatching {
            ContextCompat.startForegroundService(app, Intent(app, AlarmPlaybackService::class.java).apply {
                action = AlarmPlaybackService.ACTION_TEST
                putExtra(AlarmPlaybackService.EXTRA_SESSION_ID, "test")
                putExtra(AlarmPlaybackService.EXTRA_ATTEMPT_ID, "test-${java.util.UUID.randomUUID()}")
            })
        }.onFailure { update { copy(error = "The test alarm could not start.") } }
    }

    fun updateWindow(days: Set<Int>, startMinute: Int, endMinute: Int, timezone: String,
        confirmation: Boolean, repeat: Boolean, maxRingSeconds: Int) = runAction {
        repo.updateWindow(days, startMinute, endMinute, timezone, confirmation, repeat, maxRingSeconds)
        refresh()
        update { copy(notice = "Window saved.") }
    }

    fun saveFallback(enabled: Boolean, minute: Int, days: Set<Int>) = runAction {
        container.prefs.setFallback(enabled, minute, days)
        val next = LocalFallbackScheduler.reschedule(app, container.prefs.snapshot())
        update { copy(notice = if (next != null) "Backup alarm scheduled." else "Backup alarm off.") }
    }

    fun createPairCode() = runAction {
        val code = container.api.createPairCode()
        update { copy(pairCode = code) }
    }

    fun expireCode() = update { copy(pairCode = null) }

    fun resolvePair(pairId: String, approve: Boolean) = runAction {
        container.api.resolvePair(pairId, approve)
        expireCode()
        refresh()
        update { copy(notice = if (approve) "Paired. Turn on remote wake-ups from Home." else "Request rejected.") }
    }

    fun revokePair() {
        AlarmPlaybackService.stop(app)
        runAction(urgent = true) {
            repo.disableLocally(revoke = true)
            update { copy(pairCode = null, notice = "Remote access blocked on this phone. Syncing removal…") }
            repo.reconcileDisable()
            refresh()
            update { copy(notice = "Pairing removed.") }
        }
    }
}
