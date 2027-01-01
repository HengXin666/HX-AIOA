package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.proto.ChatRules
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.MsgRef
import com.hengxin.aioa.ui.ConvList.Companion.channelOf
import com.hengxin.aioa.ui.chat.ChatDirectory
import com.hengxin.aioa.ui.chat.plainPreview
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

private const val PROGRESS_STEP = 0.02f
// 只发文件时的正文, 通知和列表预览用它; 气泡里有文件卡时不再重复显示
const val FILE_TEXT_PREFIX = "[文件] "

/**
 * 发送 (#528): 乐观上屏的待发, 正在输入, 文字 / 文件 / 转发 / 合并转发
 * 照协议 chat-rules: 交出后 SEND_TIMEOUT_MS (10 秒) 没回显标失败, 重试沿用原 cid (retryCid), 服务端按 cid 去重不会多出一条
 */
class ChatSender(
    private val context: Context,
    private val scope: CoroutineScope,
    private val socketSend: (String) -> Boolean,
    private val directory: ChatDirectory,
    private val room: RoomSession,
) {
    private var typedAt = 0L
    // 各群的待发都在这里, 离开群不清, 回显或超时才变
    val pending = mutableStateListOf<Pending>()
    /** 自己发出一条就加一, 消息列表据此滚到底部 */
    var sendTick by mutableStateOf(0)
        private set

    fun pendingHere(topic: Long? = null): List<Pending> = room.open?.let { k -> pending.filter { it.group == k && it.topic == topic } }.orEmpty()

    /** 服务端回显了同 cid 的消息: 待发那条换成正式的 */
    fun echoed(cid: String?) {
        cid?.let { c -> pending.removeAll { it.cid == c } }
    }

    /** 正在输入: 每 TYPING_THROTTLE_MS 最多报一次; 备忘和关了提示的群不报 */
    fun typing() {
        val key = room.open ?: return
        val now = System.currentTimeMillis()
        if (key == MessageDb.MEMO_GROUP || directory.metas[key]?.hideTyping == true || now - typedAt < Constants.TYPING_THROTTLE_MS) return
        if (socketSend(Frames.typing(key))) typedAt = now
    }

    /** 发到当前群: 本地先显示, 服务端回来同 cid 的消息后替换 */
    fun send(text: String, mentions: List<String> = emptyList(), topic: Long? = null): Boolean {
        val key = room.open ?: return false
        val body = text.trim()
        if (body.isEmpty()) return false
        val cid = UUID.randomUUID().toString()
        val reply = room.replyTo
        val ref = reply?.let { MsgRef(it.seq, it.src, plainPreview(it.text).take(REPLY_EXCERPT)) }
        val ok = socketSend(Frames.send(cid, body, channelOf(key), reply?.seq, mentions = mentions, topic = topic))
        typedAt = 0L
        val now = System.currentTimeMillis()
        pending.add(Pending(cid, key, body, now, ref, failed = !ok, mentions = mentions, sentAt = if (ok) now else 0L, topic = topic))
        if (ok) watchAck()
        sendTick += 1
        if (ok) room.replyTo = null
        return ok
    }

    /** 发文件: 先上传 (显示进度), 传完再发一条带附件的消息; caption 为空时正文写 "[文件] 名字"; 重试沿用原 cid */
    fun sendFile(uri: android.net.Uri, caption: String, retryOf: Pending? = null) {
        val key = retryOf?.group ?: room.open ?: return
        val name = runCatching { com.hengxin.aioa.ui.chat.FileTransfer.describe(context, uri).first }.getOrDefault("文件")
        val text = caption.trim().ifEmpty { "$FILE_TEXT_PREFIX$name" }
        val reply = retryOf?.reply ?: room.replyTo?.let { MsgRef(it.seq, it.src, plainPreview(it.text).take(REPLY_EXCERPT)) }
        val p0 = Pending(retryOf?.cid?.let(ChatRules::retryCid) ?: UUID.randomUUID().toString(), key, text, System.currentTimeMillis(), reply, upload = uri, progress = 0f)
        retryOf?.let { pending.remove(it) }
        pending.add(p0)
        sendTick += 1
        room.replyTo = null
        val update = { next: Pending -> pending.indexOfFirst { it.cid == p0.cid }.takeIf { it >= 0 }?.let { pending[it] = next } }
        scope.launch {
            var last = 0f
            val r = com.hengxin.aioa.ui.chat.FileTransfer.upload(context, uri, channelOf(key)) { f ->
                // 每 2% 刷一次界面就够了
                if (f - last >= PROGRESS_STEP || f >= 1f) {
                    last = f
                    scope.launch { update(p0.copy(progress = f)) }
                }
            }
            r.onSuccess { ref ->
                val ok = socketSend(Frames.send(p0.cid, text, channelOf(key), reply?.seq, file = ref.id))
                update(p0.copy(progress = null, failed = !ok, sentAt = if (ok) System.currentTimeMillis() else 0L))
                if (ok) watchAck()
            }.onFailure { update(p0.copy(progress = null, failed = true, error = it.message)) }
        }
    }

    /** 重发失败的一条: 沿用原 cid (协议 retryCid), 之前那次其实已到服务端时按 cid 去重, 不会多出一条 */
    fun retry(p: Pending) {
        val key = p.group
        if (p.upload != null) return sendFile(p.upload, if (p.text.startsWith(FILE_TEXT_PREFIX)) "" else p.text, p)
        pending.remove(p)
        val cid = ChatRules.retryCid(p.cid)
        val ok = socketSend(Frames.send(cid, p.text, channelOf(key), p.reply?.seq, mentions = p.mentions, topic = p.topic))
        val now = System.currentTimeMillis()
        pending.add(p.copy(cid = cid, failed = !ok, ts = now, sentAt = if (ok) now else 0L))
        if (ok) watchAck()
    }

    // socketSend 成功只表示进了发送队列, 协议 SEND_TIMEOUT_MS 没回显就标失败
    private fun watchAck() = scope.launch { delay(ChatRules.SEND_TIMEOUT_MS); pending.expire(System.currentTimeMillis()) }

    fun forward(msg: com.hengxin.aioa.proto.ServerFrame.Msg, target: String): Boolean =
        socketSend(Frames.send(UUID.randomUUID().toString(), msg.text, channelOf(target), fwd = msg.seq))

    /** 合并转发 (#132): 一条消息只带引用, 卡片由服务端生成 */
    fun sendBundle(target: String, from: String, seqs: List<Long>): Boolean {
        val cid = UUID.randomUUID().toString()
        val text = BUNDLE_TEXT + from
        val ok = socketSend(Frames.send(cid, text, channelOf(target), bundle = com.hengxin.aioa.proto.BundleSend(from, seqs.sorted().take(Constants.BUNDLE_MAX))))
        if (ok && target == room.open) {
            val now = System.currentTimeMillis()
            pending.add(Pending(cid, target, text, now, null, sentAt = now))
            watchAck()
            sendTick += 1
        }
        return ok
    }

    private companion object {
        const val REPLY_EXCERPT = 200
        const val BUNDLE_TEXT = "[聊天记录] "
    }
}
