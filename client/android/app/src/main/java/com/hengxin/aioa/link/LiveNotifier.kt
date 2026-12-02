package com.hengxin.aioa.link

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.proto.EventAction
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.plainLine
import com.hengxin.aioa.proto.plainText

/** 插件实时通知 (#223): 按去重键原地更新同一条; 进行中常驻, 带进度与倒计时, 按钮直接调插件界面动作。 */
class LiveNotifier(private val context: Context) {

    /** loud 为 false (App 在前台, 免打扰群) 或 live.silent 时只更新不响; 已划掉的结束态不再拉起来。 */
    fun post(ev: Envelope, loud: Boolean) {
        val live = ev.live ?: return
        if (!NotifyKit.granted(context)) return
        val tag = tag(ev.dedupeKey ?: ev.id)
        NoticeActionReceiver.settled(tag)
        val ongoing = live.ongoing && !ev.resolved
        val quiet = live.silent || !loud
        if (!ongoing && quiet && !NotifyKit.active(context, tag, Constants.NOTIFY_ID_LIVE)) return
        val title = plainLine(ev.title)
        val text = ev.summary?.let(::plainText)?.ifBlank { null }
        val b = NotifyKit.builder(context, Constants.CHANNEL_LIVE, R.drawable.ic_stat_app)
            .setContentTitle(title)
            .setContentText(text?.let(::plainLine) ?: ev.source.name)
            .setSubText(ev.source.name)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text ?: title))
            .setContentIntent(NotifyKit.openEvent(context, ev.open, ev.url))
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setSilent(quiet)
            .setWhen(ev.ts)
            .setCategory(if (ongoing) NotificationCompat.CATEGORY_PROGRESS else NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        if (ongoing && live.value != null && live.max != null) b.setProgress(live.max, live.value, false)
        // 倒计时: 状态栏读秒到 until (上车 / 到达), 过了就不再倒数
        val until = live.until
        if (ongoing && until != null && until > System.currentTimeMillis()) b.setWhen(until).setUsesChronometer(true).setChronometerCountDown(true)
        if (ongoing) ev.actions.take(MAX_BUTTONS).forEach { a -> button(tag, a)?.let { b.addAction(0, a.label, it) } }
        NotifyKit.post(context, tag, Constants.NOTIFY_ID_LIVE, b.build())
    }

    /** 撤回 / 删除: 去重键与 id 两种 tag 都试一下。 */
    fun retract(ev: Envelope) {
        listOfNotNull(ev.dedupeKey, ev.id).map(::tag).forEach { NotifyKit.cancel(context, it, Constants.NOTIFY_ID_LIVE) }
    }

    // 带 act 的按钮发广播调插件动作; 只有 url 的打开链接; 都没有的不画 (通知里没法走事件动作回调)
    private fun button(tag: String, a: EventAction): PendingIntent? {
        val act = a.act ?: return a.url?.let { NotifyKit.openUrl(context, it) }
        val intent = Intent(Constants.ACTION_NOTICE_ACT)
            .setClass(context, NoticeActionReceiver::class.java)
            .putExtra(NoticeActionReceiver.EXTRA_TAG, tag)
            .putExtra(NoticeActionReceiver.EXTRA_PLUGIN, act.plugin)
            .putExtra(NoticeActionReceiver.EXTRA_VIEW, act.view)
            .putExtra(NoticeActionReceiver.EXTRA_CALL, a.id)
            .putExtra(NoticeActionReceiver.EXTRA_ARGS, act.args)
            .putExtra(NoticeActionReceiver.EXTRA_LABEL, a.label)
        return PendingIntent.getBroadcast(context, (tag + a.id).hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    companion object {
        private const val TAG = "live:"
        // 安卓通知最多显示 3 个按钮, 与 protocol MAX_LIVE_ACTIONS 一致
        private const val MAX_BUTTONS = 3

        fun tag(key: String) = TAG + key
    }
}
