package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text

// 云 Agent "本机工作区" 浮层的画法 (#187 #626, 对照 Web HxoaLink.tsx): 无状态, 状态与网络在 App 的 cloudagent/CaHxoa.kt; :ui 截图测试也编这个文件, 截的就是真浮层 (#630)

// 公网检查的文案与超时, 同协议 plugin-hxoa.ts HXOA_REACH_TEXT / HXOA_REACH_TIMEOUT_MS
const val HXOA_REACH_TIMEOUT_MS = 8000
object HxoaReachText {
    const val CHECKING = "正在从这台设备验证公网地址能连进来"
    const val BAD = "公网现在连不上, 粘贴给 AI 也连不进来"
    const val FIX = "先在 hxoa 面板的 公网访问 页修好, 或换一种穿透方式, 再复制"
    const val NO_URL = "这台 hxoa 还没有公网地址"
    const val TIMEOUT = "连接超时"
    const val COPY = "复制"
    const val COPY_ANYWAY = "仍然复制"
    // 放进输入框同样是把提示交给 AI, 不通时一样写 "仍然" (#630)
    const val PUT = "放进输入框"
    const val PUT_ANYWAY = "仍然放进输入框"
    fun ok(ms: Long) = "公网可达 ($ms ms), AI 能用它连进来"
}
// 删连接令牌先确认 (同协议 hxoaDropTitle / HXOA_DROP_NOTE)
const val HXOA_DROP_NOTE = "用这个令牌连着的 Agent 会立刻断开, 不能恢复。"
fun hxoaDropTitle(label: String) = "删除令牌 $label?"
const val HXOA_LOAD_FAIL = "读不到这台 hxoa 的工作区"
const val HXOA_LOAD_FIX = "确认本机 hxoad 在运行, 再点重试"
const val HXOA_LABEL_MAX = 32
val HXOA_LABEL_RE = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")

/** 复制连接提示前的公网检查: 正在验证 / 可达 (毫秒) / 不通 (原因)。 */
sealed interface HxoaReach {
    object Checking : HxoaReach
    data class Ok(val ms: Long) : HxoaReach
    data class Bad(val detail: String) : HxoaReach
}

/** 浮层此刻的样子: conns 是在线的 hxoa 接入, state 是选中那台的工作区 (null 且 loadErr 空 = 在读), ws 是展开的工作区, prompt 非空时下面出连接提示与公网检查 reach。 */
data class HxoaSheetView(
    val conns: List<HxoaConn>,
    val conn: String = conns.firstOrNull()?.id.orEmpty(),
    val state: HxoaState? = null,
    val loadErr: String? = null,
    val ws: String? = null,
    val label: String = "",
    val busy: String = "",
    val prompt: String = "",
    val reach: HxoaReach? = null,
)

/**
 * 浮层内容 (Sheet 里那一列): 接入切换, 工作区一列 (项目与 home 库分开), 展开的工作区的 home 库行 (homeRow, App 给可改的那行) 与令牌,
 * 新建令牌, 连接提示 (先验公网; 不通时复制与放进输入框都写 仍然...); 令牌行尾常显 看连接提示 / 删除 (删除由调用方先确认)。
 */
