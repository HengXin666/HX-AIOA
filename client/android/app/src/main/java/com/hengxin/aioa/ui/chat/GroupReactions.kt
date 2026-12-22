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
import com.hengxin.aioa.ui.ChatGroups
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val PUT = "PUT"
private const val DELETE = "DELETE"

/** 群聊的表情反应 (#999, 同 Web core/reactions.ts): 点了先乐观改, 回包与 reaction 帧为准, 失败回滚并提示服务端原话。 */
object GroupReactions {
    /** 换掉内存里那条的 reactions; 不在当前群就只等库里更新。 */
    fun show(g: ChatGroups, seq: Long, raw: String?) {
        val i = g.messages.indexOfFirst { it.seq == seq }
        if (i >= 0 && g.messages[i].reactions != raw) g.messages[i] = g.messages[i].copy(reactions = raw)
    }

    fun onFrame(scope: CoroutineScope, context: Context, g: ChatGroups, f: ReactionFrame) {
        show(g, f.seq, f.raw)
        scope.launch(Dispatchers.IO) { MessageDb.get(context).setReactions(f.seq, f.raw) }
    }

    fun toggle(scope: CoroutineScope, context: Context, g: ChatGroups, seq: Long, emoji: String) {
        val uid = Me.uid
        if (uid == null) {
            kitToast("还没登录, 登录后再贴", error = true)
            return
        }
        val now = g.messages.firstOrNull { it.seq == seq }?.reactions
        val before = Reactions.parse(now)
        val on = Reactions.willAdd(before, emoji, uid)
        show(g, seq, Reactions.toRaw(Reactions.toggle(before, emoji, ReactUser(uid, Me.label))))
        scope.launch {
            val segs = listOf(Constants.EVENTS_SEQ_PATH, seq.toString(), Reactions.PATH)
            val r = withContext(Dispatchers.IO) {
                if (on) Api.call(context, PUT, segs, JSONObject().put(Reactions.QUERY_EMOJI, emoji))
                else Api.call(context, DELETE, segs, query = mapOf(Reactions.QUERY_EMOJI to emoji))
            }
            if (r.error != null) {
                show(g, seq, now)
                kitToast(r.error ?: "没贴上, 稍后再试", error = true)
                return@launch
            }
            val raw = r.body?.optJSONArray(Reactions.KEY)?.takeIf { it.length() > 0 }?.toString()
            show(g, seq, raw)
            withContext(Dispatchers.IO) { MessageDb.get(context).setReactions(seq, raw) }
        }
    }
}
