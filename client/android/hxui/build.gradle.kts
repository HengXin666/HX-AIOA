import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// HX-UI-KT 通用组件库 (#1107): 令牌, 动效, 与业务无关的基础件; AIOA 的业务件在 :ui, 依赖本模块
val desktopOnly = providers.gradleProperty("desktopOnly").orNull == "true"

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.android.library) apply false
}

if (!desktopOnly) apply(plugin = "com.android.library")

kotlin {
    jvmToolchain(17)
    jvm("desktop")
    if (!desktopOnly) {
        androidTarget { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
    }
    sourceSets {
        commonMain.dependencies {
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation(compose.ui)
            implementation(compose.components.resources)
            api(libs.haze)
            api(libs.haze.blur)
            // 琉璃壁纸取色 (#256): Material Color Utilities 的 Kotlin 多平台版, 同 qqnt-liuli-theme 的 mcu.js
            implementation(libs.materialkolor.mcu)
        }
    }
}

// 自带字体 (Inter 子集) 走 Compose 资源, 两端同一份文件
compose.resources {
    packageOfResClass = "com.hengxin.hxui.res"
    publicResClass = false
}

if (!desktopOnly) {
    extensions.configure<com.android.build.api.dsl.LibraryExtension>("android") {
        namespace = "com.hengxin.hxui"
        compileSdk = 37
        defaultConfig { minSdk = 26 }
        compileOptions {
            sourceCompatibility = JavaVersion.VERSION_17
            targetCompatibility = JavaVersion.VERSION_17
        }
    }
}
