package com.hengxin.aioa.link

import android.app.Notification
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.data.GroupTitles
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.FaceFill
import com.hengxin.aioa.proto.Mentions
import com.hengxin.aioa.proto.NotifyText
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.TaskSnapshot
import org.json.JSONObject
import java.util.concurrent.Executors

/** :link 进程的通知入口: 常驻连接, 普通消息会话, 以及按内容分派的 v1 事件。 */
class Notifier(private val context: Context, private val db: MessageDb) {

    private val me = Person.Builder().setName(context.getString(R.string.me)).build()
    private val events = EventNotifier(context)
    private val live = LiveNotifier(context)
    // 信的通知正文 (验证码或要点) 按事件 id 记下, 同群后续重发时历史行也用它, 不再显示整段原文
    private val mailTexts = LruCache<String, String>(MAIL_MEMO)
    // 缺图的发送者在这里补图 (#468), 补上后回主线程重发, 与收帧同一个线程
    private val faceWork = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    // 各会话上次弹横幅的时刻 (#1208): 窗口内再来不 @ 我的消息只静默更新
    private val alerted = HashMap<String, Long>()

    fun linkNotification(): Notification =
        NotifyKit.builder(context, Constants.CHANNEL_LINK, R.drawable.ic_stat_app)
            .setContentTitle(context.getString(R.string.link_running))
            .setContentIntent(NotifyKit.openApp(context))
            // 不锁 ongoing (#1208): 前台服务通知自安卓 13 起可由用户滑掉, 服务照常跑
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

    /** v1 事件; msg 是它写进消息库的样子。loud 为 false 时 (安静路由, 已恢复) 只更新已有通知。 */
    fun event(ev: Envelope, msg: ServerFrame.Msg, loud: Boolean) {
        // Agent 来源带着自己的头像 (#1839), 记下给这条与之后的会话通知画
        ev.source.face?.let { NotifyFaces.remember(context, ev.source.id, it) }
        if (events.recover(ev)) return
        // 待办提醒: 本地闹钟先响过的不再弹; 推送先到就由推送提醒, 并撤掉本地还没响的同一次闹钟
        val todoKey = ev.dedupeKey?.takeIf { ev.source.id.startsWith(Constants.SOURCE_TODO_REMIND) }
        if (todoKey != null) {
            if (loud && TodoAlarms.consume(context, todoKey)) {
                val alarm = ev.source.id.endsWith(TODO_ALARM_SUFFIX)
                TodoNotify.post(context, TodoAlarmPlan(todoKey, ev.ts, ev.channel.orEmpty(), ev.title, ev.summary ?: ev.markdown.orEmpty(), alarm))
            }
            return
        }
        // 插件通知卡 (#223): 定时提醒先排本机闹钟; 实时通知安静时也更新, 只是不响; 带插件按钮的普通提醒单独一条
        val remind = ev.remind
        if (remind != null) return NoticeAlarms.plan(context, remind, NoticeCard.of(ev), live)
        if (ev.live != null || ev.actions.any { it.act != null }) return live.post(NoticeCard.of(ev), loud)
        val task = ev.task
        when {
            task != null -> events.task(task, ev.source.name, loud)
            !loud -> Unit
            ev.kind == Constants.KIND_REPORT -> events.report(ev)
            events.isAlert(ev) -> events.alert(ev)
            events.isGithub(ev) -> events.github(ev)
            else -> message(msg, mail = mailText(ev))
        }
    }

    // 邮件群的信 (#146): 收信时服务端已提取验证码与要点, 老信没有就用摘要
    private fun mailText(ev: Envelope): String? {
        val o = ev.mail?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
        val code = o.optJSONObject(KEY_OTP)?.optString(KEY_CODE)?.ifEmpty { null } ?: o.optString(KEY_CODE).ifEmpty { null }
        return NotifyText.mail(ev.title, code, o.optString(KEY_BRIEF).ifEmpty { null }, ev.summary)
    }

    private fun text(m: ServerFrame.Msg): String =
        m.id?.let { mailTexts.get(it) } ?: NotifyText.message(m.text, m.file, m.html != null || m.feed != null, m.bundle)

