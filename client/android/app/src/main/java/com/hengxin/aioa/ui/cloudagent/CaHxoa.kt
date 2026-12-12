package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.hxoa.HXOA_PATH
import com.hengxin.aioa.ui.hxoa.HomePickRow
import com.hengxin.aioa.ui.hxoa.HxoaApi
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import com.hengxin.aioa.ui.hxoa.HxoaToken
import com.hengxin.aioa.ui.hxoa.HxoaWs
import com.hengxin.aioa.ui.hxoa.copyText
import com.hengxin.aioa.ui.hxoa.homeNote
import com.hengxin.aioa.ui.hxoa.homeTag
import com.hengxin.aioa.ui.hxoa.isHomeLib
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.aioa.ui.hxoa.parseState
import com.hengxin.aioa.ui.hxoa.splitHome
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 与 hxoa 联动 (#187, 对照 Web HxoaLink.tsx): 对话页 + 号托盘的 "本机工作区" 打开底部浮层, 不往输入框里塞东西。
// 能看工作区与已有令牌 (在线与否), 取已有令牌的连接提示 (先验公网可达, 同 hxoa 本机面板, #626), 新建令牌, 删令牌 (先确认); 要放进输入框再点一下
// 工作区的 home 库 (hxoa 2.9.0+) 在这里也能看和配 (HomePickRow): 关联后新建令牌的连接提示同时带上 home 库登录
private const val LABEL_MAX = 32
private val LABEL_RE = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")
private const val LABEL_FALLBACK = "cloud-agent"
private const val LOAD_FAIL = "读不到这台 hxoa 的工作区"

// 公网检查的文案与超时, 同协议 plugin-hxoa.ts HXOA_REACH_TEXT / HXOA_REACH_TIMEOUT_MS
private const val REACH_TIMEOUT_MS = 8000
private const val REACH_CHECKING = "正在从这台设备验证公网地址能连进来"
private const val REACH_BAD = "公网现在连不上, 粘贴给 AI 也连不进来"
private const val REACH_FIX = "先在 hxoa 面板的 公网访问 页修好, 或换一种穿透方式, 再复制"
private const val REACH_NO_URL = "这台 hxoa 还没有公网地址"
private const val REACH_TIMEOUT = "连接超时"
private const val COPY = "复制"
private const val COPY_ANYWAY = "仍然复制"
private const val DROP_NOTE = "用这个令牌连着的 Agent 会立刻断开, 不能恢复。"
private fun reachOk(ms: Long) = "公网可达 ($ms ms), AI 能用它连进来"

private sealed interface Reach {
    object Checking : Reach
    data class Ok(val ms: Long) : Reach
    data class Bad(val detail: String) : Reach
}

/** 从这台设备连一次公网地址: 只要对面回了 HTTP 就算通; DNS, 拒连, 证书, 超时都算不通。没有地址或隧道已报错不用探测。 */
private suspend fun reach(publicUrl: String, tunnelError: String?): Reach {
    if (publicUrl.isBlank()) return Reach.Bad(REACH_NO_URL)
    if (!tunnelError.isNullOrBlank()) return Reach.Bad(tunnelError)
    return withContext(Dispatchers.IO) {
        val t0 = System.nanoTime()
        runCatching {
            val c = URL(publicUrl).openConnection() as HttpURLConnection
            c.connectTimeout = REACH_TIMEOUT_MS
            c.readTimeout = REACH_TIMEOUT_MS
            c.requestMethod = "HEAD"
            try { c.responseCode } finally { c.disconnect() }
            Reach.Ok((System.nanoTime() - t0) / 1_000_000)
        }.getOrElse { e -> Reach.Bad(if (e is SocketTimeoutException) "$REACH_TIMEOUT ($publicUrl)" else "$publicUrl: ${e.message ?: e.javaClass.simpleName}") }
    }
}

private fun labelOf(name: String): String {
    val s = name.lowercase().replace(Regex("[^a-z0-9._-]+"), "-").trimStart('-', '.', '_').take(LABEL_MAX)
    return if (LABEL_RE.matches(s)) s else LABEL_FALLBACK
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
    val c = Aioa.colors
    var conn by remember { mutableStateOf(conns.first().id) }
    var state by remember { mutableStateOf<HxoaState?>(null) }
    var loadErr by remember { mutableStateOf<String?>(null) }
    var ws by remember { mutableStateOf<String?>(null) }
    var label by remember { mutableStateOf(labelOf(agent)) }
    var busy by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var check by remember { mutableStateOf<Reach?>(null) }
    var dropping by remember { mutableStateOf<HxoaToken?>(null) }
    suspend fun reload() {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH, conn, "state")) }
        val s = r.body?.takeIf { r.error == null }?.let(::parseState)
        if (s == null) {
            loadErr = r.error ?: LOAD_FAIL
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
    // 每次出连接提示都重新验公网 (同 hxoa 本机面板), 不通也能复制, 但按钮写 仍然复制
    fun show(p: String) {
        prompt = p
        val st = state ?: return
        check = Reach.Checking
        scope.launch { reach(st.publicUrl, st.tunnelError).let { r -> if (prompt == p) check = r } }
    }
    fun copy(t: HxoaToken) = run(t.id) { show(api.prompt(conn, t.id)) }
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
    val cur = state?.workspaces?.firstOrNull { it.id == ws }
    Sheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("连接本机工作区", c.text, 17, Modifier.weight(1f), weight = FontWeight.SemiBold)
                state?.tunnel?.let { SoftTag("隧道 $it", if (it.contains("up") || it.contains("ok")) c.success else c.textSecondary) }
            }
            if (conns.size > 1) KitChips(conns, { it.id == conn }, { it.name }, { conn = it.id })
            when {
                state == null && loadErr != null -> KitError(loadErr!!, title = LOAD_FAIL, onRetry = { scope.launch { loadErr = null; reload() } })
                state == null -> KitLoading(rows = 2)
                state!!.workspaces.isEmpty() -> KitQuiet("这台 hxoa 还没有工作区", icon = "folder")
                // 工作区排成一列, 项目与 home 库分开 (同 hxoa 面板); 收起时就有 home 标签, 不用逐个点开查
                else -> {
                    val all = state!!.workspaces
                    val (projects, libs) = splitHome(all)
                    val pick = { w: HxoaWs -> ws = if (ws == w.id) null else w.id; prompt = ""; check = null }
                    if (projects.isNotEmpty()) KitRowGroup { projects.forEach { w -> WsRow(w, all, w.id == ws) { pick(w) } } }
                    if (libs.isNotEmpty()) HomeSection("home 库") { libs.forEach { w -> WsRow(w, all, w.id == ws) { pick(w) } } }
                }
            }
            state?.let { st ->
                if (cur != null) {
                    homeNote(cur, st.workspaces).takeIf { cur.home != null && it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12) }
                    ListGroup { HomePickRow(api, conn, cur, st.workspaces, st.server, { scope.launch { reload() } }) }
                }
            }
            if (cur != null && cur.tokens.isNotEmpty()) KitRowGroup {
                cur.tokens.forEach { t -> TokenRow(t, busy, { copy(t) }, { dropping = t }) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field(label, { if (it.length <= LABEL_MAX) label = it }, Modifier.weight(1f), placeholder = "身份名")
                HxButton("新建令牌", ::make, size = HxButtonSize.Sm, icon = "plus", enabled = busy.isEmpty() && ws != null && LABEL_RE.matches(label), loading = busy == "new")
            }
            if (prompt.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                check?.let { ReachLine(it) }
                Text("连接提示", c.textSecondary, 12)
                KitCopy(prompt, field = true, multiline = true, label = if (check is Reach.Bad) COPY_ANYWAY else COPY, write = { copyText(context, it) })
                HxButton("放进输入框", { onPrompt(prompt) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            }
            Text("工作区, home 库与权限在 我的 → 插件 → 插件页面 的 hxoa 里管理", c.textSecondary, 11)
        }
    }
    dropping?.let { t ->
        KitConfirm(
            true, "删除令牌 ${t.label}?", {
                api.deleteToken(conn, t.id)
                toastOf(context, "已删除令牌 ${t.label}")
                reload()
            }, { dropping = null },
            action = "删除", description = DROP_NOTE, danger = true,
        )
    }
}

