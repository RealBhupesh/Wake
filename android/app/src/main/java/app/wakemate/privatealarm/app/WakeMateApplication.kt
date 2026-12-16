package app.wakemate.privatealarm.app

import android.app.Application
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import app.wakemate.privatealarm.alarms.AlarmNotifications
import app.wakemate.privatealarm.work.AckWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

class WakeMateApplication : Application() {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        AlarmNotifications.ensureChannels(this)

        // A crash or force-stop during an alarm leaves an active row behind. Clear
        // it, record the honest outcome, then drain anything still queued.
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            runCatching { container.repository.recoverInterruptedAttempts() }
            runCatching { container.repository.flushAcks() }
        }

        // Drains queued acknowledgments. Bounded, not a precise scheduler.
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            AckWorker.UNIQUE_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<AckWorker>(15, TimeUnit.MINUTES).build(),
        )
    }
}

val Application.wakeMate: WakeMateApplication
    get() = this as WakeMateApplication
