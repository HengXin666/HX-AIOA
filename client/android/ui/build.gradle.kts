import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// 共享组件库: 安卓 App 和桌面画廊用同一份代码, 电脑上看到的就是手机上的样子
val desktopOnly = providers.gradleProperty("desktopOnly").orNull == "true"

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.roborazzi)
}

if (!desktopOnly) apply(plugin = "com.android.library")

// App 主源码里画群聊要用的几份 (相对 app/src/main/java/com/hengxin/aioa), 截图测试原样编进去; 不含摸安卓的 (Context, 数据库, 下载)
val APP_MAIN_SHOTS = listOf(
    "Constants.kt",
    "link/NavTarget.kt", "link/NoticeCard.kt",
    "proto/Ctx.kt", "proto/CtxJson.kt", "proto/Frames.kt", "proto/PlainText.kt", "proto/V1Decode.kt", "proto/V1Models.kt",
    "ui/MaterialSkin.kt", "ui/ctx/CtxRoomBar.kt",
    "ui/chat/GroupRoom.kt", "ui/chat/GroupRoomRows.kt", "ui/chat/Markdown.kt", "ui/chat/Names.kt",
)
val appMainShots = tasks.register<Sync>("appMainShots") {
    from("../app/src/main/java/com/hengxin/aioa") { include(APP_MAIN_SHOTS) }
    into(layout.buildDirectory.dir("generated/appMainShots/kotlin/com/hengxin/aioa"))
}

kotlin {
    jvmToolchain(17)
    jvm("desktop")
    if (!desktopOnly) {
        androidTarget { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }
    }
    sourceSets {
        commonMain.dependencies {
            // 通用件, 令牌与动效在 HX-UI-KT (#1107, 独立仓, 钉 libs.versions.toml 的 hxUiKt)
            api(libs.hx.ui.kt)
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation(compose.ui)
            implementation(compose.components.resources)
            api(libs.haze)
            api(libs.haze.blur)
            // 琉璃壁纸取色 (#256): Material Color Utilities 的 Kotlin 多平台版, 同 qqnt-liuli-theme 的 mcu.js
            implementation(libs.materialkolor.mcu)
        }
        // 截图测试只跑桌面目标, 不需要安卓 SDK: ./gradlew :ui:recordRoborazziDesktop -PdesktopOnly=true
        val desktopTest by getting {
            // 组件库截图 (#219) 读插件界面 JSON, 用 App 同一份解析 (PvJson 只依赖 org.json 与本库的模型)
            kotlin.srcDir("../app/src/pvjson/kotlin")
            kotlin.srcDir("../app/src/proto/kotlin")
            // App 页面的画法 (#572): 截图测试渲染真页面
            kotlin.srcDir("../app/src/pages/kotlin")
            // 群聊对 v5 的截图 (#2584) 走 App 主源码里的消息管线与正文 (APP_MAIN_SHOTS 原样抄进来, 摸安卓的数据源在 desktopTest 的 appmain 换成假的)
            kotlin.srcDir(appMainShots)
            dependencies {
                implementation(compose.material3)
                implementation(libs.org.json)
                implementation(compose.desktop.currentOs)
                implementation(compose.desktop.uiTestJUnit4)
                implementation(libs.roborazzi.compose.desktop)
                implementation(kotlin("test"))
            }
        }
    }
}

// 业务件自带的图 (内置二次元头像, 云 Agent 头像) 走 Compose 资源
compose.resources {
    packageOfResClass = "com.hengxin.aioa.kit.res"
    publicResClass = false
}

if (!desktopOnly) {
    extensions.configure<com.android.build.api.dsl.LibraryExtension>("android") {
        namespace = "com.hengxin.aioa.kit"
        compileSdk = 37
        defaultConfig { minSdk = 26 }
        compileOptions {
            sourceCompatibility = JavaVersion.VERSION_17
            targetCompatibility = JavaVersion.VERSION_17
        }
    }
}

// 截图渲染是 CI 截图 job 的大头, 按 CPU 分进程并行 (#669)
tasks.withType<Test>().matching { it.name == "desktopTest" }.configureEach {
    maxParallelForks = Runtime.getRuntime().availableProcessors().coerceIn(1, 4)
    // 旧版 runDesktopComposeUiTest 外面还包了一层默认 60 秒的 runTest, 测试里给的 testTimeout 管不到它; 琉璃大图在 CI 上单张就超过 60 秒
    systemProperty("kotlinx.coroutines.test.default_timeout", "10m")
}
