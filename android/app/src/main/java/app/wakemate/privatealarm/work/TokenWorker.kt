package app.wakemate.privatealarm.work

import android.content.Context
import androidx.work.*
import app.wakemate.privatealarm.alarms.AlarmReadiness
import app.wakemate.privatealarm.app.WakeMateApplication
import app.wakemate.privatealarm.auth.AuthRepository
import app.wakemate.privatealarm.network.ApiException
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.tasks.await

class TokenWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as WakeMateApplication).container
        return try {
            val user = AuthRepository().currentUser ?: return Result.success()
            val owner = container.prefs.snapshot()
            if (owner.ownerUid != user.uid || owner.deviceId == null) return Result.success()
            val token = FirebaseMessaging.getInstance().token.await()
            if (container.prefs.snapshot().deviceId != owner.deviceId) return Result.success()
            container.repository.registerDevice(token)
            container.repository.refreshFromServer()
            container.repository.reportReadiness(AlarmReadiness.read(applicationContext))
            Result.success()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ApiException && e.status in listOf(400, 403, 409, 412)) {
                container.repository.disableLocally()
                Result.failure()
            } else if (runAttemptCount < 5) Result.retry() else Result.failure()
        }
    }

    companion object {
        fun enqueue(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(
                "wakemate-fcm-refresh", ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<TokenWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .build(),
            )
        }
    }
}
