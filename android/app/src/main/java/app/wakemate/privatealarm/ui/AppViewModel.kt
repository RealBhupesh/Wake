package app.wakemate.privatealarm.ui

import android.app.Application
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

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    init {
        refreshLocal()
        viewModelScope.launch {
            container.prefs.authority.collect { authority ->
                _state.value = _state.value.copy(authority = authority, signedIn = auth.currentUser != null)
            }
        }
    }

    private fun refreshLocal() {
        viewModelScope.launch {
            val signedIn = auth.currentUser != null
            val approved = if (signedIn) runCatching { auth.isApproved() }.getOrDefault(false) else false
            _state.value = _state.value.copy(
                signedIn = signedIn,
                approved = approved,
                authority = container.prefs.snapshot(),
                loading = false,
            )
            if (signedIn && approved) {
                syncFromServer()
                registerForPush()
            }
        }
    }

    fun signIn(email: String, password: String) {
        viewModelScope.launch {
            _state.value = _state.value.copy(busy = true, error = null)
            try {
                auth.signIn(email, password)
                refreshLocal()
            } catch (error: Exception) {
                _state.value = _state.value.copy(error = "Sign-in failed. Check the email and password.")
            } finally {
                _state.value = _state.value.copy(busy = false)
            }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            runCatching { container.repository.setArmed(false) }
            runCatching { auth.signOut() }
            container.prefs.clearAuthority()
            _state.value = UiState(signedIn = false, loading = false, authority = container.prefs.snapshot())
        }
    }

    fun syncFromServer() {
        viewModelScope.launch {
            try {
                container.repository.refreshFromServer()
                val state = container.api.getMyState()
                _state.value = _state.value.copy(remote = state, authority = container.prefs.snapshot(), error = null)
            } catch (error: ApiException) {
                _state.value = _state.value.copy(error = error.message)
            } catch (error: Exception) {
                _state.value = _state.value.copy(error = "Could not reach the server.")
            }
        }
    }

    fun registerForPush() {
        viewModelScope.launch {
            try {
                val token = FirebaseMessaging.getInstance().token.await()
                container.repository.registerDevice(token)
                reportReadiness()
            } catch (error: Exception) {
                _state.value = _state.value.copy(error = "Push registration failed. Check the Firebase setup.")
            }
        }
    }

    fun reportReadiness() {
        viewModelScope.launch {
            val readiness = _state.value.readiness ?: return@launch
            runCatching { container.repository.reportReadiness(readiness) }
        }
    }

    fun setReadiness(readiness: ReadinessPayload) {
        _state.value = _state.value.copy(readiness = readiness)
        reportReadiness()
    }

    fun setArmed(armed: Boolean) {
        viewModelScope.launch {
            _state.value = _state.value.copy(busy = true, error = null)
            try {
                container.repository.setArmed(armed)
                _state.value = _state.value.copy(
                    authority = container.prefs.snapshot(),
                    notice = if (armed) "Remote wake-ups on." else "Remote wake-ups off. Any alarm has stopped.",
                )
            } catch (error: ApiException) {
                _state.value = _state.value.copy(error = error.message)
            } finally {
                _state.value = _state.value.copy(busy = false)
            }
        }
    }

    fun testAlarm() {
        viewModelScope.launch {
            val intent = android.content.Intent(getApplication(), app.wakemate.privatealarm.alarms.AlarmPlaybackService::class.java).apply {
                action = app.wakemate.privatealarm.alarms.AlarmPlaybackService.ACTION_START
                putExtra(app.wakemate.privatealarm.alarms.AlarmPlaybackService.EXTRA_SESSION_ID, "local-test")
                putExtra(app.wakemate.privatealarm.alarms.AlarmPlaybackService.EXTRA_ATTEMPT_ID, "local-test-${System.currentTimeMillis()}")
                putExtra(app.wakemate.privatealarm.alarms.AlarmPlaybackService.EXTRA_RING_SECONDS, 5)
                putExtra(app.wakemate.privatealarm.alarms.AlarmPlaybackService.EXTRA_SENDER, "Test alarm")
            }
            runCatching {
                androidx.core.content.ContextCompat.startForegroundService(getApplication(), intent)
            }.onFailure {
                _state.value = _state.value.copy(error = "The test alarm could not start.")
            }
        }
    }

    /** Saving the window reports success or failure; silence was the old bug. */
    fun updateWindow(
        days: Set<Int>,
        startMinute: Int,
        endMinute: Int,
        timezone: String,
        requireConfirmation: Boolean,
        localRepeatEnabled: Boolean,
        maxRingSeconds: Int,
    ) {
        viewModelScope.launch {
            _state.value = _state.value.copy(busy = true, error = null, notice = null)
            try {
                container.repository.updateWindow(
                    allowedDays = days,
                    startMinute = startMinute,
                    endMinute = endMinute,
                    timezone = timezone,
                    requireConfirmation = requireConfirmation,
                    localRepeatEnabled = localRepeatEnabled,
                    maxRingSeconds = maxRingSeconds,
                )
                _state.value = _state.value.copy(authority = container.prefs.snapshot(), notice = "Window saved.")
                reportReadiness()
            } catch (error: ApiException) {
                _state.value = _state.value.copy(error = error.message)
            } catch (error: Exception) {
                _state.value = _state.value.copy(error = "Could not save the window. Try again when you are online.")
            } finally {
                _state.value = _state.value.copy(busy = false)
            }
        }
    }

    fun createPairCode() {
        viewModelScope.launch {
            try {
                val code = container.repository.createPairCode()
                _state.value = _state.value.copy(pairCode = code, error = null)
            } catch (error: ApiException) {
                _state.value = _state.value.copy(error = error.message)
            }
        }
    }

    fun resolvePair(pairId: String, approve: Boolean) {
        viewModelScope.launch {
            try {
                container.repository.resolvePair(pairId, approve)
                syncFromServer()
            } catch (error: ApiException) {
                _state.value = _state.value.copy(error = error.message)
            }
        }
    }

    fun revokePair() {
        viewModelScope.launch {
            runCatching { container.repository.setArmed(false) }
            container.repository.revokePair()
            _state.value = _state.value.copy(authority = container.prefs.snapshot(), notice = "Pairing removed.")
        }
    }

    fun clearMessages() {
        _state.value = _state.value.copy(error = null, notice = null)
    }
}
