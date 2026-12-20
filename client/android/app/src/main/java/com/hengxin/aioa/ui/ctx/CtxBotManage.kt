package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.ui.groupinfo.CtxBotManageData
import com.hengxin.aioa.ui.groupinfo.CtxBotManageView
import kotlinx.coroutines.launch

/**
 * 群资料里我接入的 Agent 的管理弹层 (#641): 接的账号可改 (改目标视为重置会话), 回复归档与回复按信息流展示 (#710) 两个开关乐观更新, 失败回滚;
 * 结束不在这里 (行尾那个按钮). 画法在 pages 的 CtxBotManageView, 这里只接状态与接口.
 */
@Composable
fun CtxBotManage(bot: CtxChatBot, targets: List<ConnectTarget>, onClose: () -> Unit, onChanged: () -> Unit) {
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
    val id = bot.id.removePrefix(Ctx.MENTION_PREFIX)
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
            cloud = bot.kind == AgentKind.CLOUD_USER,
            targets = targets,
            target = target,
            archive = archive,
            feed = feed,
            canReset = bot.mode == "bridge" && target?.accountId != null,
        ),
        busy = busy,
        err = err,
        onClose = onClose,
        onPick = { pick(it) },
        onFlip = { flip(it) },
        onFeed = { flipFeed(it) },
        onReset = { if (!busy) resetting = true },
        // #711: 接入人换头像, 先上传拿 id 再改令牌; 全群 @ 候选, 消息, 成员栏同一张
        face = com.hengxin.aioa.ui.chat.rememberAgentFace(bot.face),
        onAvatar = { img ->
            val aid = com.hengxin.aioa.ui.chat.Avatars.upload(context, img.bytes).getOrThrow()
            com.hengxin.aioa.ui.chat.Avatars.put(context, aid, img.bytes)
            api.patchAvatar(id, aid).getOrThrow()
            onChanged()
        },
        onUnface = bot.face.avatar?.let {
            {
                busy = true
                scope.launch {
                    api.patchAvatar(id, null).onSuccess { onChanged() }.onFailure { err = it.message ?: "没存上" }
                    busy = false
                }
            }
        },
    )
    // 桥接 Agent 重置 (#811): 确认后转圈等服务端新开对话发接入语, 失败原因留在框里可重试
    KitConfirm(
        resetting,
        AgentKinds.bridgeResetTitle(bot.name),
        {
            val g = api.reset(id).getOrThrow()
            target = g.target
            onChanged()
            com.hengxin.aioa.kit.kitToast(AgentKinds.BRIDGE_RESET_DONE)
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
