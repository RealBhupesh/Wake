package app.wakemate.privatealarm.ui.screens

import androidx.compose.foundation.layout.Arrangement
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
fun SetupScreen(
    readiness: ReadinessPayload?,
    onReadiness: (ReadinessPayload) -> Unit,
    onTestAlarm: () -> Unit,
    onContinue: () -> Unit,
) {
    val current = readiness ?: ReadinessPayload(false, false, false, false)
    Screen(
        title = "Setup checklist",
        subtitle = "Remote wake-ups only work when the phone is allowed to wake itself. These switches are what you have actually granted.",
    ) {
        SectionCard {
            ToggleRow("Notifications allowed", current.notifications) { onReadiness(current.copy(notifications = it)) }
            ToggleRow("Foreground service allowed", current.foregroundService) { onReadiness(current.copy(foregroundService = it)) }
            ToggleRow("Full-screen alarm allowed", current.fullScreen) { onReadiness(current.copy(fullScreen = it)) }
            ToggleRow("Exact alarm access", current.exactAlarm) { onReadiness(current.copy(exactAlarm = it)) }
            ToggleRow("Do Not Disturb allows alarms", current.dndAllowsAlarms) { onReadiness(current.copy(dndAllowsAlarms = it)) }
        }
        SectionCard {
            Text("Test the alarm", style = MaterialTheme.typography.labelLarge)
            Text(
                "Play the alarm tone for five seconds to check the volume and the sound you chose.",
                style = MaterialTheme.typography.bodyMedium,
            )
            Button(onClick = onTestAlarm, modifier = Modifier.fillMaxWidth()) { Text("Play test alarm") }
        }
        SectionCard {
            Text("iQOO / Vivo background settings", style = MaterialTheme.typography.labelLarge)
            Text(
                "In Settings, allow WakeMate to auto-start, set battery usage to unrestricted, and allow alarms and reminders " +
                    "and full-screen alerts. WakeMate cannot change those settings for you.",
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        Button(onClick = onContinue, modifier = Modifier.fillMaxWidth()) { Text("Continue") }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange)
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
) {
    val authority = state.authority
    val remote = state.remote
    val pairStatus = remote?.pair?.status ?: if (authority?.pairId != null) "ACTIVE" else "NONE"
    val window = authority?.let {
        "${it.startMinute / 60}:${(it.startMinute % 60).toString().padStart(2, '0')}–" +
            "${it.endMinute / 60}:${(it.endMinute % 60).toString().padStart(2, '0')} (${it.timezone})"
    } ?: "—"

    Screen(title = "Good evening", subtitle = remote?.receiver?.displayName ?: "Not paired yet") {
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
                    enabled = !state.busy && authority?.hasAuthority == true,
                    onCheckedChange = onToggleArmed,
                )
            }
            Text("Allowed: $window", style = MaterialTheme.typography.bodyMedium)
            Text(
                "Pairing: ${pairStatus.lowercase()}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        Button(
            onClick = onTestAlarm,
            colors = ButtonDefaults.buttonColors(containerColor = Coral),
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Test alarm") }

        SectionCard {
            Text("Next steps", style = MaterialTheme.typography.labelLarge)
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
    state: UiState,
    onCreateCode: () -> Unit,
    onResolve: (String, Boolean) -> Unit,
    onRevoke: () -> Unit,
) {
    val pendingPairId = state.remote?.receiver?.pendingPairId
    Screen(title = "Pairing", subtitle = "A friend can ring your alarm only after you approve this code.") {
        SectionCard {
            if (state.pairCode != null) {
                Text("Share this code", style = MaterialTheme.typography.labelLarge)
                Text(
                    state.pairCode.code,
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "It works once, expires in 10 minutes, and is not stored on the server.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            } else {
                Button(onClick = onCreateCode, modifier = Modifier.fillMaxWidth()) { Text("Create pairing code") }
            }
        }

        if (pendingPairId != null) {
            SectionCard {
                Text("A friend entered your code", style = MaterialTheme.typography.labelLarge)
                Text("Approve only if you were expecting this.", style = MaterialTheme.typography.bodyMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = { onResolve(pendingPairId, true) }, modifier = Modifier.weight(1f)) { Text("Approve") }
                    OutlinedButton(onClick = { onResolve(pendingPairId, false) }, modifier = Modifier.weight(1f)) { Text("Reject") }
                }
            }
        }

        SectionCard {
            Text("Remove pairing", style = MaterialTheme.typography.labelLarge)
            Text(
                "Removes remote access immediately on this phone and stops any alarm.",
                style = MaterialTheme.typography.bodyMedium,
            )
            OutlinedButton(onClick = onRevoke, modifier = Modifier.fillMaxWidth()) { Text("Unpair") }
        }
    }
}

@Composable
fun SettingsScreen(
    state: UiState,
    onSave: (Set<Int>, Int, Int, String, Boolean, Boolean, Int) -> Unit,
    onSignOut: () -> Unit,
) {
    val authority = state.authority
    var days by remember(authority) { mutableStateOf(authority?.allowedDays ?: (0..6).toSet()) }
    var start by remember(authority) { mutableStateOf(authority?.startMinute ?: 330) }
    var end by remember(authority) { mutableStateOf(authority?.endMinute ?: 420) }
    var confirmation by remember(authority) { mutableStateOf(authority?.requireConfirmation ?: false) }
    var repeat by remember(authority) { mutableStateOf(authority?.localRepeatEnabled ?: false) }
    var maxRing by remember(authority) { mutableStateOf(authority?.maxRingSeconds ?: 90) }

    Screen(title = "Settings", subtitle = "Hard limits: 90 seconds per ring, five attempts per wake-up, ten a day.") {
        MessageBanner(state)
        SectionCard {
            Text("Allowed window", style = MaterialTheme.typography.labelLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = "${start / 60}:${(start % 60).toString().padStart(2, '0')}",
                    onValueChange = {},
                    label = { Text("Start") },
                    readOnly = true,
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = "${end / 60}:${(end % 60).toString().padStart(2, '0')}",
                    onValueChange = {},
                    label = { Text("End") },
                    readOnly = true,
                    modifier = Modifier.weight(1f),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { start = (start - 15 + 1440) % 1440 }) { Text("-15") }
                OutlinedButton(onClick = { start = (start + 15) % 1440 }) { Text("+15") }
                OutlinedButton(onClick = { end = (end - 15 + 1440) % 1440 }) { Text("end -15") }
                OutlinedButton(onClick = { end = (end + 15) % 1440 }) { Text("end +15") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("S", "M", "T", "W", "T", "F", "S").forEachIndexed { index, label ->
                    val selected = days.contains(index)
                    OutlinedButton(onClick = {
                        days = if (selected) days - index else days + index
                    }) { Text(label, fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal) }
                }
            }
            ToggleRow("Ask a maths question to confirm awake", confirmation) { confirmation = it }
            ToggleRow("Repeat locally within the session limits", repeat) { repeat = it }
            ToggleRow("Ring for the full 90 seconds", maxRing == 90) { maxRing = if (it) 90 else 45 }
            Button(
                onClick = {
                    onSave(days, start, end, authority?.timezone ?: "Asia/Kolkata", confirmation, repeat, maxRing)
                },
                enabled = authority?.hasAuthority == true,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Save window") }
        }
        SectionCard {
            Text("Account", style = MaterialTheme.typography.labelLarge)
            TextButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth()) { Text("Sign out") }
        }
    }
}

@Composable
fun DiagnosticsScreen(state: UiState, onSync: () -> Unit) {
    val device = state.remote?.receiver?.device
    val authority = state.authority
    Screen(title = "Diagnostics", subtitle = "Only what this app can actually observe.") {
        SectionCard {
            Fact("Signed in", if (state.signedIn) "yes" else "no")
            Fact("Approved", if (state.approved) "yes" else "no")
            Fact("Device id", authority?.deviceId ?: "not registered")
            Fact("Registration epoch", authority?.deviceRegistrationEpoch?.toString() ?: "—")
            Fact("Pair id", authority?.pairId ?: "not paired")
            Fact("Policy revision", authority?.policyRevision?.toString() ?: "—")
            Fact("Armed", if (authority?.armed == true) "yes" else "no")
            Fact("FCM token valid", if (device?.fcmTokenValid != false) "yes" else "no")
            Fact("Last contact", device?.lastContactAtMs?.let { java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it)) } ?: "—")
            Fact("Pending acknowledgments", state.notice ?: "see history")
        }
        Button(onClick = onSync, modifier = Modifier.fillMaxWidth()) { Text("Sync now") }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun HistoryScreen(state: UiState) {
    val session: app.wakemate.privatealarm.network.SessionState? = state.remote?.session
    Screen(title = "History", subtitle = "Retention is 30 days on the server.") {
        SectionCard {
            if (session == null) {
                Text("No wake-up recorded yet.", style = MaterialTheme.typography.bodyMedium)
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
