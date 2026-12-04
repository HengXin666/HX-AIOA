package com.hengxin.aioa.ui

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.pm.PackageInfoCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.AppConfig
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.link.BatteryLog
import com.hengxin.aioa.link.DebugReport
import com.hengxin.aioa.link.LinkLog
import com.hengxin.aioa.link.LinkService
import com.hengxin.aioa.link.LinkStats
import com.hengxin.aioa.net.NodeInfo
import com.hengxin.aioa.net.NodeOptimizer
import com.hengxin.aioa.net.ProxyController
import com.hengxin.aioa.net.ProxyCore
import com.hengxin.aioa.net.ProxyDemand
import com.hengxin.aioa.net.Subscription
import com.hengxin.aioa.proto.ServerUrl
import com.hengxin.aioa.update.AutoDownload
import com.hengxin.aioa.update.ReleaseNote
import com.hengxin.aioa.update.ReleaseNotes
import com.hengxin.aioa.update.UpdatePrefs
import com.hengxin.aioa.update.Updater
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class ProxyView(
    val running: Boolean = false,
    val summary: String = "",
    val current: String? = null,
    val nodes: List<NodeInfo> = emptyList(),
    val errors: List<String> = emptyList(),
    val subStatus: String = "",
    val linkLog: List<String> = emptyList(),
    // 调试页: 今天的建连统计与近 24 小时耗电
    val today: List<String> = emptyList(),
    val battery: List<String> = emptyList(),
)

class SettingsModel(app: Application) : AndroidViewModel(app) {

    private val saved = ConfigStore.read(app)

    var server by mutableStateOf(saved?.server.orEmpty())
    var subscription by mutableStateOf(saved?.subscription.orEmpty())
    var proxyLink by mutableStateOf(saved?.proxyLink ?: true)

    var proxy by mutableStateOf(ProxyView())
        private set
    var proxyMessage by mutableStateOf("")
        private set
    var proxyBusy by mutableStateOf(false)
        private set
    var updateText by mutableStateOf("")
        private set
    var updating by mutableStateOf(false)
        private set
    // 检查更新发现的待安装版本说明
    var pendingNotes by mutableStateOf<ReleaseNote?>(null)
        private set
    // 自动更新的两个开关, 存在文件里供 :link 进程的维护一起遵守
    var autoCheck by mutableStateOf(UpdatePrefs.load(app).autoCheck)
        private set
    var autoDownload by mutableStateOf(UpdatePrefs.load(app).autoDownload)
        private set

    private val app get() = getApplication<Application>()
    private val coreAvailable = ProxyCore(app).available
    val version: String = app.packageManager.getPackageInfo(app.packageName, 0)
        .let { "${it.versionName} (${PackageInfoCompat.getLongVersionCode(it)})" }

    init {
        refreshProxy()
    }

    /** 表单和已保存的配置不一样 (改了还没保存)。 */
    fun dirty(): Boolean {
        val c = ConfigStore.read(app) ?: return server.isNotBlank() || subscription.isNotBlank()
        return c.server != server.trim() || c.subscription != subscription.trim() || c.proxyLink != proxyLink
    }

    /** 放弃没保存的修改, 表单回到已保存的配置。 */
    fun discard() {
        val c = ConfigStore.read(app)
        server = c?.server.orEmpty()
        subscription = c?.subscription.orEmpty()
        proxyLink = c?.proxyLink ?: true
    }

    fun save(): Boolean {
        if (proxyBusy) {
            proxyMessage = "代理正在应用, 稍等再试"
            return false
        }
        val url = ServerUrl.normalize(server) ?: run {
            proxyMessage = if (server.isBlank()) "服务端地址不能为空" else ServerUrl.INVALID
            return false
        }
        server = url
        val config = AppConfig(url, subscription.trim(), proxyLink)
        val old = ConfigStore.read(app)
        ConfigStore.save(app, config)
        // 没改任何东西且内核状态正常, 不重启也不重新解析订阅
        if (old == config && (!config.proxyEnabled || ProxyCore.listening())) {
            proxyMessage = "已保存, 设置没有变化"
            return true
        }
        val fresh = config.proxyEnabled && old?.subscription != config.subscription
        LinkService.reload(app, fresh)
        proxyMessage = when {
            !config.proxyEnabled -> "已保存, 当前为直连"
            fresh -> "已保存, 正在下载新订阅..."
            else -> "已保存, 正在应用..."
        }
        pollProxy()
        return true
    }

