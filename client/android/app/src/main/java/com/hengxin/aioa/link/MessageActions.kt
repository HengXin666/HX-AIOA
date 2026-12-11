package com.hengxin.aioa.link

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.net.Api
import org.json.JSONObject

/** 消息通知上的 "回复" 与 "标为已读" (#322)。回复要走长连接, 交给 LinkService 发; 已读只改本机与服务端的已读位置。 */
object MessageActions {
    const val EXTRA_KEY = "key"
    const val EXTRA_SEQ = "seq"
    const val EXTRA_TEXT = "text"
    private const val KIND_REPLY = "reply"
    private const val KIND_READ = "read"
    private const val PATCH = "PATCH"
    private const val CHATS = "chats"

    fun reply(context: Context, key: String, seq: Long): NotificationCompat.Action {
        // 带输入的要可变 PendingIntent, 系统才能把输入的文字塞进来
        val pi = PendingIntent.getBroadcast(context, (KIND_REPLY + key).hashCode(), intent(context, Constants.ACTION_MSG_REPLY, key, seq), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val input = RemoteInput.Builder(Constants.MSG_REPLY_FIELD).setLabel(context.getString(R.string.notify_reply_hint)).build()
        return NotificationCompat.Action.Builder(R.drawable.ic_stat_message, context.getString(R.string.notify_reply), pi)
            .addRemoteInput(input).setAllowGeneratedReplies(false).setShowsUserInterface(false)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build()
    }

    fun read(context: Context, key: String, seq: Long): NotificationCompat.Action {
        val pi = PendingIntent.getBroadcast(context, (KIND_READ + key).hashCode(), intent(context, Constants.ACTION_MSG_READ, key, seq), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Action.Builder(R.drawable.ic_stat_message, context.getString(R.string.notify_mark_read), pi)
            .setShowsUserInterface(false).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).build()
    }

    private fun intent(context: Context, action: String, key: String, seq: Long) =
        Intent(action).setClass(context, MessageActionReceiver::class.java).putExtra(EXTRA_KEY, key).putExtra(EXTRA_SEQ, seq)

    /** 标已读到 seq: 本机已读位置, 同步给其它设备 (备忘没有服务端的群), 撤掉这条会话通知。只能在后台线程调。 */
    fun markRead(context: Context, key: String, seq: Long) {
        MessageDb.get(context).run { markGroupRead(key, seq); markGroupSeen(key, seq) }
        if (key != MessageDb.MEMO_GROUP) Api.call(context, PATCH, listOf(CHATS, key), JSONObject().put("read", seq))
        Notifier.cancelConversation(context, key)
    }
}

/** 收通知按钮: 已读在这里做完; 回复把文字转给 LinkService, 由它经长连接发出。 */
class MessageActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val key = intent.getStringExtra(MessageActions.EXTRA_KEY) ?: return
        val seq = intent.getLongExtra(MessageActions.EXTRA_SEQ, 0L)
        val app = context.applicationContext
        when (intent.action) {
            Constants.ACTION_MSG_READ -> {
                val pending = goAsync()
                Thread {
                    try { MessageActions.markRead(app, key, seq) } finally { pending.finish() }
                }.start()
            }
            Constants.ACTION_MSG_REPLY -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Constants.MSG_REPLY_FIELD)?.toString()?.trim().orEmpty()
                if (text.isEmpty()) return
                val forward = Intent(app, LinkService::class.java).setAction(Constants.ACTION_MSG_REPLY)
                    .putExtra(MessageActions.EXTRA_KEY, key).putExtra(MessageActions.EXTRA_SEQ, seq).putExtra(MessageActions.EXTRA_TEXT, text)
                ContextCompat.startForegroundService(app, forward)
            }
        }
    }
}