    /** 消息被撤回或删除: 撤掉它的单独通知; 所在群的会话通知按剩下的未读重发 (不再响), 没有了就撤掉。 */
    fun retract(ev: Envelope, msg: ServerFrame.Msg) {
        events.retract(ev)
        live.retract(ev.id)
        NoticeAlarms.cancel(context, ev.id)
        val key = msg.groupKey()
        val tag = MESSAGE_TAG + key
        if (!NotifyKit.active(context, tag, Constants.NOTIFY_ID_MESSAGE)) return
        val left = db.unread(HISTORY_SCAN).lastOrNull { it.groupKey() == key }
        if (left == null) NotifyKit.cancel(context, tag, Constants.NOTIFY_ID_MESSAGE) else message(left, quiet = true)
    }

    /** 单独推来的任务快照只用于撤掉已处理的待确认通知, 不新弹。 */
    fun task(task: TaskSnapshot) = events.task(task, task.agent, loud = false)

    /**
     * 普通消息: 同一个群合并为一条会话样式通知 (群名与群头像, 每条带发送者与头像), 挂会话快捷方式进 "对话" 区;
     * 同群连发只在第一条弹横幅, 窗口内再来的静默更新, @ 我的照弹 (#1208)。锁屏跟随系统 "显示敏感内容": 隐藏时只显示 "N 条新消息"。
     */
    fun message(msg: ServerFrame.Msg, quiet: Boolean = false, mail: String? = null, note: String? = null) {
        if (!NotifyKit.granted(context)) return
        if (mail != null) msg.id?.let { mailTexts.put(it, mail) }
        val key = msg.groupKey()
        val tag = MESSAGE_TAG + key
        // 这次弹不弹横幅: 栏里没有这个会话 (首条, 或已滑掉 / 已读), @ 我, 或离上次弹已过窗口才弹
        val now = System.currentTimeMillis()
        val alert = !quiet && (!NotifyKit.active(context, tag, Constants.NOTIFY_ID_MESSAGE) || LinkPolicy.alertAgain(alerted[key], now, Mentions.hits(msg.mentions, Me.uid)))
        if (alert) alerted[key] = now
        val title = GroupTitles.of(context, key)
        val history = db.unread(HISTORY_SCAN).filter { it.groupKey() == key }
            .takeLast(Constants.NOTIFY_MAX_LINES).ifEmpty { listOf(msg) }
        val isGroup = history.any { it.src != title }
        val groupIcon = NotifyFaces.group(context, key)
        val groupFace = NotifyFaces.groupAvatarId(context, key)
        val people = HashMap<String, Person>()
        // 单聊 (发送者就是会话名) 用会话头像: 服务端给单聊填的就是对方头像 (#147); 本机还没有会话资料时用发送者的
        val byGroup = { m: ServerFrame.Msg -> m.src == title && groupFace != null }
        val person = { m: ServerFrame.Msg ->
            people.getOrPut(m.sid ?: m.src) {
                val icon = if (byGroup(m)) groupIcon else NotifyFaces.sender(context, m.sid, FaceFill.isAgent(m.srcType, m.sid))
                Person.Builder().setName(m.src).setKey(m.sid ?: m.src).setIcon(icon).build()
            }
        }
        val card = context.getString(R.string.notify_card)
        val style = NotificationCompat.MessagingStyle(me).setConversationTitle(title).setGroupConversation(isGroup)
        history.forEach { m -> style.addMessage(text(m).ifEmpty { card }, m.ts, person(m)) }
        // 回复没发出去时以 "我" 的一行接在后面, 系统也就收起回复框的转圈
        note?.let { style.addMessage(it, System.currentTimeMillis(), null as Person?) }
        val total = db.unreadCount()
        val preview = NotifyText.cut(text(msg).replace('\n', ' '), NotifyText.MAX_LINE).ifEmpty { card }
        val line = if (msg.src == title) preview else "${msg.src}: $preview"
        val last = history.last()
        // 单聊没有会话头像 (与 Agent 单聊) 时对话区大头像用对方的 (#1839), 对方头像变了重推快捷方式
        val solo = if (!isGroup && groupFace == null) person(last) else null
        val face = groupFace ?: last.sid?.takeIf { solo != null }?.let { NotifyFaces.senderSign(context, it) }
        val sign = title + SIGN_SEP + face.orEmpty()
        val shortcut = Conversations.push(context, key, title, solo?.icon ?: groupIcon, sign, if (isGroup) null else person(last))
        val builder = NotifyKit.builder(context, Constants.CHANNEL_MESSAGE, R.drawable.ic_stat_message)
            .setContentTitle(title)
            .setContentText(line)
            .setStyle(style)
            .setNumber(history.size)
            // 消息带跳转目标 (提醒直达) 就去目标, 否则定位到最新这条 (#34479: 只进群时议题里的, 翻出窗口的旧消息找不到)
            .setContentIntent(NotifyKit.openNav(context, msg.nav?.let(NavCodec::parse) ?: NavTarget.Chat(key, msg.seq)))
            .setGroup(Constants.GROUP_MESSAGE)
            .setAutoCancel(true)
            .setWhen(msg.ts)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion(history.size))
            .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_LIGHTS)
            .setVibrate(Constants.VIBRATE_PATTERN)
            .setSilent(!alert)
            .addAction(MessageActions.reply(context, key, history.maxOf { it.seq }))
            .addAction(MessageActions.read(context, key, history.maxOf { it.seq }))
        if (shortcut) builder.setShortcutId(Conversations.id(key)).setLocusId(Conversations.locus(key))
        // 要弹时先撤掉旧的再发, 系统把它当作新通知重新弹横幅; 不弹时原地更新
        if (alert) NotificationManagerCompat.from(context).cancel(tag, Constants.NOTIFY_ID_MESSAGE)
        NotifyKit.post(context, tag, Constants.NOTIFY_ID_MESSAGE, builder.build())
        NotifyKit.summary(
            context,
            Constants.CHANNEL_MESSAGE,
            R.drawable.ic_stat_message,
            Constants.GROUP_MESSAGE,
            Constants.NOTIFY_ID_MESSAGE,
            context.getString(R.string.unread_title, total),
            latest = tag to NotifyKit.line(title, line),
        )
        if (!quiet) fillFaces(key, FaceFill.missing(history.filterNot(byGroup).map { it.sid }, known = { NotifyFaces.known(context, it) }) { NotifyFaces.has(context, it) })
    }

    // 先用兜底弹出; 缺图的人与有图 id 没文件的 Agent 后台问服务端并下图, 有人补上了就把这个会话还挂着的通知静默重发一次, 不再响 (#468)
    private fun fillFaces(key: String, missing: List<String>) {
        if (missing.isEmpty()) return
        faceWork.execute {
            // 磁盘写满之类的异常在线程池里会带崩 :link, 补不上就留着人形
            if (!runCatching { NotifyFaces.fill(context, missing) }.getOrDefault(false)) return@execute
            main.post {
                if (!NotifyKit.active(context, MESSAGE_TAG + key, Constants.NOTIFY_ID_MESSAGE)) return@post
                db.unread(HISTORY_SCAN).lastOrNull { it.groupKey() == key }?.let { message(it, quiet = true) }
            }
        }
    }

    /** 通知里回复没发出去 (离线): 这个会话的通知重发一次, 不响, 末尾写明哪句没发出去。 */
    fun replyFailed(key: String, text: String) {
        val left = db.unread(HISTORY_SCAN).lastOrNull { it.groupKey() == key } ?: return
        message(left, quiet = true, note = context.getString(R.string.notify_reply_failed, text))
    }

    // 锁屏隐藏敏感内容时显示的版本: 不带群名, 发送者与正文
    private fun publicVersion(n: Int): Notification =
        NotifyKit.builder(context, Constants.CHANNEL_MESSAGE, R.drawable.ic_stat_message)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(context.getString(R.string.unread_title, n))
            .setNumber(n)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .build()

    companion object {
        private const val MESSAGE_TAG = "msg:"
        // 从全部未读里挑出同一来源, 多扫一些以免被别的来源挤掉
        private const val HISTORY_SCAN = 200
        private const val MAIL_MEMO = 64
        private const val SIGN_SEP = "\u0000"
        // data.mail 里的字段, 与 protocol/src/v1/mail.ts 的 MailInfo 一致
        private const val KEY_OTP = "otp"
        private const val KEY_CODE = "code"
        private const val KEY_BRIEF = "brief"

        /** 撤掉一个会话的消息通知 (标为已读, 回复发出后), 组摘要按剩下的刷新。 */
        fun cancelConversation(context: Context, key: String) {
            val tag = MESSAGE_TAG + key
            NotifyKit.cancel(context, tag, Constants.NOTIFY_ID_MESSAGE)
            val title = context.getString(R.string.unread_title, MessageDb.get(context).unreadCount())
            NotifyKit.summary(context, Constants.CHANNEL_MESSAGE, R.drawable.ic_stat_message, Constants.GROUP_MESSAGE, Constants.NOTIFY_ID_MESSAGE, title, atLeast = 0, except = tag)
        }
    }
}

// 服务端给设了闹钟的待办提醒加的来源后缀, 与 server/src/plugins/todo-notice.ts 一致
private const val TODO_ALARM_SUFFIX = ":alarm"
