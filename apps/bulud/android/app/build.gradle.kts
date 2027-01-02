plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** Of this app, which has nothing to do with the version of Bulud on the Pi. CHANGES.md says what is new. */
val appVersion = "0.1.0"

android {
    namespace = "dev.piremote.bulud"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "dev.piremote.bulud"
        minSdk = 29 // Android 10
        targetSdk = 36
        versionName = appVersion
        // 1.2.3 becomes 1002003, so that a newer version always has a higher number
        versionCode = appVersion.split('.').fold(0) { sum, part -> sum * 1000 + part.toInt() }
    }

    androidResources {
        localeFilters += listOf("en", "de", "az")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Only for trying it out. GitHub puts the real signature in its place, see scripts/sign.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.androidx.lifecycle.runtime)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.datasource.okhttp)
    implementation(libs.media3.ui)
    implementation(libs.coroutines.android)
    implementation(libs.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.coil.network)
    implementation(libs.work.runtime)
    testImplementation(libs.junit)
}
