// 桌面组件画廊: ./gradlew :gallery:hotRunDesktop -PdesktopOnly=true (热重载) 或 :gallery:run
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.compose.hot.reload)
}

kotlin { jvmToolchain(17) }

dependencies {
    implementation(project(":ui"))
    implementation(compose.desktop.currentOs)
    implementation(compose.material3)
    implementation(libs.kotlinx.coroutines.swing)
    implementation(libs.org.json)
}

compose.desktop {
    application {
        mainClass = "com.hengxin.aioa.gallery.MainKt"
    }
}

// 无界面截图: ./gradlew :gallery:screenshots -PdesktopOnly=true, 输出在 gallery/build/screenshots
tasks.register<JavaExec>("screenshots") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.ShotKt")
    args(layout.buildDirectory.dir("screenshots").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "768m"
}

// 新总览各状态截图: ./gradlew :gallery:homeShots -PdesktopOnly=true, 输出在 gallery/build/home-shots
tasks.register<JavaExec>("homeShots") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.HomeShotKt")
    args(layout.buildDirectory.dir("home-shots").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "1g"
}

// 现用组件盘点长图: ./gradlew :gallery:inventoryShots -PdesktopOnly=true, 输出在 gallery/build/inventory
tasks.register<JavaExec>("inventoryShots") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.InventoryShotKt")
    args(layout.buildDirectory.dir("inventory").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "1g"
}

// 聊天样张逐帧 + 关键帧 (亮暗): ./gradlew :gallery:chatShot -PdesktopOnly=true, 输出在 gallery/build/chat
tasks.register<JavaExec>("chatShot") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.ChatShotKt")
    args(layout.buildDirectory.dir("chat").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "2g"
}

// 质感页截图 (只有深色, 2x): ./gradlew :gallery:materialShot -PdesktopOnly=true, 输出在 gallery/build/material
tasks.register<JavaExec>("materialShot") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.MaterialShotKt")
    args(layout.buildDirectory.dir("material").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "1g"
}

// 页面布局样张 (总览, 资源, 我的, 设置子页, GitHub, 三态, 插件页面, 数据源添加, Docker, 网盘, 传输, Agent, 待办, 周报; 亮暗): ./gradlew :gallery:pagesShot -PdesktopOnly=true, 输出在 gallery/build/pages
tasks.register<JavaExec>("pagesShot") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.PagesShotKt")
    args(layout.buildDirectory.dir("pages").get().asFile.path)
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "1g"
}

// Bot 工作面板截图 (#1115, 交互状态 #17938): ./gradlew :gallery:botShot -PdesktopOnly=true -Psnap=<hxoad /v1/overview 的 JSON> -Pout=<png>
tasks.register<JavaExec>("botShot") {
    group = "verification"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.hengxin.aioa.gallery.BotShotKt")
    args(providers.gradleProperty("snap").getOrElse("snap.json"), providers.gradleProperty("out").getOrElse("build/bot-shot.png"))
    // 交互状态 (#17938): -Prange=H6 -Pzoom=2 -Pprobe=0.6,1 -Popen=0,0 -Prows=8
    listOf("range", "zoom", "probe", "open", "rows").forEach { args(providers.gradleProperty(it).getOrElse("-")) }
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "768m"
}
