package app.wakemate.privatealarm.data.prefs

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "wakemate_receiver")

/**
 * Durable receiver authority and settings. Everything the local policy check
 * needs lives here, so a command can be judged with no network at all.
 */
class ReceiverPrefs(private val context: Context) {

    data class Authority(
        val installationId: String,
        val deviceId: String?,
        val deviceRegistrationEpoch: Int,
        val pairId: String?,
        val pairEpoch: Int,
        val policyRevision: Int,
        val armed: Boolean,
        val allowedDays: Set<Int>,
        val startMinute: Int,
        val endMinute: Int,
        val timezone: String,
        val requireConfirmation: Boolean,
        val localRepeatEnabled: Boolean,
        val maxRingSeconds: Int,
        val fallbackEnabled: Boolean,
        val fallbackMinute: Int,
        val fallbackDays: Set<Int>,
        val remoteBlockedLocally: Boolean,
    ) {
        /** A command may only be considered when every authority field is present. */
        val hasAuthority: Boolean
            get() = !deviceId.isNullOrBlank() && !pairId.isNullOrBlank() && pairEpoch > 0 && policyRevision > 0
    }

    private object Keys {
        val installationId = stringPreferencesKey("installation_id")
        val deviceId = stringPreferencesKey("device_id")
        val deviceEpoch = intPreferencesKey("device_registration_epoch")
        val pairId = stringPreferencesKey("pair_id")
        val pairEpoch = intPreferencesKey("pair_epoch")
        val policyRevision = intPreferencesKey("policy_revision")
        val armed = booleanPreferencesKey("armed")
        val allowedDays = stringSetPreferencesKey("allowed_days")
        val startMinute = intPreferencesKey("start_minute")
        val endMinute = intPreferencesKey("end_minute")
        val timezone = stringPreferencesKey("timezone")
        val requireConfirmation = booleanPreferencesKey("require_confirmation")
        val localRepeat = booleanPreferencesKey("local_repeat")
        val maxRingSeconds = intPreferencesKey("max_ring_seconds")
        val fallbackEnabled = booleanPreferencesKey("fallback_enabled")
        val fallbackMinute = intPreferencesKey("fallback_minute")
        val fallbackDays = stringSetPreferencesKey("fallback_days")
        val remoteBlockedLocally = booleanPreferencesKey("remote_blocked_locally")
        val terminalAttempts = stringSetPreferencesKey("terminal_attempts")
        val awakeSessionIds = stringSetPreferencesKey("awake_sessions")
    }

    val authority: Flow<Authority> = context.dataStore.data.map { prefs ->
        Authority(
            installationId = prefs[Keys.installationId] ?: "",
            deviceId = prefs[Keys.deviceId],
            deviceRegistrationEpoch = prefs[Keys.deviceEpoch] ?: 0,
            pairId = prefs[Keys.pairId],
            pairEpoch = prefs[Keys.pairEpoch] ?: 0,
            policyRevision = prefs[Keys.policyRevision] ?: 0,
            armed = prefs[Keys.armed] ?: false,
            allowedDays = prefs[Keys.allowedDays]?.mapNotNull(String::toIntOrNull)?.toSet() ?: (0..6).toSet(),
            startMinute = prefs[Keys.startMinute] ?: 330,
            endMinute = prefs[Keys.endMinute] ?: 420,
            timezone = prefs[Keys.timezone] ?: "Asia/Kolkata",
            requireConfirmation = prefs[Keys.requireConfirmation] ?: false,
            localRepeatEnabled = prefs[Keys.localRepeat] ?: false,
            maxRingSeconds = prefs[Keys.maxRingSeconds] ?: 90,
            fallbackEnabled = prefs[Keys.fallbackEnabled] ?: false,
            fallbackMinute = prefs[Keys.fallbackMinute] ?: 365,
            fallbackDays = prefs[Keys.fallbackDays]?.mapNotNull(String::toIntOrNull)?.toSet() ?: (0..6).toSet(),
            remoteBlockedLocally = prefs[Keys.remoteBlockedLocally] ?: false,
        )
    }

