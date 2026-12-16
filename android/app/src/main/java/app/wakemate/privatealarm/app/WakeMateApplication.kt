package app.wakemate.privatealarm.app

import android.app.Application
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import app.wakemate.privatealarm.alarms.AlarmNotifications
import app.wakemate.privatealarm.work.AckWorker
import java.util.concurrent.TimeUnit

class WakeMateApplication : Application() {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        AlarmNotifications.ensureChannels(this)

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