@Composable
fun ColumnScope.HxoaSheetBody(
    v: HxoaSheetView,
    onConn: (String) -> Unit = {},
    onRetry: () -> Unit = {},
    onPick: (HxoaWs) -> Unit = {},
    onLabel: (String) -> Unit = {},
    onMake: () -> Unit = {},
    onOpenPrompt: (HxoaToken) -> Unit = {},
    onDrop: (HxoaToken) -> Unit = {},
    onPrompt: (String) -> Unit = {},
    write: ((String) -> Unit)? = null,
    homeRow: @Composable (HxoaWs, HxoaState) -> Unit = { _, _ -> },
) {
    val c = Aioa.colors
    val state = v.state
    val cur = state?.workspaces?.firstOrNull { it.id == v.ws }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("连接本机工作区", c.text, 17, Modifier.weight(1f), weight = FontWeight.SemiBold)
        state?.tunnel?.let { SoftTag("隧道 $it", if (it.contains("up") || it.contains("ok")) c.success else c.textSecondary) }
    }
    if (v.conns.size > 1) KitChips(v.conns, { it.id == v.conn }, { it.name }, { onConn(it.id) })
    when {
        state == null && v.loadErr != null -> KitError("${v.loadErr}; $HXOA_LOAD_FIX", title = HXOA_LOAD_FAIL, onRetry = onRetry)
        state == null -> KitLoading(rows = 2)
        state.workspaces.isEmpty() -> KitQuiet("这台 hxoa 还没有工作区", icon = "folder")
        // 工作区排成一列, 项目与 home 库分开 (同 hxoa 面板); 收起时就有 home 标签, 不用逐个点开查
        else -> {
            val all = state.workspaces
            val (projects, libs) = splitHome(all)
            if (projects.isNotEmpty()) KitRowGroup { projects.forEach { w -> WsRow(w, all, w.id == v.ws) { onPick(w) } } }
            if (libs.isNotEmpty()) HomeSection("home 库") { libs.forEach { w -> WsRow(w, all, w.id == v.ws) { onPick(w) } } }
        }
    }
    if (state != null && cur != null) {
        homeNote(cur, state.workspaces).takeIf { cur.home != null && it.isNotEmpty() }?.let { Text(it, c.textSecondary, 12) }
        ListGroup { homeRow(cur, state) }
    }
    if (cur != null && cur.tokens.isNotEmpty()) KitRowGroup {
        cur.tokens.forEach { t -> TokenRow(t, v.busy, { onOpenPrompt(t) }, { onDrop(t) }) }
    }
    // 读不到工作区时没有地方建令牌, 整行收起 (同 Web)
    if (state != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Field(v.label, { if (it.length <= HXOA_LABEL_MAX) onLabel(it) }, Modifier.weight(1f), placeholder = "身份名")
        HxButton("新建令牌", onMake, size = HxButtonSize.Sm, icon = "plus", enabled = v.busy.isEmpty() && v.ws != null && HXOA_LABEL_RE.matches(v.label), loading = v.busy == "new")
    }
    if (v.prompt.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val bad = v.reach is HxoaReach.Bad
        // 验证中两个按钮先不能点 (同 Web)
        val ready = v.reach !is HxoaReach.Checking
        v.reach?.let { ReachLine(it) }
        Text("连接提示", c.textSecondary, 12)
        KitCopy(v.prompt, field = true, multiline = true, label = if (bad) HxoaReachText.COPY_ANYWAY else HxoaReachText.COPY, write = write, enabled = ready)
        HxButton(if (bad) HxoaReachText.PUT_ANYWAY else HxoaReachText.PUT, { onPrompt(v.prompt) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, enabled = ready)
    }
    Text("工作区, home 库与权限在 我的 → 插件 → 插件页面 的 hxoa 里管理", c.textSecondary, 11)
}

/** 切点 ui.cloudagent.hxoa.prompt (同 Web ReachLine): 复制前的公网检查, 正在验证 / 可达 / 不通 + 原因。 */
@Composable
private fun ReachLine(r: HxoaReach) {
    val c = Aioa.colors
    when (r) {
        HxoaReach.Checking -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Spinner(14.dp)
            Text(HxoaReachText.CHECKING, c.textSecondary, 12)
        }
        is HxoaReach.Ok -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon("circle-check", c.success, 14.dp)
            Text(HxoaReachText.ok(r.ms), c.success, 12)
        }
        is HxoaReach.Bad -> KitNotice("${r.detail}。${HxoaReachText.FIX}", KitTone.Danger, title = HxoaReachText.BAD)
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

/** 一个连接令牌: 在线状态; 行尾常显 看连接提示 (在下方展开并先验公网, 复制在那里点, 所以不用复制图标, #630) / 删除 (先确认)。 */
@Composable
private fun TokenRow(t: HxoaToken, busy: String, onOpen: () -> Unit, onDrop: () -> Unit) {
    val c = Aioa.colors
    KitRow(
        t.label, listOfNotNull("自动配对".takeIf { t.auto }, "带 home 库".takeIf { t.home != null }).joinToString(" · "),
        status = if (t.online) "在线" else t.lastSeen?.let { "上次 $it" } ?: "未连过", statusColor = if (t.online) c.success else null,
        lead = { GlassGlyph("key-round", if (t.online) c.success else c.textSecondary) },
        end = {
            HxButton("", onOpen, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "scroll-text", enabled = busy.isEmpty(), loading = busy == t.id)
            HxButton("", onDrop, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "trash-2", enabled = busy.isEmpty())
        },
    )
}
