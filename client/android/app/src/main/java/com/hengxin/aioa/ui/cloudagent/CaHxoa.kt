package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.hxoa.HXOA_PATH
import com.hengxin.aioa.ui.hxoa.HomePickRow
import com.hengxin.aioa.ui.hxoa.HxoaApi
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaState
import com.hengxin.aioa.ui.hxoa.HxoaToken
import com.hengxin.aioa.ui.hxoa.copyText
import com.hengxin.aioa.ui.hxoa.homeNote
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.aioa.ui.hxoa.parseState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.ui.hxoa.HxoaWs
import com.hengxin.aioa.ui.hxoa.homeTag
import com.hengxin.aioa.ui.hxoa.isHomeLib
import com.hengxin.aioa.ui.hxoa.splitHome

// 与 hxoa 联动 (#187, 对照 Web HxoaLink.tsx): 输入框旁的按钮打开底部浮层, 不往输入框里塞东西。
// 能看工作区与已有令牌 (在线与否), 复制已有令牌的连接提示, 新建令牌, 删令牌; 提示默认复制, 要放进输入框再点一下
// 工作区的 home 库 (hxoa 2.9.0+) 在这里也能看和配 (HomePickRow): 关联后新建令牌的连接提示同时带上 home 库登录
private const val LABEL_MAX = 32
private val LABEL_RE = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")
private const val LABEL_FALLBACK = "cloud-agent"
private const val PROMPT_MAX_DP = 160
private const val TOKENS_MAX_DP = 200

private fun labelOf(name: String): String {
    val s = name.lowercase().replace(Regex("[^a-z0-9._-]+"), "-").trimStart('-', '.', '_').take(LABEL_MAX)
    return if (LABEL_RE.matches(s)) s else LABEL_FALLBACK
}

/** hxoa 插件没启用或没有在线的接入时不显示。 */
@Composable
internal fun HxoaLinkButton(agent: String, onPrompt: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    var conns by remember { mutableStateOf<List<HxoaConn>>(emptyList()) }
    var open by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH)) }
        conns = r.body?.let(::parseConns)?.filter { it.online }.orEmpty()
    }
    if (conns.isEmpty()) return
    HxButton("本机工作区", { open = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "folder")
    if (open) HxoaSheet(conns, agent, { open = false }) { onPrompt(it); open = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HxoaSheet(conns: List<HxoaConn>, agent: String, onClose: () -> Unit, onPrompt: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    val api = remember { HxoaApi(context) }
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var conn by remember { mutableStateOf(conns.first().id) }
    var state by remember { mutableStateOf<HxoaState?>(null) }
    var ws by remember { mutableStateOf<String?>(null) }
    var label by remember { mutableStateOf(labelOf(agent)) }
    var busy by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    suspend fun reload() {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH, conn, "state")) }
        val s = r.body?.let(::parseState)
        state = s
        if (s != null && s.workspaces.none { it.id == ws }) ws = s.workspaces.firstOrNull()?.id
    }
    fun run(key: String, block: suspend () -> Unit) {
        busy = key
        scope.launch {
            runCatching { block() }.onFailure { toastOf(context, it.message) }
            busy = ""
        }
    }
    fun copy(t: HxoaToken) = run(t.id) {
        prompt = api.prompt(conn, t.id)
        copyText(context, prompt)
        toastOf(context, "已复制 ${t.label} 的连接提示")
    }
    fun drop(t: HxoaToken) = run("drop.${t.id}") {
        api.deleteToken(conn, t.id)
        toastOf(context, "已删除令牌 ${t.label}")
        reload()
    }
    fun make() = run("new") {
        prompt = api.addToken(conn, ws ?: return@run, label)
        reload()
    }
    LaunchedEffect(conn) {
        state = null
        prompt = ""
        reload()
    }
    val cur = state?.workspaces?.firstOrNull { it.id == ws }
    ModalBottomSheet(onClose, containerColor = c.popover) {
        Column(Modifier.navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("连接本机工作区", c.text, 16, Modifier.weight(1f), weight = FontWeight.SemiBold)
                state?.tunnel?.let { SoftTag("隧道 $it", if (it.contains("up") || it.contains("ok")) c.success else c.textSecondary) }
            }
            if (conns.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                conns.forEach { h -> Chip(h.name, h.id == conn) { conn = h.id } }
            }
            when {
                state == null -> Text("加载中", c.textSecondary, 13)
                state!!.workspaces.isEmpty() -> Text("这台 hxoa 还没有工作区", c.textSecondary, 13)
                // 工作区排成一列, 项目与 home 库分开 (同 hxoa 面板); 收起时就有 home 标签, 不用逐个点开查
                else -> {
                    val all = state!!.workspaces
                    val (projects, libs) = splitHome(all)
                    val pick = { w: HxoaWs -> ws = if (ws == w.id) null else w.id; prompt = "" }
                    if (projects.isNotEmpty()) KitRowGroup { projects.forEachIndexed { i, w -> WsRow(w, all, w.id == ws, i > 0) { pick(w) } } }
                    if (libs.isNotEmpty()) HomeSection("home 库") { libs.forEachIndexed { i, w -> WsRow(w, all, w.id == ws, i > 0) { pick(w) } } }
                }
            }
            state?.let { st ->
                if (cur != null) {
                    homeNote(cur, st.workspaces).takeIf { cur.home != null && it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12) }
                    ListGroup { HomePickRow(api, conn, cur, st.workspaces, st.server, { scope.launch { reload() } }) }
                }
            }
            if (cur != null && cur.tokens.isNotEmpty()) Column(
                Modifier.fillMaxWidth().heightIn(max = TOKENS_MAX_DP.dp).clip(RoundedCornerShape(10.dp)).background(c.surfaceAlt).verticalScroll(rememberScrollState()).padding(4.dp),
            ) {
                cur.tokens.forEach { t -> TokenRow(t, busy, { copy(t) }, { drop(t) }) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(label, { if (it.length <= LABEL_MAX) label = it }, Modifier.weight(1f), label = { Text("身份名", c.textSecondary, 12) }, singleLine = true)
                HxButton(if (busy == "new") "生成中" else "新建令牌", ::make, size = HxButtonSize.Sm, icon = "plus", enabled = busy.isEmpty() && ws != null && LABEL_RE.matches(label))
            }
            if (prompt.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("连接提示", c.textSecondary, 12)
                Text(prompt, c.text, 13, Modifier.fillMaxWidth().heightIn(max = PROMPT_MAX_DP.dp).clip(RoundedCornerShape(10.dp)).border(1.dp, c.border, RoundedCornerShape(10.dp)).verticalScroll(rememberScrollState()).padding(10.dp), maxLines = Int.MAX_VALUE)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HxButton("复制", { copyText(context, prompt); toastOf(context, "已复制连接提示") }, size = HxButtonSize.Sm, icon = "copy")
                    HxButton("放进输入框", { onPrompt(prompt) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
                }
            }
            Text("工作区, home 库与权限在 我的 → 插件 → 插件页面 的 hxoa 里管理", c.textSecondary, 11)
        }
    }
}

