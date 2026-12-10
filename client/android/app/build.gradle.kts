plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

// 签名与版本号只来自环境变量, CI 中由 GitHub Secrets 注入; 本地没有时退回 debug 签名
val keystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")
val keystorePassword: String? = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias: String = System.getenv("ANDROID_KEY_ALIAS") ?: "aioa"
val ciBuildNumber: Int = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1

android {
    namespace = "com.hengxin.aioa"
    compileSdk = 37
    // 插件界面 JSON 解析 (PvJson) 单放一个目录: :ui 的桌面截图测试 (组件库截图, #219) 也编它, 两边解析同一份代码
    sourceSets["main"].java.srcDir("src/pvjson/kotlin")
    // 纯协议代码 (项目模型, 提醒判定, #259) 单放一个目录: :ui 的桌面单测也编它
    sourceSets["main"].java.srcDir("src/proto/kotlin")
    // 只依赖 kit 与 proto 的页面画法 (接入 Agent, #572) 单放一个目录: :ui 的截图测试也编它, 截的是真页面而不是复刻
    sourceSets["main"].java.srcDir("src/pages/kotlin")

    defaultConfig {
        applicationId = "com.hengxin.aioa"
        minSdk = 26
        targetSdk = 35
        versionCode = ciBuildNumber
        versionName = "0.1.$ciBuildNumber"
        // 代理内核只打包 arm64, 红米等现代机型足够
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    signingConfigs {
        create("release") {
            if (keystorePath != null) {
                storeFile = file(keystorePath)
                storeType = "pkcs12"
                storePassword = keystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName(if (keystorePath != null) "release" else "debug")
        }
    }

    // 内核以 libmihomo.so 形式放在 jniLibs, 需要解压到磁盘才能作为可执行文件运行
    packaging {
        jniLibs { useLegacyPackaging = true }
    }

    lint {
        checkReleaseBuilds = false
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    implementation(project(":ui"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.okhttp)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.material3)
    implementation(libs.kotlinx.coroutines.android)
    // 纯逻辑单测 (导航返回路径等), 跑在 JVM 上: gradle :app:testDebugUnitTest
    testImplementation(kotlin("test-junit"))
    // JVM 单测里 android.jar 的 org.json 是空壳, 换真的实现
    testImplementation(libs.org.json)
}
