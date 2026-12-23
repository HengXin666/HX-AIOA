pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // HX-UI-KT (#1107): 独立仓 HengXin666/HX-UI-KT 的 Pages, 不用令牌
        maven("https://hengxin666.github.io/HX-UI-KT/maven") { content { includeGroup("io.github.hengxin666") } }
    }
}

plugins {
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

rootProject.name = "HX-AIOA"

// -PdesktopOnly=true 时只构建组件库的桌面目标和画廊, 电脑上不需要安卓 SDK
val desktopOnly = providers.gradleProperty("desktopOnly").orNull == "true"
include(":ui", ":gallery")

// 联调 HX-UI-KT: -PhxUiKt=<本地 HX-UI-KT 检出> (或 local.properties 写 hxUiKt=...), 用本地源码替换钉的版本 (composite build, 不用子模块)
val hxUiKt = providers.gradleProperty("hxUiKt").orNull
    ?: file("local.properties").takeIf { it.exists() }?.readLines()?.firstOrNull { it.startsWith("hxUiKt=") }?.substringAfter("=")?.trim()
if (!hxUiKt.isNullOrEmpty()) includeBuild(hxUiKt)
if (!desktopOnly) include(":app")
