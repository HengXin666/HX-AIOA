package com.hengxin.aioa.ui.chat

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ReactUser
import com.hengxin.aioa.proto.ReactionFrame
import com.hengxin.aioa.proto.Reactions
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatGroups
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val PUT = "PUT"
private const val DELETE = "DELETE"
private const val FRAME_BUFFER = 32

/** 群聊的表情反应 (#999, 同 Web core/reactions.ts): 点了先乐观改, 回包与 reaction 帧为准, 失败回滚并提示服务端原话。 */
object GroupReactions {
    // 议题内页等不在 g.messages 里的列表也要跟着 reaction 帧改
    private val flow = MutableSharedFlow<ReactionFrame>(extraBufferCapacity = FRAME_BUFFER)
    val frames: SharedFlow<ReactionFrame> = flow

    /** 换掉内存里那条的 reactions; 不在当前群就只等库里更新。 */
    fun show(g: ChatGroups, seq: Long, raw: String?) {
        val i = g.messages.indexOfFirst { it.seq == seq }
        if (i >= 0 && g.messages[i].reactions != raw) g.messages[i] = g.messages[i].copy(reactions = raw)
    }

    /** 一列消息里换上 seq 那条的 reactions (议题内页的 loaded 用)。 */
    fun withReactions(list: List<ServerFrame.Msg>, seq: Long, raw: String?): List<ServerFrame.Msg> =
        Reactions.replace(list, seq, raw, { it.seq }, { it.reactions }) { m, r -> m.copy(reactions = r) }

    /** 重拉到的历史: 屏上已有的同 seq 换上它的 reactions (没带就清掉); 原样回 fresh 方便接着合并。 */
    fun refetched(g: ChatGroups, fresh: List<ServerFrame.Msg>): List<ServerFrame.Msg> {
        fresh.forEach { m -> if (m.deleted == null) show(g, m.seq, m.reactions) }
        return fresh
    }

    fun onFrame(scope: CoroutineScope, context: Context, g: ChatGroups, f: ReactionFrame) {
        show(g, f.seq, f.raw)
        flow.tryEmit(f)
        scope.launch(Dispatchers.IO) { MessageDb.get(context).setReactions(f.seq, f.raw) }
    }

    fun toggle(scope: CoroutineScope, context: Context, g: ChatGroups, seq: Long, emoji: String) {
        toggle(scope, context, seq, emoji, g.messages.firstOrNull { it.seq == seq }?.reactions) { show(g, seq, it) }
    }

    /** now 是这条现在的原文, paint 把新原文画上去 (群聊换 g.messages, 议题页换 loaded 与 g.messages)。 */
    fun toggle(scope: CoroutineScope, context: Context, seq: Long, emoji: String, now: String?, paint: (String?) -> Unit) {
        val uid = Me.uid
        if (uid == null) {
            kitToast("还没登录, 登录后再贴", error = true)
            return
        }
        val before = Reactions.parse(now)
        val on = Reactions.willAdd(before, emoji, uid)
        paint(Reactions.toRaw(Reactions.toggle(before, emoji, ReactUser(uid, Me.label))))
        scope.launch {
            val segs = listOf(Constants.EVENTS_SEQ_PATH, seq.toString(), Reactions.PATH)
            val r = withContext(Dispatchers.IO) {
                if (on) Api.call(context, PUT, segs, JSONObject().put(Reactions.QUERY_EMOJI, emoji))
                else Api.call(context, DELETE, segs, query = mapOf(Reactions.QUERY_EMOJI to emoji))
            }
            if (r.error != null) {
                paint(now)
                kitToast(r.error ?: "没贴上, 稍后再试", error = true)
                return@launch
            }
            val raw = r.body?.optJSONArray(Reactions.KEY)?.takeIf { it.length() > 0 }?.toString()
            paint(raw)
            withContext(Dispatchers.IO) { MessageDb.get(context).setReactions(seq, raw) }
        }
    }
}
