package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.proto.ChatWorkspace
import com.hengxin.aioa.proto.ManualPaste
import com.hengxin.aioa.proto.MappedAgent
import com.hengxin.aioa.proto.Workspace

// 群信息 "工作区" 段的画法 (#612 P6, 设计 docs/design/workspace-mapping.md 第 10 节): App 的 WorkspaceSection 管取数, 刷新与确认, 这里只按 WorkspaceShow 排版; :ui 的截图测试编这个文件
const val POINT_GROUP_WORKSPACE = "ui.group.workspace"
const val POINT_WORKSPACE_AGENT_ACTIONS = "ui.group.workspace.agent.actions"
private val FACE = 40.dp
private const val LOADING_ROWS = 2
// 同 KitRow 的内边距: 左右 16, 图标块 40 + 间距 12; 动作行不跟着行变淡, 自己按这个缩进
private val PAD_H = 16.dp
private val ACTIONS_START = PAD_H + META_LEAD + 12.dp
private const val ALL_LINES = 4

/** Hark 这类手动产品重置后要贴的初始化提示: name 是谁, gen 是新一轮。 */
data class WsManual(val name: String, val gen: Int, val paste: ManualPaste)

/**
 * 此刻的样子: ws 为 null 是还在读; place 是继承来源的名字; wsLabel / connLabel 是映射主人读到的真名 (别人为 null, 用服务端给的 wsName 或短 id);
 * acts 是我能吊销 / 重置的 tok (映射主人或颁发人); pending 是吊销时 hxoa 离线, 代码权限待收回的; manual 是刚重置的手动产品。
 */
data class WorkspaceShow(
    val ws: ChatWorkspace? = null,
    val error: String? = null,
    val place: String? = null,
    val wsLabel: String? = null,
    val connLabel: String? = null,
    val acts: Set<String> = emptySet(),
    val pending: List<MappedAgent> = emptyList(),
    val manual: WsManual? = null,
    val now: Long = 0,
)

private fun stateTone(s: String): KitTone = when (s) {
    "working" -> KitTone.Success
    "waiting" -> KitTone.Warning
    else -> KitTone.Muted
}

/** 一行一个状态标签: 会话要处理时黄色写会话, 否则按 Agent 状态上色。 */
private fun chipOf(a: MappedAgent): KitTag {
    val (text, attention) = Workspace.chip(a)
    return if (attention) KitTag(text, KitTone.Warning) else KitTag(text, stateTone(a.state), live = a.state == "working")
}

/** 没有映射 (ws.mapping 为 null) 时整段不画; onMapping 给了 (群管理员) 工作区行点进映射设置。 */
@Composable
fun WorkspaceView(
    s: WorkspaceShow,
    modifier: Modifier = Modifier,
    onRetry: () -> Unit = {},
    onMapping: (() -> Unit)? = null,
    onRevoke: (MappedAgent) -> Unit = {},
    onReset: (MappedAgent) -> Unit = {},
    onManualDone: () -> Unit = {},
) {
    val ws = s.ws
    if (ws != null && ws.mapping == null) return
    Point(POINT_GROUP_WORKSPACE) {
        Column(modifier.fillMaxWidth()) {
            val agents = ws?.status?.agents.orEmpty()
            // 不带数字: 段名是工作区, 数 Agent 容易看错
            SectionTitle(Workspace.TITLE)
            KitRowGroup {
                // 读取中与出错与行同样的内边距
                val pad = Modifier.padding(horizontal = PAD_H, vertical = 8.dp)
                when {
                    ws == null && s.error != null -> KitError(s.error, pad, title = Workspace.READ_FAIL, onRetry = onRetry)
                    ws == null -> KitLoading(pad, rows = LOADING_ROWS)
                    else -> WorkspaceLines(ws, s, agents, onMapping, onRevoke, onReset)
                }
            }
            s.manual?.let { ManualLine(it, onManualDone) }
        }
    }
}

