package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.KitMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.ui.term.AddHostDialog
import com.hengxin.aioa.ui.term.DeleteHostDialog
import com.hengxin.aioa.ui.term.setHostAuto
import com.hengxin.aioa.ui.term.sendProbeUpdate
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.proto.reinstallCommand
import com.hengxin.aioa.ui.res.ProbeUpdateActions
import com.hengxin.aioa.ui.settings.ROLE_OWNER
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import com.hengxin.aioa.ui.term.ShellPasswordDialog
import com.hengxin.aioa.ui.term.TermTab
import com.hengxin.aioa.ui.term.TerminalDialog
import com.hengxin.aioa.ui.term.execCommand
import com.hengxin.aioa.ui.docker.DockerPage
import com.hengxin.aioa.ui.res.ResActions
import com.hengxin.aioa.ui.res.ResNav
import com.hengxin.aioa.ui.res.ResourceStation
import androidx.activity.compose.BackHandler
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

const val SOURCE_PROBE = "探针"
const val KEY_CPU = "cpu"
const val PERCENT = "%"
// 终端票据 60 秒有效, 留余量
private const val TICKET_REUSE_MS = 50_000L

/** 资源页 (S12 资源站): 钉住的工具, 主机, 存储, 代码, 空间; 可见时 watch 在线探针与当前空间用到的主体, 离开即取消, 服务端随之让探针停推。 */
@Composable
fun MetricsPage(chat: ChatModel, nav: ResNav = ResNav()) {
    val state = chat.metrics
    val spaces = chat.spaces
    val current = spaces.spaces.firstOrNull { it.id == spaces.currentId } ?: spaces.spaces.firstOrNull()
    WatchProbes(state, current?.metricSubjects().orEmpty())
    var adding by remember { mutableStateOf(false) }
    // 要密码的主机与拿到票据后做什么 (开终端标签, 或连 Docker 页)
    var askFor by remember { mutableStateOf<Pair<String, (String) -> Unit>?>(null) }
    // Docker 独立页 (#206): 资源页里用状态切整页
    var docker by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    // 终端标签 (#206): 同一主机 60 秒内再开不用重输密码
    var termTabs by remember { mutableStateOf(listOf<TermTab>()) }
    var termActive by remember { mutableStateOf("") }
    val tickets = remember { mutableMapOf<String, Pair<String, Long>>() }
    fun addTab(subject: String, ticket: String, init: String? = null, title: String = subject) {
        val tab = TermTab(java.util.UUID.randomUUID().toString(), subject, ticket, init, title)
        termTabs = termTabs + tab
        termActive = tab.sid
    }
    fun validTicket(subject: String): String? = tickets[subject]?.takeIf { System.currentTimeMillis() - it.second < TICKET_REUSE_MS }?.first
    fun withTicket(subject: String, then: (String) -> Unit) {
        validTicket(subject)?.let(then) ?: run { askFor = subject to then }
    }
    // init: Docker 页 "进入终端" 带来的 docker exec 命令, 标签接上后先发
    fun openTerm(subject: String, init: String? = null, title: String = subject) = withTicket(subject) { addTab(subject, it, init, title) }
    var dropping by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    dropping?.let { s -> DeleteHostDialog(s) { dropping = null } }
    if (adding) AddHostDialog { adding = false }
    askFor?.let { (s, then) ->
        ShellPasswordDialog(s, { askFor = null }) { ticket ->
            askFor = null
            tickets[s] = ticket to System.currentTimeMillis()
            then(ticket)
        }
    }
    if (termTabs.isNotEmpty()) {
        TerminalDialog(
            chat.terms, chat.metrics, termTabs, termActive,
            onSelect = { termActive = it },
            onAdd = { openTerm(it) },
            onCloseTab = { sid ->
                val i = termTabs.indexOfFirst { it.sid == sid }
                termTabs = termTabs.filter { it.sid != sid }
                if (termActive == sid) termActive = termTabs.getOrNull(i.coerceAtMost(termTabs.lastIndex))?.sid.orEmpty()
            },
            onClose = { termTabs = emptyList() },
        )
    }
    if (docker) {
        BackHandler { docker = false }
        DockerPage(chat.terms, state.hosts, ::validTicket, ::withTicket, onExec = { s, c -> openTerm(s, execCommand(c.name), "$s · ${c.name}") }, onClose = { docker = false })
        return
    }
    val clip = androidx.compose.ui.platform.LocalClipboardManager.current
    // 一键更新 (#488): 单台与全部走同一份进度, 单台发出时再说一句
    fun send(subjects: List<String>) = subjects.forEach { s ->
        scope.launch {
            val err = sendProbeUpdate(context, s)
            if (err != null) state.updateFailed(s, err)
            if (subjects.size == 1) Capsule.show(err ?: "已让探针更新, 几秒后重连")
        }
    }
    val updateAll: (List<String>) -> Unit = { subjects -> state.startUpdate(subjects, System.currentTimeMillis()); send(subjects) }
    val update: (String) -> Unit = { updateAll(listOf(it)) }
    val owner = androidx.compose.runtime.remember { Auth.load(context)?.role == ROLE_OWNER }
    val probeUpdate = if (!owner) null else ProbeUpdateActions(
        update = updateAll,
        retry = { send(state.retryFailed(System.currentTimeMillis())) },
        copyReinstall = { at -> copyTo(context, clip, reinstallCommand(ConfigStore.load(context)?.server.orEmpty()), "更新命令, 到 $at 上运行") },
    )
    val auto: (String, Boolean) -> Unit = { s, on -> scope.launch { Capsule.show(setHostAuto(context, s, on)) } }
    // 资源站 (S12): 站根与子页在 ResourceStation 里切, 终端票据, 对话框与 Docker 整页仍在这里
    ResourceStation(
        chat,
        ResActions(
            addHost = { adding = true },
            openTerm = { openTerm(it) },
            openDocker = { docker = true },
            hostMenu = { h ->
                listOfNotNull(
                    KitMenuItem("复制主机名") { copyTo(context, clip, h.hostname ?: h.subject, "主机名") },
                    h.ip?.let { ip -> KitMenuItem("复制 IP") { copyTo(context, clip, ip, " IP") } },
                    if (h.online && h.shell) KitMenuItem("打开终端") { openTerm(h.subject) } else null,
                    if (owner && h.online && h.pv != null) KitMenuItem("更新探针") { update(h.subject) } else null,
                    if (owner && h.pv != null) KitMenuItem(if (h.auto) "关闭自动更新" else "开启自动更新") { auto(h.subject, !h.auto) } else null,
                    KitMenuItem("删除主机", danger = true) { dropping = h.subject },
                )
            },
            updateHost = update,
            deleteHost = { dropping = it },
            setAuto = auto,
            addSource = nav.addSource,
            probeUpdate = probeUpdate,
        ),
        nav,
    )
}

/** 页面可见期间声明在看全部在线探针, 以及当前工作台绑定的主体。 */
@Composable
fun WatchProbes(state: MetricsState, extra: Set<String> = emptySet()) {
    val subjects = (state.probes + extra).distinct()
    DisposableEffect(subjects) {
        state.watch(subjects)
        onDispose { state.watch(emptyList()) }
    }
}

fun clock(ts: Long): String = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date(ts))
