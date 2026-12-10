plugins {
    id("com.android.application")
}

android {
    namespace = "org.maher.oems.demo"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.maher.oems.demo"
        minSdk = 23
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
