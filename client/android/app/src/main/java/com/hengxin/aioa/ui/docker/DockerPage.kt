package com.hengxin.aioa.ui.docker

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.ui.term.DK_PROBE_MIN
import com.hengxin.aioa.ui.term.DkContainer
import com.hengxin.aioa.ui.term.DkList
import com.hengxin.aioa.ui.term.TermHub
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// WindowSizeClass expanded 起两栏 (左列表右详情), 更窄时列表点进去推入详情
private val EXPANDED_WIDTH = 840.dp
private val LIST_WIDTH = 380.dp
// 页面在看且连着时定时刷新列表 (与 Web 同值)
private const val POLL_MS = 10_000L
private const val TITLE = "Docker"

/**
 * Docker 页 (#206, 资源 → Docker, 与 Web ui/docker/DockerPage.tsx 同名同行为): 选主机, 按 compose 项目分组的容器列表, 详情。
 * 手机: 列表 → 推入详情 (返回回列表, 再返回关页面, 由资源页的 BackHandler 处理); 平板 (840dp 起): 左列表右详情。
 * 连接是一个 kind = "dk" 的会话: 票据由 ticketFor 给 (60 秒内复用), 没有就 askTicket 弹密码框; 离开页面结束会话。
 */
@Composable
fun DockerPage(hub: TermHub, hosts: List<HostCard>, ticketFor: (String) -> String?, askTicket: (String, (String) -> Unit) -> Unit, onExec: (String, DkContainer) -> Unit, onClose: () -> Unit) {
    val usable = hosts.filter { it.shell && it.online }
    var subject by rememberSaveable { mutableStateOf(usable.firstOrNull()?.subject.orEmpty()) }
    if (subject.isEmpty() && usable.isNotEmpty()) subject = usable.first().subject
    var cid by rememberSaveable { mutableStateOf<String?>(null) }
    val host = usable.firstOrNull { it.subject == subject }
    val old = host != null && (host.pv ?: 0) < DK_PROBE_MIN
    var conn by remember { mutableStateOf<DockerConn?>(null) }
    var data by remember(subject) { mutableStateOf<DkList?>(null) }
    var err by remember(subject) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun connect() {
        val s = subject.takeIf { it.isNotEmpty() && !old } ?: return
        val start = { t: String -> conn?.close(); conn = DockerConn(hub, s).also { it.open(t) } }
        ticketFor(s)?.let(start) ?: askTicket(s, start)
    }
    // 换主机: 旧连接结束, 新主机有票据就直接连
    LaunchedEffect(subject) {
        conn?.takeIf { it.subject != subject }?.close()
        conn = null
        cid = null
        ticketFor(subject)?.let { if (!old) conn = DockerConn(hub, subject).also { c -> c.open(it) } }
    }
    DisposableEffect(Unit) { onDispose { conn?.close() } }
    val live = conn?.phase == DkPhase.LIVE
    suspend fun load() {
        val c = conn ?: return
        try {
            data = c.dk.list()
            err = ""
        } catch (e: Exception) {
            err = e.message ?: "读取失败"
        }
    }
    LaunchedEffect(conn, live) {
        while (live) {
            load()
            delay(POLL_MS)
        }
    }
    val list = data?.containers.orEmpty().takeIf { data?.available == true }.orEmpty()
    val cur = list.firstOrNull { it.id == cid }
    // 只退一级: 详情回列表; 列表这层的返回 (关页面) 在资源页切换 Docker 页的同一处
    BackHandler(enabled = cid != null) { cid = null }
    val running = list.count { it.state == RUNNING }
    val listPane = @Composable { m: Modifier, back: (() -> Unit)? ->
        KitPage(TITLE, m, subtitle = if (data?.available == true) "$running / ${list.size} 运行中" else host?.hostname ?: subject.ifEmpty { null }, icon = "container", onBack = back, actions = {
            HxButton(icon = "refresh-cw", onClick = { scope.launch { load() } }, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, enabled = live)
        }) {
            if (usable.size > 1) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    usable.forEach { h -> Chip(h.hostname ?: h.subject, h.subject == subject) { subject = h.subject } }
                }
            }
            Gate(host, old, conn, ::connect) {
                val state = when {
                    err.isNotEmpty() && data == null -> CardState.Error(err)
                    data == null -> CardState.Loading
                    data?.available == false || list.isEmpty() -> CardState.Empty
                    else -> CardState.Ready
                }
                StateBody(state, emptyText = data?.err ?: "没有容器", onRetry = { scope.launch { load() } }) {
                    DockerList(list, onOpen = { cid = it.id })
                }
            }
        }
    }
    val detailPane = @Composable { m: Modifier, back: (() -> Unit)? ->
        val c = conn
        if (cur == null || c == null) KitPage(TITLE, m, icon = "container") { KitQuiet(if (cid != null && data != null) "这个容器已经不在了" else "在左边选一个容器看详情", icon = "container") }
        else KitPage(cur.service ?: cur.name, m, subtitle = "${cur.name} · ${cur.image}", icon = "container", onBack = back) {
            DockerDetail(c.dk, cur, live, onExec = { onExec(c.subject, cur) }, onChanged = { scope.launch { load() } })
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        if (maxWidth >= EXPANDED_WIDTH) {
            Row(Modifier.fillMaxSize()) {
                listPane(Modifier.width(LIST_WIDTH).fillMaxHeight(), onClose)
                detailPane(Modifier.weight(1f).fillMaxHeight(), null)
            }
        } else if (cid != null) {
            detailPane(Modifier.fillMaxSize()) { cid = null }
        } else {
            listPane(Modifier.fillMaxSize(), onClose)
        }
    }
}

/** 列表上面的门: 没有主机, 探针太旧, 还没连 (要密码), 连接结束, 连接中; 都过了才画列表。 */
@Composable
private fun Gate(host: HostCard?, old: Boolean, conn: DockerConn?, connect: () -> Unit, content: @Composable () -> Unit) {
    when {
        host == null -> KitQuiet("没有开了终端的在线主机", icon = "server")
        old -> KitNotice("${host.hostname ?: host.subject} 的探针还不支持独立的 Docker 页, 在主机详情里更新探针后再来。", KitTone.Warning, title = "探针版本太旧")
        conn == null -> KitNotice("输入主账号密码后连接 (与终端同一道门)。", KitTone.Default, title = "连接 ${host.hostname ?: host.subject} 的 Docker", action = { HxButton("连接", connect, size = HxButtonSize.Sm, icon = "shield-check") })
        conn.phase == DkPhase.CLOSED -> KitNotice(conn.reason, KitTone.Danger, title = "连接已结束", action = { HxButton("重新连接", connect, size = HxButtonSize.Sm, icon = "shield-check") })
        conn.phase != DkPhase.LIVE -> KitQuiet(if (conn.phase == DkPhase.RECONNECTING) "重连中" else "连接中", icon = "refresh-cw")
        else -> content()
    }
}
