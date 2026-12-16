package app.wakemate.privatealarm.work

import android.content.Context
import androidx.work.CoroutineWorker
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
            repository.flushAcks()
            Result.success()
        } catch (error: Exception) {
            Result.retry()
        }
    }

    companion object {
        const val UNIQUE_NAME = "wakemate-ack-drain"
    }
}
