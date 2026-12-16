package app.wakemate.privatealarm.app

import android.content.Context
import app.wakemate.privatealarm.data.ReceiverRepository
import app.wakemate.privatealarm.data.local.WakeMateDatabase
import app.wakemate.privatealarm.data.prefs.ReceiverPrefs
import app.wakemate.privatealarm.network.WakeApi
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Manual dependency container. Small enough that a DI framework would add more
 * risk than it removes.
 */
class AppContainer(context: Context) {

    val prefs: ReceiverPrefs = ReceiverPrefs(context.applicationContext)

    val database: WakeMateDatabase = WakeMateDatabase.get(context.applicationContext)

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    val api: WakeApi = WakeApi(httpClient, BuildConfigFields.apiBaseUrl)

    val repository: ReceiverRepository = ReceiverRepository(prefs, database, api)
}
