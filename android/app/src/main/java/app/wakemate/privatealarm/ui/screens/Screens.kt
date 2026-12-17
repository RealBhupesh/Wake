package app.wakemate.privatealarm.ui.screens

import android.app.TimePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import app.wakemate.privatealarm.ui.theme.Ink
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs
import app.wakemate.privatealarm.network.MyState
import app.wakemate.privatealarm.network.ReadinessPayload
import app.wakemate.privatealarm.ui.UiState
import app.wakemate.privatealarm.ui.theme.Coral
import app.wakemate.privatealarm.ui.theme.Purple

@Composable
private fun Screen(title: String, subtitle: String? = null, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(title, style = MaterialTheme.typography.headlineSmall)
        if (subtitle != null) {
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        content()
    }
}

/** Errors and confirmations must be visible: a silent save looked like success. */
@Composable
private fun MessageBanner(state: UiState) {
    val error = state.error
    val notice = state.notice
    if (error != null) {
        Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    } else if (notice != null) {
        Text(notice, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun SectionCard(content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { content() }
    }
}

@Composable
fun WelcomeScreen(
    busy: Boolean,
    error: String?,
    onSignIn: (String, String) -> Unit,
) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }

    Screen(
        title = "WakeMate",
        subtitle = "A private alarm a trusted friend can ring, only with your consent.",
    ) {
        SectionCard {
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("Email") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Password") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
            Button(
                onClick = { onSignIn(email, password) },
                enabled = !busy && email.isNotBlank() && password.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (busy) "Signing in…" else "Sign in") }
        }
        Text(
            "Accounts are created by the owner. There is no public sign-up in this app.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun SetupScreen(state: UiState, onSettings: (String) -> Unit, onTestAlarm: () -> Unit, onContinue: () -> Unit) {
    val ready = state.readiness ?: return
    Screen(
        title = if (state.configured) "Set up your alarm" else "WakeMate · local test",
        subtitle = if (state.configured) "Check your alarm before pairing. You can change these settings anytime."
            else "This build has no Firebase configuration. You can test the sound here, but pairing and remote wake-ups are unavailable.",
    ) {
        MessageBanner(state)
        SectionCard {
            Text("Required for wake-ups", style = MaterialTheme.typography.labelLarge)
            Fact("Alarm notifications", if (ready.notifications) "Allowed" else "Blocked")
            if (!ready.notifications) {
                Button(onClick = { onSettings("notifications") }) { Text("Allow notifications") }
                TextButton(onClick = { onSettings("app") }) { Text("Open app settings") }
            }
            Fact("Alarm volume", if (ready.alarmVolumeAudible) "On" else "Muted")
            Fact("Do Not Disturb", if (ready.dndAllowsAlarms) "Alarms allowed" else "Check settings")
            OutlinedButton(onClick = { onSettings("sound") }) { Text("Sound settings") }
            Text("A five-second test uses your phone’s alarm volume. It won’t alert your friend.")
            Button(onClick = onTestAlarm, enabled = ready.ready, modifier = Modifier.fillMaxWidth()) { Text("Play test alarm") }
        }
        SectionCard {
            Text("Optional access", style = MaterialTheme.typography.labelLarge)
            Text(if (ready.fullScreen) "Full-screen alerts allowed." else "Use Stop in the notification if the alarm screen doesn’t open.")
            if (!ready.fullScreen) TextButton(onClick = { onSettings("full") }) { Text("Full-screen alerts") }
            Text(if (ready.exactAlarm) "Exact backup alarms allowed." else "Without exact access, a backup may ring late.")
            if (!ready.exactAlarm) TextButton(onClick = { onSettings("exact") }) { Text("Alarms & reminders") }
        }
        SectionCard {
            Text("iQOO / Vivo", style = MaterialTheme.typography.labelLarge)
            Text("Check auto-start and battery restrictions. Test with the screen locked and the charger unplugged before relying on this phone.")
            TextButton(onClick = { onSettings("app") }) { Text("Open app settings") }
        }
        if (state.configured) Button(onClick = onContinue, modifier = Modifier.fillMaxWidth()) { Text("Continue") }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().toggleable(checked, role = Role.Switch, onValueChange = onChange),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = null)
    }
}