    suspend fun snapshot(): Authority = authority.first()

    suspend fun ensureInstallationId(): String {
        val existing = context.dataStore.data.first()[Keys.installationId]
        if (!existing.isNullOrBlank()) return existing
        val created = UUID.randomUUID().toString()
        context.dataStore.edit { it[Keys.installationId] = created }
        return created
    }

    suspend fun setDevice(deviceId: String, registrationEpoch: Int, policyRevision: Int) {
        context.dataStore.edit {
            it[Keys.deviceId] = deviceId
            it[Keys.deviceEpoch] = registrationEpoch
            it[Keys.policyRevision] = policyRevision
        }
    }

    suspend fun setPair(pairId: String, pairEpoch: Int) {
        context.dataStore.edit {
            it[Keys.pairId] = pairId
            it[Keys.pairEpoch] = pairEpoch
        }
    }

    suspend fun setPolicy(
        armed: Boolean,
        allowedDays: Set<Int>,
        startMinute: Int,
        endMinute: Int,
        timezone: String,
        requireConfirmation: Boolean,
        localRepeatEnabled: Boolean,
        maxRingSeconds: Int,
        policyRevision: Int,
    ) {
        context.dataStore.edit {
            it[Keys.armed] = armed
            it[Keys.allowedDays] = allowedDays.map(Int::toString).toSet()
            it[Keys.startMinute] = startMinute
            it[Keys.endMinute] = endMinute
            it[Keys.timezone] = timezone
            it[Keys.requireConfirmation] = requireConfirmation
            it[Keys.localRepeat] = localRepeatEnabled
            it[Keys.maxRingSeconds] = maxRingSeconds
            it[Keys.policyRevision] = policyRevision
        }
    }

    suspend fun setFallback(enabled: Boolean, minute: Int, days: Set<Int>) {
        context.dataStore.edit {
            it[Keys.fallbackEnabled] = enabled
            it[Keys.fallbackMinute] = minute
            it[Keys.fallbackDays] = days.map(Int::toString).toSet()
        }
    }

    /** Local disable wins over anything the server says until reconciliation. */
    suspend fun setRemoteBlockedLocally(blocked: Boolean) {
        context.dataStore.edit { it[Keys.remoteBlockedLocally] = blocked }
    }

    suspend fun markTerminalAttempt(attemptId: String) {
        context.dataStore.edit { prefs ->
            val current = prefs[Keys.terminalAttempts]?.toMutableSet() ?: mutableSetOf()
            current.add(attemptId)
            prefs[Keys.terminalAttempts] = current.takeLast(50).toSet()
        }
    }

    suspend fun isTerminalAttempt(attemptId: String): Boolean =
        context.dataStore.data.first()[Keys.terminalAttempts]?.contains(attemptId) == true

    suspend fun markSessionAwake(sessionId: String) {
        context.dataStore.edit { prefs ->
            val current = prefs[Keys.awakeSessionIds]?.toMutableSet() ?: mutableSetOf()
            current.add(sessionId)
            prefs[Keys.awakeSessionIds] = current.takeLast(20).toSet()
        }
    }

    suspend fun isSessionAwake(sessionId: String): Boolean =
        context.dataStore.data.first()[Keys.awakeSessionIds]?.contains(sessionId) == true

    /** Sign-out and unpair clear local authority completely; nothing auto-re-arms. */
    suspend fun clearAuthority() {
        context.dataStore.edit {
            it.remove(Keys.deviceId)
            it.remove(Keys.deviceEpoch)
            it.remove(Keys.pairId)
            it.remove(Keys.pairEpoch)
            it.remove(Keys.policyRevision)
            it[Keys.armed] = false
            it[Keys.remoteBlockedLocally] = true
        }
    }
}
