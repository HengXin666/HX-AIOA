package com.hengxin.aioa.ui.cloudagent

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.BubbleActions
import com.hengxin.aioa.ui.ChatThread
import com.hengxin.aioa.ui.ComposerHost
import com.hengxin.aioa.ui.MessageBubble
import com.hengxin.aioa.ui.Pending
import com.hengxin.aioa.ui.Picking
import com.hengxin.aioa.ui.SenderLook
import com.hengxin.aioa.ui.ThreadSource

// 云 Agent 对话页接群聊的消息列表与输入栏 (主人 2026-12-01: 对话页交互和群聊一致, 复用群聊): 这里只做适配。
// 云 Agent 消息 → 群聊消息 (本人 / 对方, seq 按顺序编号); 工具过程, 附件与逐字临时气泡仍是群聊气泡, 只换正文画法并在时间位置标状态。
// 上游 (BotArk) 不支持的两项降级, 与 Web 一致: 引用回复 = 正文前拼引文 "> 原文前 80 字" 换行; 附件上传键置灰并提示
internal const val QUOTE_MAX = 80
internal const val NO_UPLOAD = "云端暂不支持上传"
private const val SID_PREFIX = "cloud-agent:"
private val SPACES = Regex("\\s+")

/** 引用回复的降级: 被引用的原文压成一行取前 80 字, 作为引文前缀拼在正文前。 */
internal fun quoteBody(quoted: String, body: String): String {
    val one = quoted.replace(SPACES, " ").trim()
    if (one.isEmpty()) return body
    var end = minOf(one.length, QUOTE_MAX)
    // 不把一个表情 (代理对) 切成两半
    if (end < one.length && end > 0 && Character.isHighSurrogate(one[end - 1])) end--
    return "> ${one.substring(0, end)}\n\n$body"
}

/** 复制与引用用的纯文本: 有正文用正文, 否则把 Markdown 块拼起来。 */
internal fun plainOf(m: CaMessage): String =
    m.text.ifBlank { m.blocks.filterIsInstance<CaBlock.Md>().joinToString("\n\n") { it.text } }

/** 云 Agent 消息排成群聊消息; ts 缺的沿用上一条 (再没有用 now), 免得被分到 1970 年。 */
internal fun toThread(view: List<CaMessage>, me: String, agent: String, accountId: String, now: Long): List<ServerFrame.Msg> {
    var last = 0L
    return view.filter(::hasBody).mapIndexed { i, m ->
        val ts = m.at.takeIf { it > 0 } ?: last.takeIf { it > 0 } ?: now
        last = ts
        ServerFrame.Msg(
            seq = (i + 1).toLong(), ts = ts, src = if (m.mine) me else agent, text = plainOf(m),
            cid = if (m.mine) m.id else null, mine = m.mine, sid = if (m.mine) null else SID_PREFIX + accountId, id = m.id,
        )
    }
}

/** 本端刚发还没回来的 → 群聊的发送中行 (同样的上滑动画与 "发送中")。 */
internal fun toPending(local: List<CaMessage>): List<Pending> = local.map { Pending(it.id, it.text, it.at, null) }

/** 输入栏背后的云 Agent 会话: 引用降级成引文前缀, 不支持上传, 没有 "正在输入"。 */
internal class CaComposerHost(private val onSend: (String) -> Boolean) : ComposerHost {
    override var replyTo by mutableStateOf<ServerFrame.Msg?>(null)
    override fun clearReply() { replyTo = null }
    override fun send(text: String, mentions: List<String>): Boolean {
        val body = text.trim()
        if (body.isEmpty()) return false
        val ok = onSend(replyTo?.let { quoteBody(it.text, body) } ?: body)
        if (ok) replyTo = null
        return ok
    }
    override fun sendFile(uri: Uri, caption: String) = Unit
    override fun typing() = Unit
}

/** 云 Agent 对话的消息列表: 群聊的 ChatThread + MessageBubble, 正文换成按块画 (工具, 状态, 错误, 附件)。 */
@Composable
internal fun CaThread(
    key: String, view: List<CaMessage>, local: List<CaMessage>, sendTick: Int, account: CaAccount,
    workingId: String?, workingLabel: String, host: CaComposerHost, onInfo: () -> Unit, modifier: Modifier,
    footer: (@Composable () -> Unit)?,
) {
    val shown = view.filter(::hasBody)
    val msgs = toThread(shown, Me.label, account.label, account.id, System.currentTimeMillis())
    val byId = shown.associateBy { it.id }
    // 长按: 复制, 回复 (降级为引文前缀); 转发 / 收藏 / 多选 / 撤回 / 删除 云端都不支持, 不显示
    val actions = BubbleActions(
        onReply = { host.replyTo = it },
        onForward = null,
        onFavorite = null,
        isFavorite = { false },
        digests = emptyList(),
        onDigest = { _, _ -> },
        onJump = {},
        onAvatar = { onInfo() },
        look = { SenderLook() },
        removable = false,
    )
    ChatThread(
        ThreadSource(key, msgs, toPending(local), sendTick, { it.mine }, showSender = true, version = view),
        actions, remember0(key), modifier,
        bubble = { msg, mine, spot, mod ->
            val m = msg.id?.let(byId::get)
            val live = m != null && m.id == workingId
            MessageBubble(msg, mine, spot, actions, mod, status = if (live) workingLabel else null, body = m?.let { cm -> { fg, md -> CaBody(cm, fg, md) } })
        },
        footer = footer,
    )
}

@Composable
private fun remember0(key: String): Picking = androidx.compose.runtime.remember(key) { Picking() }
