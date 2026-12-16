package app.wakemate.privatealarm.app

import app.wakemate.privatealarm.BuildConfig

/**
 * Build-time configuration. The API base URL is injected from Gradle
 * (see app/build.gradle.kts and local.properties). No secrets live here: the
 * service account belongs to the server only.
 */
object BuildConfigFields {
    const val apiBaseUrl: String = BuildConfig.API_BASE_URL
    const val appVersion: String = BuildConfig.VERSION_NAME
}
