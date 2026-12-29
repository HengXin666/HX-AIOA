package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.hxui.KitConfirm
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.proto.CtxPermsEdit
import com.hengxin.aioa.proto.PermsLogRow
import com.hengxin.aioa.ui.groupinfo.CtxPermsData
import com.hengxin.aioa.ui.groupinfo.CtxBotManageData
import com.hengxin.aioa.ui.groupinfo.CtxBotManageView
import kotlinx.coroutines.launch

/**
 * 群资料里我接入的 Agent 的管理弹层 (#641): 接的账号可改 (改目标视为重置会话), 回复归档与回复按信息流展示 (#710) 两个开关乐观更新, 失败回滚;
 * 结束不在这里 (行尾那个按钮). 画法在 pages 的 CtxBotManageView, 这里只接状态与接口.
 */
@Composable
fun CtxBotManage(bot: CtxChatBot, targets: List<ConnectTarget>, featured: com.hengxin.aioa.proto.AgentFeatured = com.hengxin.aioa.proto.AgentFeatured.DEFAULT, onReplace: (() -> Unit)? = null, onClose: () -> Unit, onChanged: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val scope = rememberCoroutineScope()
    var target by remember(bot.id, bot.target) { mutableStateOf(bot.target) }
    var archive by remember(bot.id, bot.archive) { mutableStateOf(bot.archive != false) }
    var feed by remember(bot.id, bot.feed) { mutableStateOf(bot.feed != false) }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<CtxGrantTarget?>(null) }
    var asking by remember { mutableStateOf(false) }
    var resetting by remember { mutableStateOf(false) }
    // 补授工作区 (#1692 #1726): 颁发人, 种类能接工作区 (同协议 AGENT_KIND_CAPS.workspace, 现在只有用户触发的云 Agent, 即 bridged), 有在线的 hxoa 接入时才出
    var wsOpen by remember { mutableStateOf(false) }
    val hxoaOn = com.hengxin.aioa.ui.cloudagent.rememberHxoaConns().isNotEmpty()
    val id = bot.id.removePrefix(Ctx.MENTION_PREFIX)
    // 权限 (#882): 群里的 bot 不带 perms, 打开时从自己颁发的令牌里找; 找不到 (不是颁发人) 不出这一段
    var grant by remember(id) { mutableStateOf<CtxGrant?>(null) }
    var picked by remember(id) { mutableStateOf<List<String>>(emptyList()) }
    var permsLoad by remember(id) { mutableStateOf<String?>(null) }
    var permsLoading by remember(id) { mutableStateOf(bot.issuer.id.isNotEmpty()) }
    fun took(g: CtxGrant) {
        grant = g
        picked = g.perms.map { it.wire }
    }
    LaunchedEffect(id) {
        api.grants().onSuccess { list -> list.firstOrNull { it.id == id }?.let(::took) }.onFailure { permsLoad = it.message ?: CtxPermsEdit.LOAD_FAIL }
        permsLoading = false
    }
    fun savePerms() {
        val g = grant ?: return
        if (!CtxPermsEdit.canSave(picked, g.perms.map { it.wire }, busy)) return
        err = ""
        busy = true
        scope.launch {
            // 400 (不在允许集, 被切点收窄) 照服务端原话提示, 勾选保留让人改
            api.patchPerms(id, picked.mapNotNull { com.hengxin.aioa.proto.CtxPerm.of(it) })
                .onSuccess { took(it); onChanged(); com.hengxin.hxui.kitToast(CtxPermsEdit.SAVED) }
                .onFailure { err = it.message ?: CtxPermsEdit.LOAD_FAIL }
            busy = false
        }
    }
    val g = grant
    val perms = when {
        permsLoading -> CtxPermsData(loading = true)
        permsLoad != null -> CtxPermsData(loadErr = permsLoad)
        g != null -> CtxPermsData(
            allowed = CtxPermsEdit.allowed(g.kind ?: bot.kind, g.perms.map { it.wire }),
            picked = picked,
            saved = g.perms.map { it.wire },
            log = g.permsLog.map { PermsLogRow(if (it.by == bot.issuer.id) bot.issuer.name else it.by, it.at, it.from.map { p -> p.wire }, it.to.map { p -> p.wire }) },
        )
        else -> null
    }
    fun apply(t: CtxGrantTarget?) {
        if (busy) return
        val prev = target
        target = t
        err = ""
        busy = true
        scope.launch {
            api.patchBot(id, t).onSuccess { target = it.target; onChanged() }.onFailure { target = prev; err = it.message ?: "没存上, 已恢复" }
            busy = false
        }
    }
    fun pick(t: CtxGrantTarget?) {
        if (busy) return
        if (t?.gateway == target?.gateway && t?.agentId == target?.agentId) return
        ask = t
        asking = true
    }
    fun flip(on: Boolean) {
        if (busy) return
        archive = on
        err = ""
        busy = true
        scope.launch {
            api.patchBot(id, archive = on).onSuccess { archive = it.archive != false; onChanged() }.onFailure { archive = !on; err = it.message ?: "没存上, 已恢复" }
            busy = false
        }
    }
    fun flipFeed(on: Boolean) {
        if (busy) return
        feed = on
        err = ""
        busy = true
        scope.launch {
            api.patchBotFeed(id, on).onSuccess { feed = it.feed != false; onChanged() }.onFailure { feed = !on; err = it.message ?: "没存上, 已恢复" }
            busy = false
        }
    }
    CtxBotManageView(
        data = CtxBotManageData(
            name = bot.name,
            kindTitle = bot.kind?.title ?: AgentKinds.UNKNOWN,
            issuer = bot.issuer.name,
            cloud = bot.kind?.bridged == true,
            targets = targets,
            target = target,
            archive = archive,
            feed = feed,
            canReset = bot.mode == "bridge" && target?.accountId != null,
            label = bot.label,
        ),
        onRename = if (bot.canEdit) { v ->
            api.patchName(id, v.trim()).getOrThrow()
            onChanged()
        } else null,
        busy = busy,
        err = err,
        onClose = onClose,
        onPick = { pick(it) },
        onFlip = { flip(it) },
        onFeed = { flipFeed(it) },
        onReset = { if (!busy) resetting = true },
        perms = perms,
        onPermToggle = { p -> grant?.let { picked = CtxPermsEdit.toggle(picked, p, CtxPermsEdit.allowed(it.kind ?: bot.kind, it.perms.map { x -> x.wire })) } },
        onPermSave = { savePerms() },
        onWorkspaces = if (g != null && hxoaOn && bot.kind?.bridged == true) { { wsOpen = true } } else null,
        // #711: 接入人换头像, 先上传拿 id 再改令牌; 全群 @ 候选, 消息, 成员栏同一张
        face = com.hengxin.aioa.ui.chat.rememberAgentFace(bot.face),
        // 头像统一 (#2123): 写 avatar-state 的 grant:<令牌 id> 那行 (服务端过渡期回写 ctx_grant.avatar), 与设置 → 头像同一条
        onAvatar = { img ->
            val aid = com.hengxin.aioa.ui.settings.AvatarStore.upload(context, img.bytes).getOrThrow()
            com.hengxin.aioa.ui.settings.AvatarStore.putRef(context, com.hengxin.aioa.proto.AvatarModel.grant(id), com.hengxin.aioa.proto.AvatarRef.Photo(aid))?.let { throw IllegalStateException(it) }
            onChanged()
        },
        onUnface = (bot.face.avatar ?: (bot.face.shown as? com.hengxin.aioa.proto.AvatarShown.Img)?.id)?.let {
            {
                busy = true
                scope.launch {
                    com.hengxin.aioa.ui.settings.resetAvatar(context, com.hengxin.aioa.proto.AvatarModel.grant(id))?.let { err = it } ?: onChanged()
                    busy = false
                }
            }
        },
        onReplace = onReplace?.takeIf { bot.target != null },
    )
    if (wsOpen) com.hengxin.aioa.ui.cloudagent.HxoaGrantSheet(id, bot.name) { wsOpen = false }
    // 桥接 Agent 重置 (#811): 确认后转圈等服务端新开对话发接入语, 失败原因留在框里可重试
    KitConfirm(
        resetting,
        AgentKinds.bridgeResetTitle(bot.name),
        {
            val g = api.reset(id).getOrThrow()
            target = g.target
            onChanged()
            com.hengxin.hxui.kitToast(AgentKinds.BRIDGE_RESET_DONE)
        },
        { resetting = false },
        action = AgentKinds.BRIDGE_RESET,
        description = AgentKinds.BRIDGE_RESET_DESC,
    )
    if (asking) {
        KitConfirm(
            true,
            "重置 ${bot.name} 的会话?",
            {
                asking = false
                apply(ask)
            },
            { asking = false },
            action = "重置",
            description = "改目标会重置它的会话; 旧对话保留, 不再继续。",
            danger = true,
        )
    }
}
