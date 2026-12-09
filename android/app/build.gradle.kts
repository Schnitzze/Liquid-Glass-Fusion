plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.liquidglass.fusion"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.liquidglass.fusion"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "2.0.0"
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            signingConfig = signingConfigs.getByName("debug") // demo app: debug-signed so it installs directly
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/lg-assets"))
}

// The engine is NOT duplicated in the repo: it is copied from ../../dist at build time.
val copyEngine = tasks.register<Copy>("copyEngine") {
    from("../../dist/liquid-glass.js")
    into(layout.buildDirectory.dir("generated/lg-assets/lg"))
}
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }.configureEach { dependsOn(copyEngine) }
tasks.matching { it.name.startsWith("lint") }.configureEach { dependsOn(copyEngine) }

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