@Composable
fun HomeScreen(
    state: UiState,
    onToggleArmed: (Boolean) -> Unit,
    onTestAlarm: () -> Unit,
    onOpenPairing: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    onOpenHistory: () -> Unit,
    onSync: () -> Unit,
    onSetup: () -> Unit,
) {
    val authority = state.authority
    val remote = state.remote
    val pairStatus = remote?.pair?.status ?: if (authority?.pairId != null) "ACTIVE" else "NONE"
    val window = authority?.let {
        "${it.startMinute / 60}:${(it.startMinute % 60).toString().padStart(2, '0')}–" +
            "${it.endMinute / 60}:${(it.endMinute % 60).toString().padStart(2, '0')} (${it.timezone})"
    } ?: "—"

    Screen(title = "WakeMate", subtitle = remote?.receiver?.displayName) {
        MessageBanner(state)
        SectionCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("Remote wake-ups", style = MaterialTheme.typography.labelLarge)
                    Text(
                        if (authority?.armed == true) "On" else "Off",
                        style = MaterialTheme.typography.headlineSmall,
                        color = if (authority?.armed == true) Purple else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(
                    checked = authority?.armed == true,
                    enabled = authority?.armed == true || (!state.busy && authority?.hasAuthority == true && state.readiness?.ready == true),
                    onCheckedChange = onToggleArmed,
                )
            }
            Text("Allowed: $window", style = MaterialTheme.typography.bodyMedium)
            if (authority?.fallbackEnabled == true) {
                val next = app.wakemate.privatealarm.alarms.NextOccurrence.next(
                    System.currentTimeMillis(), authority.fallbackMinute, authority.fallbackDays, authority.timezone,
                )
                Text("Next backup: " + (next?.let { java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it)) } ?: "Check setup"))
            }
            if (authority?.pendingRevocation != null) Text("Blocked here. Connect to finish unpairing.")
            Text(if (state.readiness?.ready == true) "Alarm settings ready" else "Check setup before arming")
            remote?.pair?.controllerDisplayName?.let { Text("Friend: $it") }
            Text(
                "Pairing: ${pairStatus.lowercase()}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        Button(
            onClick = onTestAlarm,
            colors = ButtonDefaults.buttonColors(containerColor = Coral, contentColor = Ink),
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Test alarm") }

        SectionCard {
            Text("Next steps", style = MaterialTheme.typography.labelLarge)
            OutlinedButton(onClick = onSetup, modifier = Modifier.fillMaxWidth()) { Text("Check setup") }
            OutlinedButton(onClick = onOpenPairing, modifier = Modifier.fillMaxWidth()) { Text("Pairing") }
            OutlinedButton(onClick = onOpenSettings, modifier = Modifier.fillMaxWidth()) { Text("Settings") }
            OutlinedButton(onClick = onOpenDiagnostics, modifier = Modifier.fillMaxWidth()) { Text("Diagnostics") }
            OutlinedButton(onClick = onOpenHistory, modifier = Modifier.fillMaxWidth()) { Text("History") }
            TextButton(onClick = onSync, modifier = Modifier.fillMaxWidth()) { Text("Sync now") }
        }
    }
}

