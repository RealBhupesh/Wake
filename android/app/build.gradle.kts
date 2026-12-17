import java.util.Properties
import java.net.URI

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

// The Google services plugin needs google-services.json. It is gitignored, so the
// plugin is applied only when the file exists; without it the app still compiles
// and simply cannot receive FCM (documented in docs/install-android.md).
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// Release signing is read from a local, gitignored keystore.properties file.
val keystoreProperties = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

// Allow only an origin, never userinfo, a path, query or a string injected into BuildConfig.
val apiOrigin = providers.gradleProperty("wakemate.apiBaseUrl").orNull?.trim()?.trimEnd('/')
    ?: "http://10.0.2.2:3000"
val origin = URI(apiOrigin)
require(origin.host != null && origin.userInfo == null && origin.path.isEmpty() &&
    origin.query == null && origin.fragment == null && origin.port in -1..65535 &&
    (origin.scheme == "https" || apiOrigin == "http://10.0.2.2:3000")) {
    "wakemate.apiBaseUrl must be an HTTPS origin, e.g. https://your-app.vercel.app"
}

android {
    namespace = "app.wakemate.privatealarm"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.wakemate.privatealarm"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }

        buildConfigField("String", "API_BASE_URL", "\"$apiOrigin\"")
    }

    signingConfigs {
        if (keystoreProperties.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystoreProperties.getProperty("storeFile") != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        debug {
            // No applicationIdSuffix on purpose: google-services.json is matched by
            // package name, and a ".debug" variant would fail the Google services
            // plugin unless that package was registered in Firebase too.
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    // The legacy transitive Fragment 1.1.0 cannot dispatch Activity Result permissions.
    implementation(libs.androidx.fragment)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(libs.kotlinx.serialization.json)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.messaging)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.okhttp)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
}

// Configuration-free debug builds are for local alarm checks only.
// Never ship an unconfigured or unsigned receiver as a release.
tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        check(origin.scheme == "https") { "Release needs -Pwakemate.apiBaseUrl=https://..." }
        check(project.file("google-services.json").isFile) { "Release needs app/google-services.json" }
        check(listOf("storeFile", "storePassword", "keyAlias", "keyPassword").all {
            !keystoreProperties.getProperty(it).isNullOrBlank() && keystoreProperties.getProperty(it) != "CHANGE_ME"
        }) { "Release needs a configured, private keystore.properties" }
    }
}
