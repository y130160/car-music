plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.carmusic.player"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.carmusic.player"
        minSdk = 24
        targetSdk = 35
        // מספר הגרסה מגיע מ-GitHub (מספר הבנייה) – כך האפליקציה יודעת לזהות עדכון
        val buildNo = (project.findProperty("buildNumber") as String?)?.toIntOrNull() ?: 1
        versionCode = buildNo
        versionName = "1.$buildNo"
    }

    // מפתח חתימה קבוע – חובה כדי שעדכונים יותקנו מעל הגרסה הקיימת.
    // המפתח עצמו לא נמצא במאגר: GitHub יוצר את release.jks מתוך הסוד KEYSTORE_B64.
    val keyFile = file("release.jks")
    signingConfigs {
        if (keyFile.exists()) create("car") {
            storeFile = keyFile
            storePassword = "carmusic123"
            keyAlias = "carmusic"
            keyPassword = "carmusic123"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keyFile.exists()) signingConfigs.getByName("car") else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
}

dependencies {
    val media3 = "1.5.1"
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-session:$media3")
    implementation("androidx.media3:media3-datasource:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
}
