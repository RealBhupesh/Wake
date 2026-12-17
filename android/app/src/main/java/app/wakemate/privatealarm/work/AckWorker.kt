package app.wakemate.privatealarm.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.Constraints
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.ExistingWorkPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.wakemate.privatealarm.app.WakeMateApplication

/**
 * Drains the durable acknowledgment queue when the network allows. This is not an
 * alarm scheduler and never starts playback.
 */
class AckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val application = applicationContext as WakeMateApplication
        val repository = application.container.repository
        return try {
            val drained = repository.flushAcks()
            val owner = application.container.prefs.snapshot()
            if (owner.remoteBlockedLocally && owner.deviceId != null) repository.reconcileDisable()
            if (drained) Result.success() else retryLater()
        } catch (error: Exception) {
            retryLater()
        }
    }

    private fun retryLater() = if (runAttemptCount < 5) Result.retry() else Result.failure()

    companion object {
        fun enqueue(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(
                "$UNIQUE_NAME-now", ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<AckWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .build(),
            )
        }

        const val UNIQUE_NAME = "wakemate-ack-drain"
    }
}
