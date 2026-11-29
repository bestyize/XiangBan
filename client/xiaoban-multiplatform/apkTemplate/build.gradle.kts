import com.android.build.api.artifact.SingleArtifact

plugins { alias(libs.plugins.androidApplication) }

android {
    namespace = "xyz.xiangban.offline"
    compileSdk = libs.versions.android.compileSdk.get().toInt()
    defaultConfig {
        applicationId = "xyz.xiangban.offline.template"
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.targetSdk.get().toInt()
        versionCode = 1
        versionName = "XB_EXPORT_VERSION"
    }
    sourceSets.getByName("main") {
        kotlin.srcDir("src/shared/kotlin")
        assets.srcDir("src/main/res/raw") // Identifies the icon after AAPT shortens resource paths.
        assets.srcDir("../androidApp/src/main/assets/runtime-v2")
    }
}

dependencies {
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.core.ktx)
    implementation("androidx.lifecycle:lifecycle-runtime:${libs.versions.androidx.lifecycle.get()}")
}

// The host embeds the unsigned release shell, including in debug builds.
val offlineTemplate by configurations.creating {
    isCanBeConsumed = true
    isCanBeResolved = false
}
androidComponents.onVariants(androidComponents.selector().withBuildType("release")) { variant ->
    artifacts.add(offlineTemplate.name, variant.artifacts.get(SingleArtifact.APK))
}
