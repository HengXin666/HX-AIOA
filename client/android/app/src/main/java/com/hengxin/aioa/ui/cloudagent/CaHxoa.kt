package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.hxoa.HXOA_DROP_NOTE
import com.hengxin.aioa.ui.hxoa.HXOA_LABEL_MAX
import com.hengxin.aioa.ui.hxoa.HXOA_LABEL_RE
import com.hengxin.aioa.ui.hxoa.HXOA_LOAD_FAIL
import com.hengxin.aioa.ui.hxoa.HXOA_PATH
import com.hengxin.aioa.ui.hxoa.HXOA_REACH_TIMEOUT_MS
import com.hengxin.aioa.ui.hxoa.HomePickRow
import com.hengxin.aioa.ui.hxoa.HxoaApi
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaReach
import com.hengxin.aioa.ui.hxoa.HxoaReachText
import com.hengxin.aioa.ui.hxoa.HxoaSheetBody
import com.hengxin.aioa.ui.hxoa.HxoaSheetView
import com.hengxin.aioa.ui.hxoa.HxoaState
import com.hengxin.aioa.ui.hxoa.HxoaToken
import com.hengxin.aioa.ui.hxoa.copyText
import com.hengxin.aioa.ui.hxoa.hxoaDropTitle
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.aioa.ui.hxoa.parseState
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 与 hxoa 联动 (#187, 对照 Web HxoaLink.tsx): 对话页 + 号托盘的 "本机工作区" 打开底部浮层, 不往输入框里塞东西。
// 能看工作区与已有令牌 (在线与否), 看已有令牌的连接提示 (先验公网可达, 同 hxoa 本机面板, #626), 新建令牌, 删令牌 (先确认); 要放进输入框再点一下
// 工作区的 home 库 (hxoa 2.9.0+) 在这里也能看和配 (HomePickRow): 关联后新建令牌的连接提示同时带上 home 库登录
// 画法在 app/src/pages 的 ui/hxoa/HxoaSheetView.kt (截图测试共编, #630); 这里只管状态, 网络与公网探测
private const val LABEL_FALLBACK = "cloud-agent"

/** 从这台设备连一次公网地址: 只要对面回了 HTTP 就算通; DNS, 拒连, 证书, 超时都算不通。没有地址或隧道已报错不用探测。 */
private suspend fun reach(publicUrl: String, tunnelError: String?): HxoaReach {
    if (publicUrl.isBlank()) return HxoaReach.Bad(HxoaReachText.NO_URL)
    if (!tunnelError.isNullOrBlank()) return HxoaReach.Bad(tunnelError)
    return withContext(Dispatchers.IO) {
        val t0 = System.nanoTime()
        runCatching {
            val c = URL(publicUrl).openConnection() as HttpURLConnection
            c.connectTimeout = HXOA_REACH_TIMEOUT_MS
            c.readTimeout = HXOA_REACH_TIMEOUT_MS
            c.requestMethod = "HEAD"
            try { c.responseCode } finally { c.disconnect() }
            HxoaReach.Ok((System.nanoTime() - t0) / 1_000_000)
        }.getOrElse { e -> HxoaReach.Bad(if (e is SocketTimeoutException) "${HxoaReachText.TIMEOUT} ($publicUrl)" else "$publicUrl: ${e.message ?: e.javaClass.simpleName}") }
    }
}

private fun labelOf(name: String): String {
    val s = name.lowercase().replace(Regex("[^a-z0-9._-]+"), "-").trimStart('-', '.', '_').take(HXOA_LABEL_MAX)
    return if (HXOA_LABEL_RE.matches(s)) s else LABEL_FALLBACK
}

/** 在线的 hxoa 接入; 插件没启用或都不在线时为空, 对话页的 + 号托盘就不出 "本机工作区"。 */
@Composable
internal fun rememberHxoaConns(): List<HxoaConn> {
    val context = LocalContext.current.applicationContext
    var conns by remember { mutableStateOf<List<HxoaConn>>(emptyList()) }
    LaunchedEffect(Unit) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH)) }
        conns = r.body?.let(::parseConns)?.filter { it.online }.orEmpty()
    }
    return conns
}

@Composable
internal fun HxoaSheet(conns: List<HxoaConn>, agent: String, onClose: () -> Unit, onPrompt: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    val api = remember { HxoaApi(context) }
    val scope = rememberCoroutineScope()
    var conn by remember { mutableStateOf(conns.first().id) }
    var state by remember { mutableStateOf<HxoaState?>(null) }
    var loadErr by remember { mutableStateOf<String?>(null) }
    var ws by remember { mutableStateOf<String?>(null) }
    var label by remember { mutableStateOf(labelOf(agent)) }
    var busy by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var check by remember { mutableStateOf<HxoaReach?>(null) }
    var dropping by remember { mutableStateOf<HxoaToken?>(null) }
    suspend fun reload() {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH, conn, "state")) }
        val s = r.body?.takeIf { r.error == null }?.let(::parseState)
        // 读失败不留旧列表: 删令牌或改 home 后读不到, 旧状态会把已不存在的令牌接着画出来
        if (s == null) {
            state = null
            ws = null
            prompt = ""
            check = null
            loadErr = r.error ?: HXOA_LOAD_FAIL
            return
        }
        loadErr = null
        state = s
        if (s.workspaces.none { it.id == ws }) ws = s.workspaces.firstOrNull()?.id
    }
    fun run(key: String, block: suspend () -> Unit) {
        busy = key
        scope.launch {
            runCatching { block() }.onFailure { toastOf(context, it.message) }
            busy = ""
        }
    }
    // 每次出连接提示都重新验公网 (同 hxoa 本机面板), 不通也能复制或放进输入框, 但两个按钮都写 仍然...
    fun show(p: String) {
        prompt = p
        val st = state ?: return
        check = HxoaReach.Checking
        scope.launch { reach(st.publicUrl, st.tunnelError).let { r -> if (prompt == p) check = r } }
    }
    fun make() = run("new") {
        val p = api.addToken(conn, ws ?: return@run, label)
        reload()
        show(p)
    }
    LaunchedEffect(conn) {
        state = null
        loadErr = null
        prompt = ""
        check = null
        reload()
    }
    Sheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            HxoaSheetBody(
                HxoaSheetView(conns, conn, state, loadErr, ws, label, busy, prompt, check),
                onConn = { conn = it },
                onRetry = { scope.launch { loadErr = null; reload() } },
                onPick = { w -> ws = if (ws == w.id) null else w.id; prompt = ""; check = null },
                onLabel = { label = it },
                onMake = ::make,
                onOpenPrompt = { t -> run(t.id) { show(api.prompt(conn, t.id)) } },
                onDrop = { dropping = it },
                onPrompt = onPrompt,
                write = { copyText(context, it) },
                homeRow = { cur, st -> HomePickRow(api, conn, cur, st.workspaces, st.server, { scope.launch { reload() } }) },
            )
        }
    }
    dropping?.let { t ->
        KitConfirm(
            true, hxoaDropTitle(t.label), {
                api.deleteToken(conn, t.id)
                toastOf(context, "已删除令牌 ${t.label}")
                reload()
            }, { dropping = null },
            action = "删除", description = HXOA_DROP_NOTE, danger = true,
        )
    }
}
