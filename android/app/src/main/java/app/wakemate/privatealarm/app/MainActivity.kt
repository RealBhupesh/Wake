package app.wakemate.privatealarm.app

import androidx.activity.compose.BackHandler
import androidx.activity.viewModels
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.wakemate.privatealarm.alarms.AlarmPlaybackService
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

    private val receiver: AppViewModel by viewModels()
    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { receiver.onResume() }

    override fun onResume() {
        super.onResume()
        receiver.onResume()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            WakeMateTheme {
                val state by receiver.state.collectAsState()
                val active by AlarmPlaybackService.active.collectAsState()
                var screen by rememberSaveable(state.signedIn) { mutableStateOf("home") }
                var setupDone by rememberSaveable(state.signedIn) { mutableStateOf(false) }
                val inSetup = !state.configured || (state.approved && (screen == "setup" ||
                    (!setupDone && state.authority?.hasAuthority != true)))
                val canGoBack = state.approved && screen != "home"
                LaunchedEffect(state.authority?.hasAuthority) {
                    if (state.authority?.hasAuthority == true) setupDone = true
                }
                BackHandler(enabled = canGoBack) { screen = "home" }
                LaunchedEffect(screen, state.pairCode?.code, state.approved) {
                    if (screen == "pairing" && state.approved) {
                        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                            receiver.syncFromServer()
                            while (receiver.state.value.pairCode != null) {
                                kotlinx.coroutines.delay(5_000)
                                receiver.syncFromServer()
                            }
                        }
                    }
                }
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Column(Modifier.safeDrawingPadding().imePadding()) {
                        if (active != null) {
                            Button(onClick = { AlarmPlaybackService.stop(this@MainActivity, active) }) { Text("Stop alarm") }
                        }
                        if (state.authority?.armed == true && (screen != "home" || !state.approved || inSetup)) {
                            TextButton(onClick = { receiver.setArmed(false) }) { Text("Disable remote wake-ups now") }
                        }
                        if (canGoBack) TextButton(onClick = { screen = "home" }) { Text("Back to Home") }
                        if (state.replaceDevice) {
                            Text("A different phone is registered. Replacing it disables that phone.")
                            Button(onClick = { receiver.connect(replace = true) }, enabled = !state.busy) { Text("Replace registered phone") }
                        }
                        when {
                            state.loading -> Text("Opening WakeMate…")
                            inSetup -> SetupScreen(state, ::openSetting, receiver::testAlarm) {
                                setupDone = true
                                screen = "home"
                                receiver.onResume()
                            }
                            !state.signedIn -> WelcomeScreen(state.busy, state.error, receiver::signIn)
                            !state.approved -> {
                                Text(state.error ?: "Checking your receiver account…", Modifier.padding(20.dp))
                                if (!state.busy) Button(onClick = { receiver.connect() }) { Text("Retry") }
                                TextButton(onClick = receiver::signOut) { Text("Sign out") }
                            }
                            screen == "pairing" -> PairingScreen(
                                state, receiver::createPairCode, receiver::resolvePair, receiver::revokePair,
                                receiver::syncFromServer, receiver::expireCode,
                            )
                            screen == "settings" -> SettingsScreen(
                                state, receiver::updateWindow, receiver::saveFallback, receiver::signOut,
                            )
                            screen == "diagnostics" -> DiagnosticsScreen(state) { receiver.connect() }
                            screen == "history" -> HistoryScreen(state)
                            else -> HomeScreen(
                                state, receiver::setArmed, receiver::testAlarm, { screen = "pairing" },
                                { screen = "settings" }, { screen = "diagnostics" }, { screen = "history" },
                                { receiver.connect() }, { screen = "setup" },
                            )
                        }
                    }
                }
            }
        }
    }

    private fun openSetting(key: String) {
        val uri = Uri.fromParts("package", packageName, null)
        val detail = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)
        val target = when (key) {
            "notifications" -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    return
                }
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            }
            "full" -> if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, uri) else detail
            "exact" -> if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri) else detail
            "sound" -> Intent(Settings.ACTION_SOUND_SETTINGS)
            else -> detail
        }
        runCatching { startActivity(target) }.onFailure { runCatching { startActivity(detail) } }
    }
}
