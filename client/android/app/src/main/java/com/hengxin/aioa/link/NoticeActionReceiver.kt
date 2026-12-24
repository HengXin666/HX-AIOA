package com.hengxin.aioa.link

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.net.Api
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * 实时通知上的按钮 (#223): 走 POST plugin-view/{插件}/{界面} 调动作, 与插件页里点按钮等价, 不打开 App。
 * 点下后先去掉按钮显示 "正在提交"; 服务端通常随后推一条同去重键的通知覆盖它, 没推就显示动作的结果几秒后撤掉。
 */
class NoticeActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val tag = intent.getStringExtra(EXTRA_TAG) ?: return
        if (intent.action == Constants.ACTION_NOTICE_DISMISS) {
            dismissed.add(tag)
            return
        }
        val plugin = intent.getStringExtra(EXTRA_PLUGIN) ?: return
        val view = intent.getStringExtra(EXTRA_VIEW) ?: return
        val call = intent.getStringExtra(EXTRA_CALL) ?: return
        val label = intent.getStringExtra(EXTRA_LABEL).orEmpty()
        val source = intent.getStringExtra(EXTRA_SOURCE)
        val group = intent.getStringExtra(EXTRA_GROUP)
        // 通知里输入的一句 (RemoteInput), 作为 form.text 提交
        val typed = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Constants.NOTICE_INPUT_FIELD)?.toString()
        val app = context.applicationContext
        inFlight.add(tag)
        show(app, tag, group, source, label, app.getString(R.string.notify_agent_sending), ongoing = true)
        val pending = goAsync()
        Thread {
            try {
                val body = JSONObject().put(KEY_CALL, call)
                intent.getStringExtra(EXTRA_ARGS)?.let { body.put(KEY_ARGS, JSONObject(it)) }
                typed?.let { body.put(KEY_FORM, JSONObject().put(Constants.NOTICE_INPUT_FIELD, it)) }
                val reply = Api.call(app, METHOD_POST, listOf(Constants.PLUGIN_VIEW_API, plugin, view), body)
                val error = reply.error
                // 服务端已推来新通知 (settled 清掉了标记) 就不再覆盖它
                if (inFlight.remove(tag)) {
                    val text = error?.let { app.getString(R.string.notify_agent_failed, it) }
                        ?: reply.body?.optString(KEY_TOAST)?.ifEmpty { null }
                        ?: app.getString(R.string.notify_live_done)
                    show(app, tag, group, source, label, text, ongoing = false, timeout = if (error == null) DONE_TIMEOUT_MS else 0)
                }
                LinkLog.add(app, "通知里调了插件动作 $plugin/$view $call${error?.let { ": $it" }.orEmpty()}")
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun show(context: Context, tag: String, group: String?, source: String?, title: String, text: String, ongoing: Boolean, timeout: Long = 0) {
        val b = NotifyKit.builder(context, Channels.plugin(context, group, source ?: title), R.drawable.ic_stat_app)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(NotifyKit.openApp(context))
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
        if (ongoing) b.setProgress(0, 0, true)
        // 提交中也有兜底: 进程被杀或请求挂住时自己消失 (#1208)
        val ttl = if (ongoing) Constants.NOTIFY_SENDING_TIMEOUT_MS else timeout
        if (ttl > 0) b.setTimeoutAfter(ttl)
        NotifyKit.post(context, tag, Constants.NOTIFY_ID_LIVE, b.build())
    }

    companion object {
        const val EXTRA_TAG = "tag"
        const val EXTRA_PLUGIN = "plugin"
        const val EXTRA_VIEW = "view"
        const val EXTRA_CALL = "call"
        const val EXTRA_ARGS = "args"
        const val EXTRA_LABEL = "label"
        const val EXTRA_SOURCE = "source"
        const val EXTRA_GROUP = "group"
        private const val KEY_CALL = "call"
        private const val KEY_ARGS = "args"
        private const val KEY_FORM = "form"
        private const val KEY_TOAST = "toast"
        private const val METHOD_POST = "POST"
        private const val DONE_TIMEOUT_MS = 5000L
        // 已点下, 还在等结果的通知; 同一 :link 进程里 LiveNotifier 收到新通知时清掉
        private val inFlight: MutableSet<String> = ConcurrentHashMap.newKeySet()

        // 用户滑掉的插件卡 (#1208): 之后安静的进度更新不再把它拉回来, 响的那次 (落定) 照常出
        private val dismissed: MutableSet<String> = ConcurrentHashMap.newKeySet()

        fun settled(tag: String) {
            inFlight.remove(tag)
        }

        fun dismissed(tag: String): Boolean = tag in dismissed

        fun restore(tag: String) {
            dismissed.remove(tag)
        }

        fun dismissIntent(context: Context, tag: String): PendingIntent = PendingIntent.getBroadcast(
            context,
            tag.hashCode(),
            Intent(Constants.ACTION_NOTICE_DISMISS).setClass(context, NoticeActionReceiver::class.java).putExtra(EXTRA_TAG, tag),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
