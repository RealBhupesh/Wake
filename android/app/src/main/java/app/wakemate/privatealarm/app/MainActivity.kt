package app.wakemate.privatealarm.app

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import app.wakemate.privatealarm.alarms.LocalFallbackScheduler
import app.wakemate.privatealarm.network.ReadinessPayload
import app.wakemate.privatealarm.ui.AppViewModel
import app.wakemate.privatealarm.ui.UiState
import app.wakemate.privatealarm.ui.screens.DiagnosticsScreen
import app.wakemate.privatealarm.ui.screens.HistoryScreen
import app.wakemate.privatealarm.ui.screens.HomeScreen
import app.wakemate.privatealarm.ui.screens.PairingScreen
import app.wakemate.privatealarm.ui.screens.SetupScreen
import app.wakemate.privatealarm.ui.screens.SettingsScreen
import app.wakemate.privatealarm.ui.screens.WelcomeScreen
import app.wakemate.privatealarm.ui.theme.WakeMateTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        viewModelRef?.setReadiness(
            ReadinessPayload(
                notifications = granted,
                foregroundService = true,
                fullScreen = app.wakemate.privatealarm.alarms.AlarmNotifications.canUseFullScreen(this),
                exactAlarm = LocalFallbackScheduler.canScheduleExact(this),
            ),
        )
    }

    private var viewModelRef: AppViewModel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestNotificationPermissionIfNeeded()

        setContent {
            WakeMateTheme {
                val viewModel: AppViewModel = viewModel()
                viewModelRef = viewModel
                val state by viewModel.state.collectAsState()
                val scope = androidx.compose.runtime.rememberCoroutineScope()
                var screen by rememberSaveable { mutableStateOf("home") }
                var setupDone by rememberSaveable { mutableStateOf(false) }

                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    when {
                        !state.signedIn -> WelcomeScreen(
                            busy = state.busy,
                            error = state.error,
                            onSignIn = viewModel::signIn,
                        )

                        !state.approved -> NotApproved(onSignOut = viewModel::signOut)

                        !setupDone -> SetupScreen(
                            readiness = state.readiness ?: defaultReadiness(),
                            onReadiness = viewModel::setReadiness,
                            onTestAlarm = viewModel::testAlarm,
                            onContinue = {
                                setupDone = true
                                viewModel.syncFromServer()
                            },
                        )

                        else -> when (screen) {
                            "pairing" -> PairingScreen(
                                state = state,
                                onCreateCode = viewModel::createPairCode,
                                onResolve = viewModel::resolvePair,
                                onRevoke = viewModel::revokePair,
                            )

                            "settings" -> SettingsScreen(
                                state = state,
                                onSave = { days, start, end, timezone, confirmation, repeat, maxRing ->
                                    scope.launch {
                                        runCatching {
                                            application.wakeMate.container.repository.updateWindow(
                                                allowedDays = days,
                                                startMinute = start,
                                                endMinute = end,
                                                timezone = timezone,
                                                requireConfirmation = confirmation,
                                                localRepeatEnabled = repeat,
                                                maxRingSeconds = maxRing,
                                            )
                                        }
                                        viewModel.syncFromServer()
                                    }
                                },
                                onSignOut = viewModel::signOut,
                            )

                            "diagnostics" -> DiagnosticsScreen(state = state, onSync = viewModel::syncFromServer)
                            "history" -> HistoryScreen(state = state)

                            else -> HomeScreen(
                                state = state,
                                onToggleArmed = viewModel::setArmed,
                                onTestAlarm = viewModel::testAlarm,
                                onOpenPairing = { screen = "pairing" },
                                onOpenSettings = { screen = "settings" },
                                onOpenDiagnostics = { screen = "diagnostics" },
                                onOpenHistory = { screen = "history" },
                                onSync = viewModel::syncFromServer,
                            )
                        }
                    }
                }
            }
        }
    }

    private fun defaultReadiness(): ReadinessPayload {
        val notifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED
        } else {
            getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true
        }
        return ReadinessPayload(
            notifications = notifications,
            foregroundService = true,
            fullScreen = app.wakemate.privatealarm.alarms.AlarmNotifications.canUseFullScreen(this),
            exactAlarm = LocalFallbackScheduler.canScheduleExact(this),
        )
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun openAppSettings() {
        startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)),
        )
    }
}

@Composable
private fun NotApproved(onSignOut: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("This account is not approved for WakeMate.", style = MaterialTheme.typography.headlineSmall)
        Text(
            "Ask the owner to provision it, then sign in again.",
            style = MaterialTheme.typography.bodyLarge,
        )
        TextButton(onClick = onSignOut) { Text("Sign out") }
    }
}
