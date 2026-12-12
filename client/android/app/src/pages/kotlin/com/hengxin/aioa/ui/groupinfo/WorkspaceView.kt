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
import com.hengxin.aioa.kit.MetaChevron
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

private fun sessionTone(s: String?): KitTone = if (s == "ready") KitTone.Muted else KitTone.Warning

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
            SectionTitle(Workspace.TITLE, agents.size)
            KitRowGroup {
                when {
                    ws == null && s.error != null -> KitError(s.error, title = Workspace.READ_FAIL, onRetry = onRetry)
                    ws == null -> KitLoading(rows = LOADING_ROWS)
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
    KitRow(
        s.wsLabel ?: ws.wsName ?: Workspace.shortId(m.ws),
        listOfNotNull(Workspace.inherit(level, s.place), s.connLabel).joinToString(" · "),
        lead = { GlassGlyph("folder") },
        tags = listOf(if (online) KitTag(Workspace.ONLINE, KitTone.Success) else KitTag(Workspace.OFFLINE, KitTone.Muted)),
        end = onMapping?.let { { MetaChevron() } },
        onClick = onMapping,
    )
    if (ws.ownerGone) KitRow(Workspace.OWNER_GONE, Workspace.OWNER_GONE_SUB, subLines = 2, lead = { GlassGlyph("user", c.warning) })
    if (agents.isEmpty() && s.pending.isEmpty() && !ws.ownerGone) KitRow(Workspace.EMPTY, subLines = 2, lead = { GlassGlyph("agent") })
    agents.forEach { a -> AgentLine(a, a.tok in s.acts, s.now, onRevoke, onReset) }
    s.pending.forEach { a ->
        KitRow(a.name, Workspace.PENDING_SUB, dim = true, subLines = 2, lead = { KitAvatar(a.tok, FACE, Face.Agent(null)) }, tags = listOf(KitTag(Workspace.PENDING_TAG, KitTone.Warning)))
    }
}

@Composable
private fun AgentLine(a: MappedAgent, act: Boolean, now: Long, onRevoke: (MappedAgent) -> Unit, onReset: (MappedAgent) -> Unit) {
    val ended = a.state == "ended"
    val tags = listOfNotNull(
        KitTag(Workspace.stateLabel(a.state), stateTone(a.state), live = a.state == "working"),
        Workspace.sessionLabel(a.session)?.let { KitTag(it, sessionTone(a.session)) },
    )
    KitRow(
        a.name, Workspace.agentSub(a), status = Workspace.ago(a.last, now), dim = ended, tags = tags, subLines = 2,
        lead = { KitAvatar(a.tok, FACE, Face.Agent(null)) },
        below = if (act) ({
            Point(POINT_WORKSPACE_AGENT_ACTIONS) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (a.grant != null && !ended) HxButton(Workspace.RESET, { onReset(a) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "rotate-cw")
                    HxButton(Workspace.REVOKE, { onRevoke(a) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "ban")
                }
            }
        }) else null,
    )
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