@Composable
fun PairingScreen(
    state: UiState, onCreateCode: () -> Unit, onResolve: (String, Boolean) -> Unit, onRevoke: () -> Unit,
    onRefresh: () -> Unit, onExpire: () -> Unit,
) {
    val pair = state.remote?.pair
    val code = state.pairCode
    var confirm by remember { mutableStateOf(false) }
    Screen(title = "Pair a friend", subtitle = "Your friend can use mobile data or any Wi-Fi. Share the code privately.") {
        MessageBanner(state)
        SectionCard {
            when {
                state.authority?.pendingRevocation != null -> Text("Access is blocked here. Sync to finish removing the pairing.")
                pair?.status == "PENDING" && state.remote?.receiver?.pendingPairId == pair.pairId -> {
                    Text("Pair with ${pair.controllerDisplayName}?", style = MaterialTheme.typography.headlineSmall)
                    Text("Approve only if you recognise this person. Pairing does not turn on the alarm.")
                    Button(enabled = !state.busy, onClick = { onResolve(pair.pairId, true) }) { Text("Approve pairing") }
                    OutlinedButton(enabled = !state.busy, onClick = { onResolve(pair.pairId, false) }) { Text("Reject") }
                }
                pair?.status == "ACTIVE" || state.authority?.pairId != null -> {
                    Text("Paired with ${pair?.controllerDisplayName ?: "your friend"}")
                    Text("Use the Home switch to allow remote alarms during your chosen hours.")
                    OutlinedButton(onClick = { confirm = true }) { Text("Remove pairing") }
                }
                code != null -> {
                    val clipboard = LocalClipboardManager.current
                    var seconds by remember(code) { mutableStateOf(0L) }
                    LaunchedEffect(code) {
                        do {
                            seconds = ((code.expiresAtMs - System.currentTimeMillis() + 999) / 1000).coerceAtLeast(0)
                            if (seconds == 0L) { onExpire(); break }
                            delay(1000)
                        } while (true)
                    }
                    if (seconds > 0) {
                        Text(code.code, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                        Text("One use · expires in %d:%02d".format(seconds / 60, seconds % 60))
                        Button(onClick = { clipboard.setText(AnnotatedString(code.code)) }) { Text("Copy code") }
                        Text("Waiting for your friend to enter this code…")
                    }
                }
                else -> Button(onClick = onCreateCode, enabled = !state.busy && state.authority?.deviceId != null) {
                    Text("Create pairing code")
                }
            }
        }
        TextButton(onClick = onRefresh, enabled = !state.busy) { Text("Check pairing now") }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false }, title = { Text("Remove this friend?") },
            text = { Text("Remote access stops here immediately. Both phones must pair again after removal.") },
            confirmButton = { TextButton(onClick = { confirm = false; onRevoke() }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PickTime(label: String, minutes: Int, onChange: (Int) -> Unit) {
    val context = LocalContext.current
    OutlinedButton(modifier = Modifier.fillMaxWidth(), onClick = {
        TimePickerDialog(context, { _, hour, minute -> onChange(hour * 60 + minute) }, minutes / 60, minutes % 60, true).show()
    }) { Text("%s · %02d:%02d".format(label, minutes / 60, minutes % 60)) }
}

@Composable
private fun Days(days: Set<Int>, change: (Set<Int>) -> Unit) {
    (0..6).chunked(3).forEach { group ->
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            group.forEach { day ->
                val name = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")[day]
                FilterChip(selected = day in days, label = { Text(name) },
                    onClick = { change(if (day in days) days - day else days + day) })
            }
        }
    }
}

@Composable
fun SettingsScreen(
    state: UiState,
    onSave: (Set<Int>, Int, Int, String, Boolean, Boolean, Int) -> Unit,
    onFallback: (Boolean, Int, Set<Int>) -> Unit,
    onSignOut: () -> Unit,
) {
    val owner = state.authority ?: return
    var days by remember(owner.policyRevision) { mutableStateOf(owner.allowedDays) }
    var start by remember(owner.policyRevision) { mutableStateOf(owner.startMinute) }
    var end by remember(owner.policyRevision) { mutableStateOf(owner.endMinute) }
    var zone by remember(owner.policyRevision) { mutableStateOf(owner.timezone) }
    var confirmation by remember(owner.policyRevision) { mutableStateOf(owner.requireConfirmation) }
    var maxRing by remember(owner.policyRevision) { mutableStateOf(owner.maxRingSeconds) }
    var backup by remember { mutableStateOf(owner.fallbackEnabled) }
    var minute by remember { mutableStateOf(owner.fallbackMinute) }
    var backupDays by remember { mutableStateOf(owner.fallbackDays) }
    Screen(title = "Settings", subtitle = "Up to 90 seconds per alarm, five attempts per session and ten a day.") {
        MessageBanner(state)
        SectionCard {
            Text("Allowed hours", style = MaterialTheme.typography.labelLarge)
            PickTime("Start", start) { start = it }
            PickTime("End", end) { end = it }
            if (start == end) Text("Equal times allow the full selected day.")
            if (start > end) Text("Ends the following day.")
            Days(days) { days = it }
            OutlinedTextField(value = zone, onValueChange = { zone = it }, singleLine = true,
                label = { Text("Time zone, e.g. Asia/Kolkata") })
            TextButton(onClick = { zone = java.time.ZoneId.systemDefault().id }) { Text("Use phone time zone") }
            ToggleRow("Ask a maths question to confirm awake", confirmation) { confirmation = it }
            ToggleRow("Ring for 90 seconds instead of 45", maxRing == 90) { maxRing = if (it) 90 else 45 }
            Button(
                onClick = { onSave(days, start, end, zone, confirmation, false, maxRing) },
                enabled = !state.busy && days.isNotEmpty() && owner.deviceId != null &&
                    runCatching { java.time.ZoneId.of(zone) }.isSuccess,
            ) { Text("Save allowed hours") }
        }
        SectionCard {
            Text("Backup on this phone · ${owner.timezone}", style = MaterialTheme.typography.labelLarge)
            ToggleRow("Independent local alarm", backup) { backup = it }
            Text("Works without internet, even with remote wake-ups off. Signing out cancels this backup.")
            if (backup) {
                PickTime("Backup time", minute) { minute = it }
                Days(backupDays) { backupDays = it }
                if (state.readiness?.exactAlarm != true) Text("Approximate only. Allow exact alarms in setup for better timing.")
            }
            Button(enabled = !backup || backupDays.isNotEmpty(), onClick = { onFallback(backup, minute, backupDays) }) {
                Text("Save backup")
            }
        }
        TextButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth()) { Text("Sign out") }
    }
}

@Composable
fun DiagnosticsScreen(state: UiState, onSync: () -> Unit) {
    val device = state.remote?.receiver?.device
    val authority = state.authority
    Screen(title = "Diagnostics", subtitle = "Only what this app can actually observe.") {
        MessageBanner(state)
        SectionCard {
            Fact("Signed in", if (state.signedIn) "yes" else "no")
            Fact("Approved", if (state.approved) "yes" else "no")
            Fact("Device id", authority?.deviceId ?: "not registered")
            Fact("Registration epoch", authority?.deviceRegistrationEpoch?.toString() ?: "—")
            Fact("Pair id", authority?.pairId ?: "not paired")
            Fact("Policy revision", authority?.policyRevision?.toString() ?: "—")
            Fact("Armed", if (authority?.armed == true) "yes" else "no")
            Fact("FCM token valid", device?.fcmTokenValid?.let { if (it) "yes" else "no" } ?: "unknown")
            Fact("Last contact", device?.lastContactAtMs?.let { java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it)) } ?: "—")
            Fact("Pending acknowledgments", state.pendingCount.toString())
        }
        Button(onClick = onSync, modifier = Modifier.fillMaxWidth()) { Text("Sync now") }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun HistoryScreen(state: UiState) {
    val session: app.wakemate.privatealarm.network.SessionState? = state.remote?.session
    Screen(title = "History", subtitle = "Latest remote attempts on this phone. Local tests never report to your friend.") {
        state.history.forEach { row ->
            SectionCard {
                Text(java.text.DateFormat.getDateTimeInstance().format(java.util.Date(row.requestedAtMs)))
                Fact("Attempt ${row.sequence}", row.state.lowercase())
                row.terminalReason?.let { Text(it.replace('_', ' ')) }
            }
        }
        SectionCard {
            if (session == null) {
                if (state.history.isEmpty()) Text("No wake-up recorded yet.", style = MaterialTheme.typography.bodyMedium)
            } else {
                Fact("Session", session.sessionId.take(8))
                Fact("Status", session.status)
                Fact("Attempts", "${session.attemptCount} of ${session.maxAttempts}")
                Fact("Device status", session.activeAttempt?.deviceStatus ?: "—")
                Fact("Dispatch", session.activeAttempt?.dispatchStatus ?: "—")
            }
        }
    }
}
