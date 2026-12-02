package com.hengxin.aioa.link

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.proto.EventAction
import com.hengxin.aioa.proto.plainLine
import com.hengxin.aioa.proto.plainText

/**
 * 插件通知 (#223): 实时通知按事件 id 原地更新 (进行中常驻, 进度条, 倒计时); 带按钮的普通提醒单独一条。
 * 每个插件一个通知渠道, 系统设置里能按插件静音; 按钮直接调插件界面动作, 可带一句输入。
 */
class LiveNotifier(private val context: Context) {

    /** loud 为 false (App 在前台, 免打扰群) 或 live.silent 时只更新不响; 已划掉的结束态与安静的普通提醒不再拉起来。 */
    fun post(card: NoticeCard, loud: Boolean) {
        if (!NotifyKit.granted(context)) return
        val tag = tag(card.id)
        NoticeActionReceiver.settled(tag)
        val live = card.live
        val ongoing = live?.ongoing == true
        val quiet = live?.silent == true || !loud
        if (!ongoing && quiet && !NotifyKit.active(context, tag, Constants.NOTIFY_ID_LIVE)) return
        val title = plainLine(card.title)
        val text = card.text?.let(::plainText)?.ifBlank { null }
        val b = NotifyKit.builder(context, Channels.plugin(context, card.plugin, card.source), R.drawable.ic_stat_app)
            .setContentTitle(title)
            .setContentText(text?.let(::plainLine) ?: card.source)
            .setSubText(card.source)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text ?: title))
            .setContentIntent(NotifyKit.openEvent(context, card.open, card.url))
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setSilent(quiet)
            .setWhen(card.ts)
            .setCategory(if (ongoing) NotificationCompat.CATEGORY_PROGRESS else NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        if (ongoing && live?.value != null && live.max != null) b.setProgress(live.max, live.value, false)
        // 倒计时: 状态栏读秒到 until (上车 / 到达), 过了就不再倒数
        val until = live?.until
        if (ongoing && until != null && until > System.currentTimeMillis()) b.setWhen(until).setUsesChronometer(true).setChronometerCountDown(true)
        // 结束态不带按钮; 普通提醒 (没有 live) 带
        if (ongoing || live == null) card.actions.take(MAX_BUTTONS).forEach { a -> action(tag, card, a)?.let(b::addAction) }
        NotifyKit.post(context, tag, Constants.NOTIFY_ID_LIVE, b.build())
    }

    fun retract(id: String) = NotifyKit.cancel(context, tag(id), Constants.NOTIFY_ID_LIVE)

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

        fun tag(id: String) = TAG + id
    }
}