@Composable
private fun WorkspaceLines(ws: ChatWorkspace, s: WorkspaceShow, agents: List<MappedAgent>, onMapping: (() -> Unit)?, onRevoke: (MappedAgent) -> Unit, onReset: (MappedAgent) -> Unit) {
    val m = ws.mapping ?: return
    val c = Aioa.colors
    val online = ws.status?.online == true && !ws.ownerGone
    val level = ws.level ?: m.level
    // 多个绑定 (#700): 头一行写个数, 下面每个工作区一组 (组头 名字 · 接入, 各自在线), Agent 归到所在的组
    val all = Workspace.groups(ws)
    val groups = all.takeIf { it.size > 1 }
    val off = Workspace.offlineCount(all, online)
    val health = Workspace.healthLabel(off, all.size)
    val tone = if (off <= 0) KitTone.Success else if (off >= maxOf(all.size, 1)) KitTone.Muted else KitTone.Warning
    KitRow(
        if (groups != null) Workspace.bindsLabel(m) ?: Workspace.TITLE else s.wsLabel ?: ws.wsName ?: Workspace.fallbackName(m.ws),
        listOfNotNull(Workspace.inherit(level, s.place), if (groups != null) null else s.connLabel).joinToString(" · "),
        lead = { GlassGlyph("folder") },
        // 建映射的人走了是读不到, 不是 hxoad 离线
        tags = listOf(if (ws.ownerGone) KitTag(Workspace.UNKNOWN, KitTone.Muted) else KitTag(health, tone)),
        end = onMapping?.let { { MetaChevron() } },
        onClick = onMapping,
    )
    if (ws.ownerGone) KitRow(Workspace.OWNER_GONE, Workspace.ownerGoneSub(level), subLines = 2, lead = { GlassGlyph("user", c.warning) })
    if (agents.isEmpty() && s.pending.isEmpty() && !ws.ownerGone) KitRow(Workspace.EMPTY, Workspace.EMPTY_SUB, subLines = 2, lead = { GlassGlyph("agent") })
    // hxoad 离线 (或建映射的人已走) 时行上是离线前的样子, 不是实时的
    if (groups == null) agents.forEach { a -> AgentLine(a, a.tok in s.acts, s.now, !online, s.connLabel, onRevoke, onReset) }
    else if (agents.isNotEmpty()) groups.forEach { g ->
        val on = online && g.bind.online
        KitRow(
            Workspace.bindTitle(g.bind), Workspace.groupSub(g), lead = { GlassGlyph("folder") },
            tags = listOf(if (on) KitTag(Workspace.ONLINE, KitTone.Success) else KitTag(Workspace.OFFLINE, KitTone.Muted)),
        )
        g.agents.forEach { a -> AgentLine(a, a.tok in s.acts, s.now, !on, g.bind.host, onRevoke, onReset) }
    }
    s.pending.forEach { a ->
        KitRow(a.name, Workspace.pendingSub(s.connLabel), dim = true, subLines = 2, lead = { KitAvatar(a.tok, FACE, Face.Agent(null)) }, tags = listOf(KitTag(Workspace.PENDING_TAG, KitTone.Warning)))
    }
}

/**
 * 一个 Agent: 标题是名字, 次行每段一行不省略 (Hark 标注, 离线前状态, 进度, 分支与第几轮), 右侧一个状态标签 + 多久前。
 * stale (工作区离线): 行变淡, 不出实时标签与时间, 重置会话停用并写原因; 已结束的也变淡。动作行不跟着变淡, 吊销照常可点。
 */
@Composable
private fun AgentLine(a: MappedAgent, act: Boolean, now: Long, stale: Boolean, conn: String?, onRevoke: (MappedAgent) -> Unit, onReset: (MappedAgent) -> Unit) {
    val ended = a.state == "ended"
    Column(Modifier.fillMaxWidth()) {
        KitRow(
            a.name, Workspace.agentLines(a, stale, now).joinToString("\n"), status = if (stale) "" else Workspace.ago(a.last, now),
            dim = ended || stale, tags = if (stale) emptyList() else listOf(chipOf(a)), subLines = ALL_LINES,
            lead = { KitAvatar(a.tok, FACE, Face.Agent(null)) },
        )
        if (act) Point(POINT_WORKSPACE_AGENT_ACTIONS) {
            Column(Modifier.fillMaxWidth().padding(start = ACTIONS_START, end = PAD_H, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (a.grant != null && !ended) HxButton(Workspace.RESET, { onReset(a) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "rotate-cw", enabled = !stale)
                    HxButton(Workspace.REVOKE, { onRevoke(a) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "ban")
                }
                if (stale && a.grant != null && !ended) Paragraph(Workspace.resetOff(conn), Aioa.colors.textSecondary, 12)
            }
        }
    }
}

/** 手动产品重置后: 一行说贴到哪, 下面整段初始化提示可复制。 */
@Composable
private fun ManualLine(m: WsManual, onDone: () -> Unit) {
    KitRowGroup(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        KitRow(m.paste.line, "${m.name} · 第 ${m.gen} 轮", lead = { GlassGlyph("message-square-plus") }, below = {
            KitCopy(m.paste.text, field = true, multiline = true)
            HxButton("知道了", onDone, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        })
    }
}
