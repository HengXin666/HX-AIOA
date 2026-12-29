package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import kotlinx.coroutines.delay
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitRow
import com.hengxin.aioa.proto.AgentGroups
import com.hengxin.aioa.proto.AgentLine
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectAgent
import com.hengxin.aioa.proto.ConnectGateway
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxPollAgent
import com.hengxin.aioa.proto.CtxRoomBots
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.quotaLabel
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.ui.groupinfo.AgentJoins
import com.hengxin.aioa.ui.groupinfo.GiSection

private val FACE = 40.dp

/** 网关 / Agent 名字表 (#641), 键是 "网关/AgentId": 群资料行, 管理弹层与点头像进的管理弹层 (#1252) 共用; need 为假或读不到是空表。 */
@Composable
fun rememberConnectTargets(need: Boolean, key: Any? = null): Map<String, ConnectTarget> {
    val context = LocalContext.current
    val targets by produceState<Map<String, ConnectTarget>>(emptyMap(), key, need) {
        value = emptyMap()
        if (!need) return@produceState
        val ca = CloudAgentApi(context.applicationContext)
        val gws = runCatching { ca.gateways() }.getOrElse { emptyList() }
        value = ConnectWs.targetsOf(
            gws.map { g ->
                ConnectGateway(g.id, g.name, ca.workspaceAgents(g.id).getOrElse { emptyList() }.map { a ->
                    val quota = a.accountId?.let { id -> runCatching { ca.quota(g.id, id) }.getOrNull() }
                    ConnectAgent(a.id, a.name, a.accountId, a.status, quota.quotaLabel(), a.accountName, a.accountEmail, face = a.face)
                })
            },
        ).associateBy { it.value }
    }
    return targets
}

/**
 * 群资料里群里的 Agent (同 Web AgentsPage, #399 #534 #591): 定时巡群的行 (群主 polls 个, 成员按服务端的只读名单 #601, 都由 pollRows 画) 在前, 外接令牌的本地 Agent 与用户触发的云 Agent 按种类写在后, 我接入的可以就地结束 (吊销);
 * 群主关了外接读取时外接的不列, 写一行说明。key 变了 (群资料更新), 结束了一个, 或有 Agent 刚接入就重拉。
 */
private const val RECONNECT = "重新接入"
private const val RECONNECT_NO_WS = "已重新接入, 但没带上工作区, 不会被派活"
// 报到帧后等服务端推在读 (#1913) 的时长, 同 Web
private const val PUSH_WAIT_MS = 1_500L

