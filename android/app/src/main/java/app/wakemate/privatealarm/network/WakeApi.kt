package app.wakemate.privatealarm.network

import app.wakemate.privatealarm.app.BuildConfigFields
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException

class ApiException(val reason: String, message: String, val status: Int) : IOException(message)

/**
 * Thin typed client for the Vercel API. The Firebase ID token is attached on
 * every call; the server derives the actor from it and ignores anything the
 * client claims about identity.
 */
class WakeApi(private val client: OkHttpClient, baseUrl: String) {

    private val base = baseUrl.trimEnd('/')
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private suspend fun idToken(): String {
        val user = FirebaseAuth.getInstance().currentUser
            ?: throw ApiException("UNAUTHENTICATED", "Not signed in.", 401)
        return user.getIdToken(false).await().token
            ?: throw ApiException("UNAUTHENTICATED", "No token.", 401)
    }

    private suspend inline fun <reified T> post(action: String, body: String): T = withContext(Dispatchers.IO) {
        val token = idToken()
        val request = Request.Builder()
            .url("$base/api/$action")
            .post(body.toRequestBody(jsonMedia))
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .build()

        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val error = runCatching {
                    apiJson.decodeFromString<ApiEnvelope<T>>(text).error
                }.getOrNull()
                throw ApiException(error?.reason ?: "INTERNAL", error?.message ?: "Request failed.", response.code)
            }
            val envelope = apiJson.decodeFromString<ApiEnvelope<T>>(text)
            envelope.result ?: throw ApiException("INTERNAL", "Empty response.", response.code)
        }
    }

    suspend fun registerDevice(request: RegisterDeviceRequest): RegisterDeviceResult =
        post("registerDevice", apiJson.encodeToString(RegisterDeviceRequest.serializer(), request))

    suspend fun reportReadiness(request: ReportReadinessRequest): ReadinessResult =
        post("reportReadiness", apiJson.encodeToString(ReportReadinessRequest.serializer(), request))

    suspend fun setPolicy(request: SetPolicyRequest): PolicyState =
        post("setPolicy", apiJson.encodeToString(SetPolicyRequest.serializer(), request))

    suspend fun createPairCode(): PairCodeResult = post("createPairCode", "{}")

    suspend fun resolvePair(pairId: String, approve: Boolean): PairSummary =
        post(
            "resolvePair",
            apiJson.encodeToString(
                ResolvePairRequest.serializer(),
                ResolvePairRequest(pairId, if (approve) "approve" else "reject"),
            ),
        )

    suspend fun revokePair(pairId: String): PairSummary =
        post("revokePair", "{\"pairId\":\"$pairId\"}")

    suspend fun getMyState(): MyState = post("getMyState", "{}")

    suspend fun ack(request: AckRequest): AckResult =
        post("ackEvent", apiJson.encodeToString(AckRequest.serializer(), request))

    suspend fun unregisterDevice(deviceId: String): UnregisterResult =
        post("unregisterDevice", "{\"deviceId\":\"$deviceId\"}")

    fun appVersion(): String = BuildConfigFields.appVersion
}
