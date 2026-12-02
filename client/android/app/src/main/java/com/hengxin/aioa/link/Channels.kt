package com.hengxin.aioa.link

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationChannelGroup
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.annotation.StringRes
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R

// 渠道 id 一旦创建, 重要性等设置就由用户掌控, 想改默认值只能换新 id; 旧的 message_v2 保留
object Channels {

    fun create(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.deleteNotificationChannel(Constants.CHANNEL_MESSAGE_LEGACY)
        // 旧 link 渠道是 IMPORTANCE_MIN, 系统会折叠它, 大图标不显示; 换 link_v2 用 LOW (仍静音, 不弹出)
        manager.deleteNotificationChannel(Constants.CHANNEL_LINK_LEGACY)
        val list = listOf(
            channel(context, Constants.CHANNEL_LINK, R.string.channel_link, R.string.channel_link_desc, NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) },
            loud(channel(context, Constants.CHANNEL_MESSAGE, R.string.channel_message, R.string.channel_message_desc, NotificationManager.IMPORTANCE_HIGH)),
            loud(channel(context, Constants.CHANNEL_ALERT, R.string.channel_alert, R.string.channel_alert_desc, NotificationManager.IMPORTANCE_HIGH)),
            loud(channel(context, Constants.CHANNEL_AGENT, R.string.channel_agent, R.string.channel_agent_desc, NotificationManager.IMPORTANCE_HIGH)),
            channel(context, Constants.CHANNEL_GITHUB, R.string.channel_github, R.string.channel_github_desc, NotificationManager.IMPORTANCE_DEFAULT),
            channel(context, Constants.CHANNEL_REPORT, R.string.channel_report, R.string.channel_report_desc, NotificationManager.IMPORTANCE_LOW),
            channel(context, Constants.CHANNEL_UPDATE, R.string.channel_update, R.string.channel_update_desc, NotificationManager.IMPORTANCE_DEFAULT),
            loud(channel(context, Constants.CHANNEL_TODO, R.string.channel_todo, R.string.channel_todo_desc, NotificationManager.IMPORTANCE_HIGH)),
            loud(channel(context, Constants.CHANNEL_LIVE, R.string.channel_live, R.string.channel_live_desc, NotificationManager.IMPORTANCE_HIGH)),
            alarm(channel(context, Constants.CHANNEL_TODO_ALARM, R.string.channel_todo_alarm, R.string.channel_todo_alarm_desc, NotificationManager.IMPORTANCE_HIGH)),
        )
        manager.createNotificationChannels(list)
    }

    /**
     * 插件通知渠道 (#223): 每个插件一个, 第一次用到时建 (名字取插件名), 归在 "插件" 组, 系统设置里能单独静音;
     * 不知道是哪个插件的用通用的实时进度渠道。
     */
    fun plugin(context: Context, plugin: String?, name: String): String {
        if (plugin == null) return Constants.CHANNEL_LIVE
        val id = Constants.CHANNEL_PLUGIN_PREFIX + plugin
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(id) == null) {
            manager.createNotificationChannelGroup(NotificationChannelGroup(Constants.CHANNEL_GROUP_PLUGINS, context.getString(R.string.channel_group_plugins)))
            val c = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_plugin_desc)
                group = Constants.CHANNEL_GROUP_PLUGINS
            }
            manager.createNotificationChannel(loud(c))
        }
        return id
    }

    private fun channel(context: Context, id: String, @StringRes name: Int, @StringRes desc: Int, importance: Int) =
        NotificationChannel(id, context.getString(name), importance).apply { description = context.getString(desc) }

    // 闹钟: 系统闹钟铃声, 按闹钟音量响; 勿扰模式下是否放行由用户在系统渠道设置里开
    private fun alarm(c: NotificationChannel) = c.apply {
        enableVibration(true)
        vibrationPattern = Constants.VIBRATE_PATTERN
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build(),
        )
    }

    // 需要像聊天软件那样顶部弹出的渠道: 震动, 灯光, 锁屏可见, 即时通讯音效
    private fun loud(c: NotificationChannel) = c.apply {
        enableVibration(true)
        vibrationPattern = Constants.VIBRATE_PATTERN
        enableLights(true)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setShowBadge(true)
        setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT).build(),
        )
    }
}