@Composable
// heard / busy: 本群在听与在干活的 id (presence), 行尾状态胶囊与额度同成员栏 (#877 盲审)
fun GroupAgentsSection(group: String, off: Boolean, key: Any?, polls: Int = 0, onFace: ((String, String) -> Unit)? = null, heard: Set<String> = emptySet(), busy: Set<String> = emptySet(), pollRows: @Composable (List<CtxPollAgent>) -> Unit = {}) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    var ended by remember { mutableIntStateOf(0) }
    var ending by remember { mutableStateOf<CtxChatBot?>(null) }
    // 取消重开 (#1821, 同 Web 行菜单 取消并重新接入): 我经网关接进来的才有
    var redoing by remember { mutableStateOf<CtxChatBot?>(null) }
    var managing by remember { mutableStateOf<CtxChatBot?>(null) }
    // 替换为… (#2153): 管理弹层里点替换, 关掉管理再开替换弹窗
    var replacing by remember { mutableStateOf<CtxChatBot?>(null) }
    var changed by remember { mutableIntStateOf(0) }
    var folded by remember { mutableStateOf(emptySet<String>()) }
    var room by remember(group) { mutableStateOf<CtxRoomBots?>(null) }
    LaunchedEffect(group, off, key, ended, changed) { room = api.room(group).getOrNull() }
    // 服务端推了在读 (#1913 派活, 报到, 收回): 就地换, 不重读
    val pushed = CtxBotsPush.versionOf(group)
    LaunchedEffect(group, pushed) { if (pushed > 0) CtxBotsPush.of(group)?.let { room = it } }
    // 有 Agent 刚接入: 新服务端随后推 ctx_bots, 等一小会没推来 (旧服务端) 再重读; 别的群接入的不动本群
    val joinedAt = remember(group) { AgentJoins.version }
    LaunchedEffect(group, AgentJoins.version) {
        val f = AgentJoins.last
        if (AgentJoins.version == joinedAt || f == null || (f.channel.isNotEmpty() && f.channel != group)) return@LaunchedEffect
        val was = CtxBotsPush.versionOf(group)
        delay(PUSH_WAIT_MS)
        if (CtxBotsPush.versionOf(group) == was) room = api.room(group).getOrNull()
    }
    val list = if (off) emptyList() else room?.bots.orEmpty()
    // 群资料行与 "接的账号" 共用同一张网关 / Agent 名字表 (#641): 有行接了账号才读, 读不到就省略
    val needTargets = managing != null || list.any { it.target != null }
    val targets = rememberConnectTargets(needTargets, group)
    val targetNameOf = { t: CtxChatBot ->
        t.target?.let { x -> targets["${x.gateway}/${x.agentId}"]?.let { "${it.gatewayName} / ${it.label}" } ?: "${x.gateway} / ${x.agentId}" }
    }
    // 群主有完整资料 (polls 个); 成员按服务端给的只读名单列 (#601)
    val shared = if (polls > 0) emptyList() else room?.polls.orEmpty()
    val n = polls + shared.size
    // 行尾一个状态胶囊 (工作中 / 在线 · 待命 / 离线 / 未接入) 与一行额度, 同成员栏 (railAgents / rememberRailQuota)
    val states = room?.let { r -> railAgents(r, heard, busy, me = Me.uid) }.orEmpty().associateBy { it.id }
    val quota = com.hengxin.aioa.ui.chat.rememberRailQuota(list, busy)
    GiSection(AgentKinds.BOTS_TITLE, count = n + list.size) {
        // 自助接入的按分组折叠 (#877, 切点 ui.chat.agents.group, core 是协议 agentGroups): 有分组时没分组的 (含定时巡群) 收进最后一组 "未分组 (N)", 组头次级色小一号
        val grouped = AgentGroups.of(list, outside = n) { it.group }
        val botRow: @Composable (CtxChatBot, String) -> Unit = { b, more ->
            val mine = b.issuer.id == Me.uid
            val r = states[b.id]
            // 次行 (切点 ui.chat.agents.line): 接入人 · 类型 · 触发方式, 再接组头没写的分组段, 接的账号, 离线原因
            val sub = listOfNotNull(r?.sub, more.ifEmpty { null }, targetNameOf(b), r?.why).joinToString(AgentLine.SEP)
            KitRow(
                b.name, com.hengxin.aioa.ui.chat.keepWords(sub), subLines = 2,
                tags = listOf(com.hengxin.aioa.ui.chat.railStateTag(r?.state ?: if (b.joined) com.hengxin.aioa.proto.RailState.OFFLINE else com.hengxin.aioa.proto.RailState.NOT_JOINED)),
                facts = quota(b).take(AgentLine.QUOTA_LINES),
                lead = { com.hengxin.aioa.ui.chat.AgentFaceAvatar(b.id, b.face, FACE) },
                end = if (mine) ({
                    androidx.compose.foundation.layout.Row(horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp)) {
                        if (b.target != null) HxButton(RECONNECT, { redoing = b }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
                        HxButton("结束", { ending = b }, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm)
                    }
                }) else null,
                onClick = if (mine) ({ managing = b }) else null,
                // 切点 ui.agent.face (#745 #747, 同 Web 群资料行右键): 群主长按 改名与头像, 存服务端发送者资料
                onLong = onFace?.let { f -> { f(com.hengxin.aioa.proto.Ctx.sourceId(b.id), b.name) } },
            )
        }
        if (grouped.groups.isEmpty()) pollRows(shared)
        if (off) KitRow(AgentKinds.CTX_OFF_NOTE, lead = { GlassGlyph(CTX_ICON) })
        else if (n == 0 && list.isEmpty()) KitRow(AgentKinds.BOTS_EMPTY, lead = { GlassGlyph(CTX_ICON) })
        grouped.groups.forEach { g ->
            val open = g.key !in folded
            com.hengxin.aioa.ui.chat.AgentGroupHeadRow(g.head, open) { folded = if (open) folded + g.key else folded - g.key }
            if (open && g.rest) pollRows(shared)
            if (open) g.items.forEach { botRow(it, g.more) }
        }
        grouped.rest.forEach { botRow(it, "") }
    }
    ending?.let { b ->
        KitConfirm(true, "结束 ${b.name}?", {
            api.revoke(b.id.removePrefix(Ctx.MENTION_PREFIX)).getOrThrow()
            ended++
        }, { ending = null }, description = "它马上读不到这个群, 也发不了消息", action = "结束", danger = true)
    }
    redoing?.let { b ->
        KitConfirm(true, "$RECONNECT ${b.name}?", {
            val (_, ws) = api.reconnect(b.id.removePrefix(Ctx.MENTION_PREFIX)).getOrThrow()
            ended++
            // 同 Web (#27878, 协议 WS_RECONNECT_NO_WS): 没带上工作区当场说, 不当成已修好
            if (!ws) error("${b.name} $RECONNECT_NO_WS")
        }, { redoing = null }, description = "收回它现在的令牌, 同一个 Agent 按原范围, 原名字带工作区重新接, 接入说明直送它本人; 议题开着, 在跑也照样重开", action = RECONNECT)
    }
    // 改完 (如换头像, #711) 用重读后的那一行, 弹层里跟着换
    managing?.let { m ->
        CtxBotManage(
            list.firstOrNull { it.id == m.id } ?: m,
            targets.values.toList(),
            featured = room?.featured ?: com.hengxin.aioa.proto.AgentFeatured.DEFAULT,
            onReplace = { managing = null; replacing = list.firstOrNull { it.id == m.id } ?: m },
            onClose = { managing = null },
            onChanged = { changed++ },
        )
    }
    replacing?.let { m ->
        AgentReplaceSheet(
            list.firstOrNull { it.id == m.id } ?: m,
            targets.values.toList(),
            featured = room?.featured ?: com.hengxin.aioa.proto.AgentFeatured.DEFAULT,
            onClose = { replacing = null },
            onChanged = { changed++ },
        )
    }
}
