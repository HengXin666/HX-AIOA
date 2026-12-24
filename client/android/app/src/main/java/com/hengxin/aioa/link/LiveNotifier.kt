package com.hengxin.aioa.link

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.proto.EventAction
import com.hengxin.aioa.proto.NotifyText
import com.hengxin.aioa.proto.plainLine
import com.hengxin.aioa.proto.plainText

/**
 * 插件通知 (#223): 实时通知按事件 id 原地更新 (进度条, 倒计时); 带按钮的普通提醒也走这里, 都归进 "插件" 一组。
 * 每个插件一个通知渠道, 系统设置里能按插件静音; 按钮直接调插件界面动作, 可带一句输入。
 * 进行中的卡也能滑掉, 一键清掉 (#1208): 不设 ongoing, 有兜底超时; 滑掉后安静的进度更新不再把它拉回来。
 */
class LiveNotifier(private val context: Context) {

    /** loud 为 false (App 在前台, 免打扰群) 或 live.silent 时只更新不响; 已划掉的结束态, 安静的普通提醒与滑掉的进行中卡不再拉起来。 */
    fun post(card: NoticeCard, loud: Boolean) {
        if (!NotifyKit.granted(context)) return
        val tag = tag(card.id)
        NoticeActionReceiver.settled(tag)
        val live = card.live
        val ongoing = live?.ongoing == true
        val quiet = live?.silent == true || !loud
        val shown = NotifyKit.active(context, tag, Constants.NOTIFY_ID_LIVE)
        if (quiet && !shown && (!ongoing || NoticeActionReceiver.dismissed(tag))) return
        if (!quiet) NoticeActionReceiver.restore(tag)
        val title = plainLine(card.title)
        val text = card.text?.let(::plainText)?.ifBlank { null }
        val now = System.currentTimeMillis()
        val b = NotifyKit.builder(context, Channels.plugin(context, card.plugin, card.source), R.drawable.ic_stat_app)
            .setContentTitle(title)
            .setContentText(text?.let(::plainLine) ?: card.source)
            .setSubText(card.source)
            .setStyle(NotificationCompat.BigTextStyle().bigText(NotifyText.expanded(text ?: title)))
            .setContentIntent(NotifyKit.openEvent(context, card.open, card.url))
            .setDeleteIntent(NoticeActionReceiver.dismissIntent(context, tag))
            .setGroup(Constants.GROUP_PLUGIN)
            .setAutoCancel(true)
            .setOnlyAlertOnce(ongoing)
            .setSilent(quiet)
            .setWhen(card.ts)
            .setCategory(if (ongoing) NotificationCompat.CATEGORY_PROGRESS else NotificationCompat.CATEGORY_REMINDER)
            .setPriority(if (ongoing) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        // 结束态一直没来也不会永远挂着: 系统到时撤掉 (#1208)
        if (ongoing) b.setTimeoutAfter(LinkPolicy.liveTimeout(live?.until, now))
        if (ongoing && live?.value != null && live.max != null) b.setProgress(live.max, live.value, false)
        // 倒计时: 状态栏读秒到 until (上车 / 到达), 过了就不再倒数
        val until = live?.until
        if (ongoing && until != null && until > now) b.setWhen(until).setUsesChronometer(true).setChronometerCountDown(true)
        // 结束态不带按钮; 普通提醒 (没有 live) 带
        if (ongoing || live == null) card.actions.take(MAX_BUTTONS).forEach { a -> action(tag, card, a)?.let(b::addAction) }
        NotifyKit.post(context, tag, Constants.NOTIFY_ID_LIVE, b.build())
        summary(latest = tag to NotifyKit.line(title, text?.let(::plainLine)))
    }

    fun retract(id: String) {
        val tag = tag(id)
        if (!NotifyKit.active(context, tag, Constants.NOTIFY_ID_LIVE)) return
        NotifyKit.cancel(context, tag, Constants.NOTIFY_ID_LIVE)
        summary(atLeast = 0, except = tag)
    }

    // 插件卡一组一个摘要, 和会话, 告警, 事件一样折叠成一组 (#1208)
    private fun summary(atLeast: Int = 1, except: String? = null, latest: Pair<String, String>? = null) = NotifyKit.summary(
        context, Constants.CHANNEL_LIVE, R.drawable.ic_stat_app, Constants.GROUP_PLUGIN, SUMMARY_PLUGIN,
        context.getString(R.string.channel_group_plugins), atLeast, except, latest,
    )

    // 带 act 的按钮发广播调插件动作 (有 input 的先在通知里输入); 只有 url 的打开链接; 都没有的不画
    private fun action(tag: String, card: NoticeCard, a: EventAction): NotificationCompat.Action? {
        val act = a.act ?: return a.url?.let { NotificationCompat.Action.Builder(0, a.label, NotifyKit.openUrl(context, it)).build() }
        val intent = Intent(Constants.ACTION_NOTICE_ACT)
            .setClass(context, NoticeActionReceiver::class.java)
            .putExtra(NoticeActionReceiver.EXTRA_TAG, tag)
            .putExtra(NoticeActionReceiver.EXTRA_PLUGIN, act.plugin)
            .putExtra(NoticeActionReceiver.EXTRA_VIEW, act.view)
            .putExtra(NoticeActionReceiver.EXTRA_CALL, a.id)
            .putExtra(NoticeActionReceiver.EXTRA_ARGS, act.args)
            .putExtra(NoticeActionReceiver.EXTRA_LABEL, a.label)
            .putExtra(NoticeActionReceiver.EXTRA_SOURCE, card.source)
            .putExtra(NoticeActionReceiver.EXTRA_GROUP, card.plugin)
        // 带输入的要可变 PendingIntent, 系统才能把输入的文字塞进来
        val flags = if (act.input != null) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        val pi = PendingIntent.getBroadcast(context, (tag + a.id).hashCode(), intent, flags or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Action.Builder(0, a.label, pi)
        act.input?.let { hint -> b.addRemoteInput(RemoteInput.Builder(Constants.NOTICE_INPUT_FIELD).setLabel(hint).build()).setAllowGeneratedReplies(false) }
        return b.build()
    }

    companion object {
        private const val TAG = "live:"
        // 安卓通知最多显示 3 个按钮, 与 protocol MAX_LIVE_ACTIONS 一致
        private const val MAX_BUTTONS = 3
        // 组摘要的 id, 与 EventNotifier 的 104 到 106 错开
        private const val SUMMARY_PLUGIN = 107

        fun tag(id: String) = TAG + id
    }
}
