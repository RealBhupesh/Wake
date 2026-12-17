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
class ReceiverPrefs(private val store: DataStore<Preferences>) {
    constructor(context: Context) : this(context.dataStore)


    data class Authority(
        val installationId: String,
        val ownerUid: String?,
        val pendingRevocation: String?,
        val awakeWindow: String?,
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
        val ownerUid = stringPreferencesKey("owner_uid")
        val pendingRevocation = stringPreferencesKey("pending_revocation")
        val awakeWindow = stringPreferencesKey("awake_window")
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
        val awakeSessionIds = stringSetPreferencesKey("awake_sessions")
    }

    val authority: Flow<Authority> = store.data.map { prefs ->
        Authority(
            ownerUid = prefs[Keys.ownerUid],
            pendingRevocation = prefs[Keys.pendingRevocation],
            awakeWindow = prefs[Keys.awakeWindow],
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

    suspend fun bindAccount(uid: String) {
        store.edit {
            if (it[Keys.ownerUid] != uid) {
                it.clear()
                it[Keys.ownerUid] = uid
                it[Keys.remoteBlockedLocally] = true
            }
            if (it[Keys.installationId].isNullOrBlank()) it[Keys.installationId] = UUID.randomUUID().toString()
        }
    }

    suspend fun setDevice(owner: String, deviceId: String, epoch: Int, revision: Int, armed: Boolean) {
        store.edit {
            check(it[Keys.ownerUid] == owner && it[Keys.installationId] == deviceId)
            // A token refresh must not copy a new server revision onto an old window.
            if (it[Keys.deviceId] != deviceId || it[Keys.deviceEpoch] != epoch ||
                revision != it[Keys.policyRevision] || !armed) {
                it[Keys.armed] = false
            }
            it[Keys.deviceId] = deviceId
            it[Keys.deviceEpoch] = epoch
        }
    }

    // No response to a background refresh can arm this phone. Only the exact
    // acknowledgement of an explicit arm request clears the local block.
    suspend fun applySnapshot(state: app.wakemate.privatealarm.network.MyState) {
        val receiver = checkNotNull(state.receiver)
        val device = receiver.device
        val pair = state.pair?.takeIf { it.status == "ACTIVE" }
        store.edit {
            if (it[Keys.ownerUid] != state.uid || receiver.policyRevision < (it[Keys.policyRevision] ?: 0)) return@edit
            val registered = device != null && device.enabled && device.fcmTokenValid &&
                device.deviceId == it[Keys.deviceId] && device.registrationEpoch == it[Keys.deviceEpoch]
            val samePair = pair != null && pair.pairId == it[Keys.pairId] && pair.pairEpoch == it[Keys.pairEpoch]
            if (!registered || !samePair || !receiver.armed || it[Keys.remoteBlockedLocally] == true) {
                it[Keys.armed] = false
            }
            if (!registered) {
                it.remove(Keys.deviceId)
                it.remove(Keys.deviceEpoch)
            }
            if (pair != null && it[Keys.pendingRevocation] == null) {
                it[Keys.pairId] = pair.pairId
                it[Keys.pairEpoch] = pair.pairEpoch
            } else {
                it.remove(Keys.pairId)
                it.remove(Keys.pairEpoch)
            }
            it[Keys.policyRevision] = receiver.policyRevision
            it[Keys.allowedDays] = receiver.allowedDays.map(Int::toString).toSet()
            it[Keys.startMinute] = receiver.startMinute
            it[Keys.endMinute] = receiver.endMinute
            it[Keys.timezone] = receiver.timezone
            it[Keys.requireConfirmation] = receiver.requireConfirmation
            it[Keys.localRepeat] = receiver.localRepeatEnabled
            it[Keys.maxRingSeconds] = receiver.maxRingSeconds
        }
    }

    suspend fun savePolicy(before: Authority, policy: app.wakemate.privatealarm.network.PolicyState, arm: Boolean = false) {
        store.edit {
            check(it[Keys.ownerUid] == before.ownerUid && it[Keys.policyRevision] == before.policyRevision)
            if (arm) {
                check(policy.armed && before.hasAuthority && before.pairId == it[Keys.pairId] &&
                    before.deviceId == it[Keys.deviceId] && it[Keys.pendingRevocation] == null)
                it.remove(Keys.awakeWindow)
                it[Keys.remoteBlockedLocally] = false
            }
            it[Keys.armed] = policy.armed && (arm || it[Keys.armed] == true) && it[Keys.remoteBlockedLocally] != true
            it[Keys.allowedDays] = policy.allowedDays.map(Int::toString).toSet()
            it[Keys.startMinute] = policy.startMinute
            it[Keys.endMinute] = policy.endMinute
            it[Keys.timezone] = policy.timezone
            it[Keys.requireConfirmation] = policy.requireConfirmation
            it[Keys.localRepeat] = policy.localRepeatEnabled
            it[Keys.maxRingSeconds] = policy.maxRingSeconds
            it[Keys.policyRevision] = policy.policyRevision
        }
    }

    suspend fun block(revoke: Boolean = false) {
        store.edit {
            it[Keys.armed] = false
            it[Keys.remoteBlockedLocally] = true
            if (revoke) {
                val pair = it[Keys.pairId]
                if (pair != null) it[Keys.pendingRevocation] = pair
                it.remove(Keys.pairId)
                it.remove(Keys.pairEpoch)
            }
        }
    }

    suspend fun revoked(pairId: String) {
        store.edit {
            if (it[Keys.pendingRevocation] == pairId) it.remove(Keys.pendingRevocation)
        }
    }

    suspend fun setFallback(enabled: Boolean, minute: Int, days: Set<Int>) {
        store.edit {
            it[Keys.fallbackEnabled] = enabled
            it[Keys.fallbackMinute] = minute
            it[Keys.fallbackDays] = days.map(Int::toString).toSet()
        }
    }

    suspend fun markSessionAwake(sessionId: String, windowKey: String?) {
        store.edit { prefs ->
            if (windowKey != null) prefs[Keys.awakeWindow] = windowKey
            val current = prefs[Keys.awakeSessionIds]?.toMutableSet() ?: mutableSetOf()
            current.add(sessionId)
            prefs[Keys.awakeSessionIds] = current.toList().takeLast(20).toSet()
        }
    }

    suspend fun isSessionAwake(sessionId: String): Boolean =
        store.data.first()[Keys.awakeSessionIds]?.contains(sessionId) == true

    /** Sign-out and unpair clear local authority completely; nothing auto-re-arms. */
    suspend fun clearAuthority() {
        store.edit {
            it.remove(Keys.deviceId)
            it.remove(Keys.deviceEpoch)
            it.remove(Keys.pairId)
            it.remove(Keys.pairEpoch)
            it.remove(Keys.policyRevision)
            it[Keys.fallbackEnabled] = false
            it[Keys.armed] = false
            it[Keys.remoteBlockedLocally] = true
        }
    }
}