    fun optimize() = proxyJob("正在测当前节点...") {
        val result = NodeOptimizer.run(app)
        when {
            result == null -> "测速失败: 内核未运行, 或节点都不通"
            result.switched -> "当前节点不通, 已切换到 ${result.node}, ${result.delayMs} ms (试了 ${result.probed}/${result.total} 个)"
            else -> "当前节点 ${result.node} 可用, ${result.delayMs} ms"
        }
    }

    fun choose(node: NodeInfo) = proxyJob("切换中...") {
        if (NodeOptimizer.choose(app, node)) "已手动切换到 ${node.name}" else "切换失败"
    }

    fun refreshSubscription() = proxyJob("正在重新下载订阅...") {
        val url = ConfigStore.load(app)?.subscription.orEmpty()
        if (url.isBlank()) return@proxyJob "未配置订阅"
        val status = Subscription.download(app, url)
        if (!status.ok) return@proxyJob status.text
        if (ProxyController(app).refreshSubscription()) status.text else "${status.text}, 但内核重读失败, 看下方报错"
    }

    // 打开设置页或手动刷新时按需拉起内核, 不用之后由 :link 空闲停掉
    fun refreshProxy() {
        loadHttpLog()
        viewModelScope.launch {
            proxy = withContext(Dispatchers.IO) { loadProxy() }
            if (!proxy.running && withContext(Dispatchers.IO) { ProxyDemand.ensure(app) }) {
                proxy = withContext(Dispatchers.IO) { loadProxy() }
            }
        }
    }

    // 更新下载与长连接共用 Net 的判断: 内核在跑就走代理
    fun updateRoute(): String = if (proxy.running && proxy.current != null) "经由代理节点 ${proxy.current}" else "直连"