/** 一个工作区: 名称, 目录, 在线数, home 标签 (关联了哪个 home 库 / 自己是 home 库); 点一下展开它的令牌。 */
@Composable
private fun WsRow(w: HxoaWs, all: List<HxoaWs>, selected: Boolean, divider: Boolean, onClick: () -> Unit) {
    val tag = homeTag(w, all)
    KitRow(
        w.name.ifEmpty { w.path }, w.path, divider = divider,
        value = "${w.online} 在线", valueTone = if (w.online > 0) KitTone.Success else KitTone.Muted,
        tags = listOfNotNull(tag?.let { KitTag(it, if (isHomeLib(w, all)) KitTone.Muted else KitTone.Primary) }),
        open = selected, onClick = onClick,
    )
}

@Composable
private fun TokenRow(t: HxoaToken, busy: String, onCopy: () -> Unit, onDrop: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(if (t.online) c.success else c.textSecondary.copy(alpha = 0.4f)))
        Text(t.label, c.text, 13, Modifier.weight(1f), weight = FontWeight.Medium)
        if (t.auto) Text("自动配对", c.textSecondary, 11)
        if (t.home != null) Text("带 home 库", c.textSecondary, 11)
        Text(if (t.online) "在线" else t.lastSeen?.let { "上次 $it" } ?: "未连过", c.textSecondary, 11)
        Box(Modifier.size(36.dp).clip(CircleShape).pressable { if (busy.isEmpty()) onCopy() }, contentAlignment = Alignment.Center) {
            if (busy == t.id) Spinner(14.dp) else Icon("copy", c.textSecondary, 16.dp)
        }
        Box(Modifier.size(36.dp).clip(CircleShape).pressable { if (busy.isEmpty()) onDrop() }, contentAlignment = Alignment.Center) { Icon("trash-2", c.textSecondary, 16.dp) }
    }
}
