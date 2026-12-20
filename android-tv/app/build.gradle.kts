import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Firma release: las credenciales NUNCA van en el código. Se leen de android-tv/keystore.properties (ignorado)
// o de variables de entorno NOVAPLAY_KEYSTORE / NOVAPLAY_KEYSTORE_PASSWORD / NOVAPLAY_KEY_ALIAS / NOVAPLAY_KEY_PASSWORD.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) FileInputStream(f).use { load(it) }
}
fun secret(key: String, env: String): String? = keystoreProps.getProperty(key) ?: System.getenv(env)

android {
    namespace = "com.novaplay.tv"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.novaplay.tv"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        val store = secret("storeFile", "NOVAPLAY_KEYSTORE")
        if (store != null) {
            create("release") {
                storeFile = file(store)
                storePassword = secret("storePassword", "NOVAPLAY_KEYSTORE_PASSWORD")
                keyAlias = secret("keyAlias", "NOVAPLAY_KEY_ALIAS")
                keyPassword = secret("keyPassword", "NOVAPLAY_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = false }
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    // Sin dependencias de runtime: solo plataforma Android + stdlib de Kotlin.
    testImplementation("junit:junit:4.13.2")
}
