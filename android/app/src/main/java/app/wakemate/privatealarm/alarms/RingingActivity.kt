package app.wakemate.privatealarm.alarms

import android.content.Intent
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.collectAsState
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.wakemate.privatealarm.app.wakeMate
import app.wakemate.privatealarm.ui.theme.Coral
import app.wakemate.privatealarm.ui.theme.Ink
import app.wakemate.privatealarm.ui.theme.WakeMateTheme
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

/**
 * Lock-screen alarm UI. Stop always works immediately, offline, with no puzzle.
 * The optional arithmetic challenge only gates the "I'm awake" confirmation.
 */
class RingingActivity : ComponentActivity() {

    private var sessionId: String = ""
    private var attemptId: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty()
        attemptId = intent.getStringExtra(EXTRA_ATTEMPT_ID).orEmpty()
        val sender = intent.getStringExtra(EXTRA_SENDER)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
            )
        }

        setContent {
            WakeMateTheme {
                val active by AlarmPlaybackService.active.collectAsState()
                androidx.compose.runtime.LaunchedEffect(active) {
                    if (active != attemptId) finishAndRemoveTask()
                }
                // Loaded asynchronously, so "I'm awake" must stay disabled until the
                // owner's confirmation preference is actually known: defaulting to
                // "no puzzle needed" would let a tap bypass an enabled challenge.
                val authorityLoaded = remember { mutableStateOf(false) }
                val authority = remember { mutableStateOf<app.wakemate.privatealarm.data.prefs.ReceiverPrefs.Authority?>(null) }

                androidx.compose.runtime.LaunchedEffect(Unit) {
                    authority.value = application.wakeMate.container.prefs.snapshot()
                    authorityLoaded.value = true
                }

                val remote = sender == null
                RingingScreen(
                    senderName = sender,
                    remote = remote,
                    requireChallenge = remote && authority.value?.requireConfirmation == true,
                    confirmationKnown = authorityLoaded.value,
                    onStop = { AlarmPlaybackService.stop(this@RingingActivity, attemptId) },
                    onAwake = { AlarmPlaybackService.stop(this@RingingActivity, attemptId, awake = true) },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        recreate()
    }

    companion object {
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_ATTEMPT_ID = "attempt_id"
        const val EXTRA_SENDER = "sender"
    }
}

@Composable
private fun RingingScreen(
    senderName: String?,
    remote: Boolean,
    requireChallenge: Boolean,
    confirmationKnown: Boolean,
    onStop: () -> Unit,
    onAwake: () -> Unit,
) {
    val clock = remember { SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date()) }
    var answer by remember { mutableStateOf("") }
    var solved by remember { mutableStateOf(false) }
    val confirmed = confirmationKnown && (!requireChallenge || solved)
    val left = remember { Random.nextInt(11, 29) }
    val right = remember { Random.nextInt(3, 12) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Ink)
            .safeDrawingPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(clock, color = Color.White, fontSize = 64.sp, fontWeight = FontWeight.Light)
        Spacer(Modifier.height(8.dp))
        Text("Wake up!", color = Coral, fontSize = 32.sp, fontWeight = FontWeight.Bold)
        if (!senderName.isNullOrBlank()) {
            Text(senderName, color = Color(0xFFCFC6D6), fontSize = 16.sp)
        }
        Spacer(Modifier.height(32.dp))

        Button(
            onClick = onStop,
            modifier = Modifier
                .fillMaxWidth()
                .height(64.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Coral, contentColor = Ink),
        ) {
            Text("Stop", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }

        Spacer(Modifier.height(20.dp))

        if (!remote) return@Column
        if (requireChallenge) {
            Text(
                "To confirm you are awake, answer $left + $right",
                color = Color.White,
                textAlign = TextAlign.Center,
            )
            OutlinedTextField(
                value = answer,
                onValueChange = { value ->
                    answer = value.filter(Char::isDigit).take(3)
                    solved = answer.toIntOrNull() == left + right
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
                label = { Text("Answer", color = Color.White) },
                colors = androidx.compose.material3.OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White, unfocusedTextColor = Color.White,
                    focusedBorderColor = Coral, unfocusedBorderColor = Color.LightGray,
                ),
            )
            Spacer(Modifier.height(12.dp))
        }

        Button(
            onClick = onAwake,
            enabled = confirmed,
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp),
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
        ) {
            Text("I'm awake", fontSize = 18.sp)
        }
        Spacer(Modifier.height(12.dp))
        Text(
            "Stopping the alarm does not confirm you are awake.",
            color = Color(0xFFA79FB0),
            fontSize = 13.sp,
            textAlign = TextAlign.Center,
        )
    }
}