/** 切点 ui.cloudagent.hxoa.prompt (同 Web ReachLine): 复制前的公网检查, 正在验证 / 可达 / 不通 + 原因。 */
@Composable
private fun ReachLine(r: Reach) {
    val c = Aioa.colors
    when (r) {
        Reach.Checking -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Spinner(14.dp)
            Text(REACH_CHECKING, c.textSecondary, 12)
        }
        is Reach.Ok -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon("circle-check", c.success, 14.dp)
            Text(reachOk(r.ms), c.success, 12)
        }
        is Reach.Bad -> KitNotice("${r.detail}。$REACH_FIX", KitTone.Danger, title = REACH_BAD)
    }
}

/** 一个工作区: 名称, 目录, 在线数, home 标签 (关联了哪个 home 库 / 自己是 home 库); 点一下展开它的令牌。 */
@Composable
private fun WsRow(w: HxoaWs, all: List<HxoaWs>, selected: Boolean, onClick: () -> Unit) {
    val tag = homeTag(w, all)
    KitRow(
        w.name.ifEmpty { w.path }, w.path,
        value = "${w.online} 在线", valueTone = if (w.online > 0) KitTone.Success else KitTone.Muted,
        tags = listOfNotNull(tag?.let { KitTag(it, if (isHomeLib(w, all)) KitTone.Muted else KitTone.Primary) }),
        open = selected, onClick = onClick,
    )
}

/** 一个连接令牌: 在线状态; 行尾常显 取连接提示 / 删除 (先确认)。 */
@Composable
private fun TokenRow(t: HxoaToken, busy: String, onCopy: () -> Unit, onDrop: () -> Unit) {
    val c = Aioa.colors
    KitRow(
        t.label, listOfNotNull("自动配对".takeIf { t.auto }, "带 home 库".takeIf { t.home != null }).joinToString(" · "),
        status = if (t.online) "在线" else t.lastSeen?.let { "上次 $it" } ?: "未连过", statusColor = if (t.online) c.success else null,
        lead = { GlassGlyph("key-round", if (t.online) c.success else c.textSecondary) },
        end = {
            HxButton("", onCopy, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "copy", enabled = busy.isEmpty(), loading = busy == t.id)
            HxButton("", onDrop, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "trash-2", enabled = busy.isEmpty())
        },
    )
}
