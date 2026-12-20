package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.proto.AgentGroups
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

/** 分组组头 (#877, 同 Web AgentList headRow): 项目 · 用途 · 账号 (N), 行尾上下箭头 (KitRow open), 点了折叠 / 展开。 */
@Composable
internal fun AgentGroupHead(head: String, open: Boolean, onToggle: () -> Unit) {
    KitRow(head, open = open, onClick = onToggle)
}

/**
 * 群资料里群里的 Agent (同 Web AgentsPage, #399 #534 #591): 定时巡群的行 (群主 polls 个, 成员按服务端的只读名单 #601, 都由 pollRows 画) 在前, 外接令牌的本地 Agent 与用户触发的云 Agent 按种类写在后, 我接入的可以就地结束 (吊销);
 * 群主关了外接读取时外接的不列, 写一行说明。key 变了 (群资料更新), 结束了一个, 或有 Agent 刚接入就重拉。
 */
@Composable
fun GroupAgentsSection(group: String, off: Boolean, key: Any?, polls: Int = 0, onFace: ((String, String) -> Unit)? = null, pollRows: @Composable (List<CtxPollAgent>) -> Unit = {}) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    var ended by remember { mutableIntStateOf(0) }
    var ending by remember { mutableStateOf<CtxChatBot?>(null) }
    var managing by remember { mutableStateOf<CtxChatBot?>(null) }
    var changed by remember { mutableIntStateOf(0) }
    var folded by remember { mutableStateOf(emptySet<String>()) }
    val room by produceState<CtxRoomBots?>(null, group, off, key, ended, changed, AgentJoins.version) {
        value = api.room(group).getOrNull()
    }
    val list = if (off) emptyList() else room?.bots.orEmpty()
    // 群资料行与 "接的账号" 共用同一张网关 / Agent 名字表 (#641): 有行接了账号才读, 读不到就省略
    val needTargets = managing != null || list.any { it.target != null }
    val targets by produceState<Map<String, ConnectTarget>>(emptyMap(), group, needTargets) {
        value = emptyMap()
        if (!needTargets) return@produceState
        val ca = CloudAgentApi(context.applicationContext)
        val gws = runCatching { ca.gateways() }.getOrElse { emptyList() }
        value = ConnectWs.targetsOf(
            gws.map { g ->
                ConnectGateway(g.id, g.name, ca.workspaceAgents(g.id).getOrElse { emptyList() }.map { a ->
                    val quota = a.accountId?.let { id -> runCatching { ca.quota(g.id, id) }.getOrNull() }
                    ConnectAgent(a.id, a.name, a.accountId, a.status, quota.quotaLabel(), a.accountName, a.accountEmail)
                })
            },
        ).associateBy { it.value }
    }
    val targetNameOf = { t: CtxChatBot ->
        t.target?.let { x -> targets["${x.gateway}/${x.agentId}"]?.let { "${it.gatewayName} / ${it.label}" } ?: "${x.gateway} / ${x.agentId}" }
    }
    // 群主有完整资料 (polls 个); 成员按服务端给的只读名单列 (#601)
    val shared = if (polls > 0) emptyList() else room?.polls.orEmpty()
    val n = polls + shared.size
    GiSection(AgentKinds.BOTS_TITLE, count = n + list.size) {
        pollRows(shared)
        if (off) KitRow(AgentKinds.CTX_OFF_NOTE, lead = { GlassGlyph(CTX_ICON) })
        else if (n == 0 && list.isEmpty()) KitRow(AgentKinds.BOTS_EMPTY, lead = { GlassGlyph(CTX_ICON) })
        // 自助接入的按分组折叠 (#877, 切点 ui.chat.agents.group, core 是协议 agentGroups): 组头在前, 点一下收起; 没分组的在后不加组头
        val grouped = AgentGroups.of(list) { it.group }
        val botRow: @Composable (CtxChatBot) -> Unit = { b ->
            val mine = b.issuer.id == Me.uid
            KitRow(
                b.name, AgentKinds.railSub(b.kind, b.issuer.name) + targetNameOf(b)?.let { " · $it" }.orEmpty(),
                tags = listOf(KitTag(AgentKinds.railTag(b.joined, b.canMention, b.mode))),
                lead = { com.hengxin.aioa.ui.chat.AgentFaceAvatar(b.id, b.face, FACE) },
                end = if (mine) ({ HxButton("结束", { ending = b }, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm) }) else null,
                onClick = if (mine) ({ managing = b }) else null,
                // 切点 ui.agent.face (#745 #747, 同 Web 群资料行右键): 群主长按 改名与头像, 存服务端发送者资料
                onLong = onFace?.let { f -> { f(com.hengxin.aioa.proto.Ctx.sourceId(b.id), b.name) } },
            )
        }
        grouped.groups.forEach { g ->
            val open = g.key !in folded
            AgentGroupHead(g.head, open) { folded = if (open) folded + g.key else folded - g.key }
            if (open) g.items.forEach { botRow(it) }
        }
        grouped.rest.forEach { botRow(it) }
    }
    ending?.let { b ->
        KitConfirm(true, "结束 ${b.name}?", {
            api.revoke(b.id.removePrefix(Ctx.MENTION_PREFIX)).getOrThrow()
            ended++
        }, { ending = null }, description = "它马上读不到这个群, 也发不了消息", action = "结束", danger = true)
    }
    // 改完 (如换头像, #711) 用重读后的那一行, 弹层里跟着换
    managing?.let { m ->
        CtxBotManage(list.firstOrNull { it.id == m.id } ?: m, targets.values.toList(), onClose = { managing = null }, onChanged = { changed++ })
    }
}
