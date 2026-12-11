package com.hengxin.aioa.net

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.AppConfig
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

// 内置 mihomo 内核: 解析 App 下载好的订阅文件 (Clash YAML, base64 分享链接等) 并承载所有节点协议
// 二进制随 APK 以 libmihomo.so 的名字放在 nativeLibraryDir, 由 :link 进程以子进程方式拉起
class ProxyCore(private val context: Context) {

    private val home = home(context)
    private val executable = File(context.applicationInfo.nativeLibraryDir, BINARY_NAME)
    private var process: Process? = null

    val available: Boolean get() = executable.exists()

    fun start(config: AppConfig): Boolean {
        stopOwn()
        if (!available || !config.proxyEnabled) return false
        // 订阅文件还没有时内核要监视这个目录, 目录不存在会直接报错
        File(home, PROVIDERS_DIR).mkdirs()
        val configFile = File(home, CONFIG_FILE)
        configFile.writeText(buildConfig(secret(context)))
        // 上次 :link 被杀后残留的内核先结束再起新的: 热重载不关旧的上游会话, 会同时占两个
        if (listening() && !killOrphans()) return false
        process = runCatching {
            // 经 sh 包一层记下 pid 再 exec, 进程被杀后下一个 :link 还能找到并停掉它
            ProcessBuilder(SHELL, "-c", PID_SCRIPT, File(home, PID_FILE).absolutePath, executable.absolutePath, "-d", home.absolutePath, "-f", configFile.absolutePath)
                .redirectErrorStream(true)
                .redirectOutput(File(home, LOG_FILE))
                .start()
        }.getOrNull()
        return process != null && waitReady()
    }

    fun stop() {
        if (stopOwn()) return
        // 上一个 :link 进程被杀后留下的内核不归这个对象管, 按 pid 文件找到并结束
        if (listening()) killOrphans()
    }

    private fun stopOwn(): Boolean {
        val own = process ?: return false
        process = null
        own.destroy()
        // 等旧内核真正退出再往下走, 新旧内核不会同时连着上游
        own.waitFor(Constants.PROXY_READY_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        File(home, PID_FILE).delete()
        return true
    }

    val running: Boolean get() = process?.isAlive == true || listening()

    // pid 文件由启动包装脚本写入; 只在端口仍被占用时才结束, 避免误伤已复用的 pid; 端口放开才算结束
    private fun killOrphans(): Boolean {
        val pid = runCatching { File(home, PID_FILE).readText().trim().toInt() }.getOrNull() ?: return false
        android.os.Process.killProcess(pid)
        File(home, PID_FILE).delete()
        return waitUntil { !listening() }
    }

    private fun waitReady(): Boolean = waitUntil { listening() }

    private fun waitUntil(done: () -> Boolean): Boolean {
        val deadline = System.currentTimeMillis() + Constants.PROXY_READY_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            if (done()) return true
            Thread.sleep(READY_POLL_MS)
        }
        return done()
    }

    private fun buildConfig(secret: String): String = """
        |mixed-port: ${Constants.PROXY_PORT}
        |bind-address: ${Constants.LOOPBACK}
        |allow-lan: false
        |mode: rule
        |log-level: warning
        |ipv6: true
        |geo-auto-update: false
        |external-controller: ${Constants.LOOPBACK}:${Constants.PROXY_CONTROLLER_PORT}
        |secret: ${quote(secret)}
        |profile:
        |  store-selected: true
        |dns:
        |  enable: true
        |  ipv6: true
        |  default-nameserver: $DNS_SERVERS
        |  nameserver: $DNS_SERVERS
        |  proxy-server-nameserver: $DNS_SERVERS
        |proxy-providers:
        |  ${ProxyController.PROVIDER}:
        |    type: file
        |    path: ${Subscription.PROVIDER_PATH}
        |proxy-groups:
        |  - name: ${Constants.PROXY_GROUP}
        |    type: select
        |    use: [${ProxyController.PROVIDER}]
        |rules:
        |  - MATCH,${Constants.PROXY_GROUP}
        |""".trimMargin()

    // YAML 单引号字符串, 内部单引号写两次
    private fun quote(value: String) = "'" + value.replace("'", "''") + "'"

    companion object {
        private const val HOME_DIR = "mihomo"
        private const val PROVIDERS_DIR = "providers"
        private const val BINARY_NAME = "libmihomo.so"
        private const val CONFIG_FILE = "config.yaml"
        private const val LOG_FILE = "core.log"
        private const val SECRET_FILE = "secret"
        private const val SECRET_BYTES = 16
        private const val READY_POLL_MS = 100L
        private const val PID_FILE = "core.pid"
        private const val SHELL = "sh"
        private const val PID_SCRIPT = "echo \$\$ > \"\$0\"; exec \"\$@\""
        // 安卓没有 /etc/resolv.conf, Go 程序默认去问 [::1]:53 必然失败, 订阅域名解析不了, 必须显式给 DNS
        private const val DNS_SERVERS = "[223.5.5.5, 119.29.29.29]"

        fun home(context: Context) = File(context.filesDir, HOME_DIR)

        // 内核日志里最近的报错/警告, 订阅下载或解析失败时给界面看
        fun recentErrors(context: Context, max: Int): List<String> {
            val file = File(home(context), LOG_FILE)
            if (!file.exists()) return emptyList()
            return file.readLines().filter { "level=error" in it || "level=warning" in it }
                .takeLast(max)
                .map { line -> line.substringAfter("msg=", line).trim('"') }
        }

        // 诊断用: 内核日志最后几行原样输出
        fun logTail(context: Context, max: Int): List<String> {
            val file = File(home(context), LOG_FILE)
            return if (file.exists()) file.readLines().takeLast(max) else emptyList()
        }

        fun secret(context: Context): String {
            val file = File(home(context), SECRET_FILE)
            if (file.exists()) return file.readText()
            val bytes = ByteArray(SECRET_BYTES).also { SecureRandom().nextBytes(it) }
            val value = bytes.joinToString("") { "%02x".format(it) }
            file.parentFile?.mkdirs()
            file.writeText(value)
            return value
        }

        // 端口能连上就认为内核在跑, 两个进程都用这个判断, 不需要跨进程通信
        fun listening(): Boolean = runCatching {
            Socket().use { it.connect(InetSocketAddress(Constants.LOOPBACK, Constants.PROXY_PORT), Constants.PROXY_PROBE_TIMEOUT_MS) }
            true
        }.getOrDefault(false)
    }
}