    fun checkUpdate() {
        if (updating) return
        updating = true
        updateText = "正在检查, ${updateRoute()}..."
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { Updater(app).update(foreground = true) { text -> viewModelScope.launch { updateText = text } } }
            }
            result.exceptionOrNull()?.let { updateText = "检查失败 (${updateRoute()}): ${it.message}" }
            pendingNotes = withContext(Dispatchers.IO) {
                val current = Updater(app).currentVersion()
                ReleaseNotes.history(app).firstOrNull { it.versionCode > current }
            }
            updating = false
        }
    }

    fun changeAutoCheck(on: Boolean) {
        autoCheck = UpdatePrefs.edit(app) { it.copy(autoCheck = on) }.autoCheck
    }

    fun changeAutoDownload(mode: AutoDownload) {
        autoDownload = UpdatePrefs.edit(app) { it.copy(autoDownload = mode) }.autoDownload
    }

    private fun proxyJob(start: String, block: () -> String) {
        if (proxyBusy) return
        proxyBusy = true
        proxyMessage = start
        viewModelScope.launch {
            proxyMessage = withContext(Dispatchers.IO) {
                ProxyDemand.ensure(app)
                runCatching(block).getOrElse { "出错: ${it.message}" }
            }
            proxy = withContext(Dispatchers.IO) { loadProxy() }
            proxyBusy = false
        }
    }

    // 内核在 :link 进程里重启并拉取订阅, 这里逐秒显示进度, 结束时给出明确结论
    private fun pollProxy() {
        proxyBusy = true
        viewModelScope.launch {
            try { pollSteps() } finally { proxyBusy = false }
        }
    }

    private suspend fun pollSteps() {
        val pollStart = System.currentTimeMillis()
        run {
            for (step in 1..POLL_TIMES) {
                delay(POLL_STEP_MS)
                proxy = withContext(Dispatchers.IO) { loadProxy() }
                if (proxy.nodes.isNotEmpty()) {
                    proxyMessage = "代理可用: ${proxy.nodes.size} 个节点, 当前 ${proxy.current ?: "未选择"}"
                    return
                }
                val sub = withContext(Dispatchers.IO) { Subscription.status(app) }
                if (sub != null && !sub.ok && sub.at >= pollStart) {
                    proxyMessage = "订阅下载失败, 原因见上方报错"
                    return
                }
                val stage = if (proxy.running) "内核已启动, 正在拉取订阅" else "正在启动代理内核"
                proxyMessage = "$stage... ${step * POLL_STEP_MS / MS_PER_SEC}s"
            }
            proxyMessage = if (proxy.running) "订阅拉取超时或失败, 原因见上方报错" else "代理内核没有启动成功, 原因见上方报错"
        }
    }

    var debugOn by mutableStateOf(DebugReport.enabled(app))
        private set

    fun setDebug(on: Boolean) {
        DebugReport.setEnabled(app, on)
        debugOn = on
    }

    // 调试模式里可单独开关的两项监听 (#111)
    var httpOn by mutableStateOf(com.hengxin.aioa.link.DebugForward.httpOn(app))
        private set
    var forwardOn by mutableStateOf(com.hengxin.aioa.link.DebugForward.forwardOn(app))
        private set
    var forwardGroup by mutableStateOf(com.hengxin.aioa.link.DebugForward.group(app))
        private set
    var httpLog by mutableStateOf(emptyList<String>())
        private set

    fun setHttp(on: Boolean) {
        com.hengxin.aioa.link.DebugForward.setHttp(app, on)
        httpOn = on
    }

    fun setForward(on: Boolean) {
        com.hengxin.aioa.link.DebugForward.setForward(app, on)
        forwardOn = on
    }

    fun changeForwardGroup(group: String) {
        com.hengxin.aioa.link.DebugForward.setGroup(app, group)
        forwardGroup = group
    }

    private fun loadHttpLog() {
        viewModelScope.launch { httpLog = withContext(Dispatchers.IO) { com.hengxin.aioa.link.DebugForward.httpRecent(app, HTTP_LOG_LINES) } }
    }

    private fun loadProxy(): ProxyView = loadProxyBase().copy(today = DebugReport.today(app), battery = BatteryLog.summary(app))

    private fun loadProxyBase(): ProxyView {
        val errors = ProxyCore.recentErrors(app, MAX_ERRORS)
        val log = listOfNotNull(LinkStats.summary(app)) + LinkLog.recent(app, MAX_LOG_LINES)
        val sub = Subscription.status(app)?.let { "${LinkLog.clock(it.at)} ${it.text}" }.orEmpty()
        if (!coreAvailable) return ProxyView(summary = "安装包未内置代理内核, 当前直连", linkLog = log)
        if (ConfigStore.load(app)?.proxyEnabled != true) return ProxyView(summary = "未配置订阅, 当前直连", linkLog = log)
        if (!ProxyCore.listening()) return ProxyView(summary = "代理内核空闲 (按需启动), 当前直连", errors = errors, subStatus = sub, linkLog = log)
        val controller = ProxyController(app)
        val nodes = controller.nodes().sortedWith(compareBy({ it.delayMs <= 0 }, { it.delayMs }))
        val summary = if (nodes.isEmpty()) "内核运行中, 但订阅没有解析出节点" else "内核运行中, 订阅解析出 ${nodes.size} 个节点"
        return ProxyView(true, summary, controller.current(), nodes, if (nodes.isEmpty()) errors else emptyList(), sub, log)
    }

    private companion object {
        const val HTTP_LOG_LINES = 100
        const val POLL_TIMES = 40
        const val POLL_STEP_MS = 1000L
        const val MS_PER_SEC = 1000L
        const val MAX_ERRORS = 3
        const val MAX_LOG_LINES = 40
    }
}
