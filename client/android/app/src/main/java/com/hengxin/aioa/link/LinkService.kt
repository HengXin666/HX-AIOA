package com.hengxin.aioa.link

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.hengxin.aioa.AioaApp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.AvatarIndex
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.NotifyRulesStore
import com.hengxin.aioa.net.NodePicker
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.shouldNotify
import com.hengxin.aioa.proto.toMsg
import java.io.FileDescriptor
import java.io.PrintWriter
import java.util.UUID
import java.util.concurrent.Executors

// 运行在独立的 :link 进程, 不加载任何 UI 类: 一条长连接, 本地消息库, 按需的代理内核, 搭便车的低频维护
class LinkService : Service(), LinkSocket.Listener {

    private lateinit var socket: LinkSocket
    private lateinit var db: MessageDb
    private lateinit var notifier: Notifier
    private lateinit var picker: NodePicker
    private lateinit var watchdog: LinkWatchdog
    private lateinit var power: LinkPowerSense
    private lateinit var maintenance: Maintenance
    // 界面进程绑上来共用这条连接 (#1301)
    private lateinit var host: LinkHost
    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val acks = AckBatch(ACK_WINDOW_MS, { ms, f -> handler.postDelayed(f, ms) }) { socket.send(Frames.ack(it)) }

    // 补拉 (seq <= welcome.head) 的事件: 断线期间错过的照常提醒, 首次同步 / resync / 太旧的只入库 (#149)
    private var replayHead = 0L
    private var replaySince = 0L
    private var replayResync = false
    private var replayNotified = 0

    // 通知里发出, 还在等服务端回执的回复: cid -> 会话, 发出后已读到的序号, 原文
    private data class PendingReply(val key: String, val seq: Long, val text: String)
    private val replies = HashMap<String, PendingReply>()

    override fun onCreate() {
        super.onCreate()
        com.hengxin.aioa.data.StartTrace.mark("后台服务 onCreate")
        db = MessageDb.get(this)
        notifier = Notifier(this, db)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        ServiceCompat.startForeground(this, Constants.NOTIFY_ID_LINK, notifier.linkNotification(), type)
        LinkStats.load(this)
        val device = AioaApp.deviceId(application, Constants.DEVICE_LINK)
        val uiBound = { ::host.isInitialized && host.hasUi() }
        power = LinkPowerSense(this, uiBound)
        socket = LinkSocket(this, device, db::maxSeq, this, forLink = true, pingSec = Constants.LINK_PING_INTERVAL_SEC, quiet = { !uiBound() }, power = power::policy)
        picker = NodePicker(this) { handler.post { socket.restart() } }
        maintenance = Maintenance(this, io)
        watchdog = LinkWatchdog(this, socket, power) { maintenance.runIfDue() }
        host = LinkHost(socket::send, { socket.check(Constants.UI_FRESH_MS) { if (it == LinkSocket.Probe.DEAD) LinkLog.add(this, "界面回到前台: 连接已死, 已重连") } }) { socket.restart() }
        LinkLog.add(this, "后台服务启动")
        com.hengxin.aioa.data.StartTrace.mark("后台服务 起连接")
        socket.start()
        picker.start()
        watchdog.start()
        BatteryLog.start(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            Constants.ACTION_RELOAD -> picker.reload(intent.getBooleanExtra(Constants.EXTRA_FRESH, false))
            Constants.ACTION_OPTIMIZE -> picker.optimizeSoon()
            Constants.ACTION_POWER_MODE -> watchdog.onPowerChanged()
            Constants.ACTION_PROXY_DEMAND -> picker.demand()
            Constants.ACTION_MSG_REPLY -> reply(intent)
        }
        return START_STICKY
    }

    // 通知里的回复 (#322): 走这条长连接发, 服务端回 sent 才算发出, 这时把会话标已读并撤掉通知;
    // 没连上或等不到回执 (只等一次, 不轮询) 就在通知里写明没发出去
    private fun reply(intent: Intent) {
        val key = intent.getStringExtra(MessageActions.EXTRA_KEY) ?: return
        val text = intent.getStringExtra(MessageActions.EXTRA_TEXT) ?: return
        val seq = intent.getLongExtra(MessageActions.EXTRA_SEQ, 0L)
        val cid = UUID.randomUUID().toString()
        if (!socket.send(Frames.send(cid, text, key.takeIf { it != MessageDb.MEMO_GROUP }))) return replyFailed(key, text)
        replies[cid] = PendingReply(key, seq, text)
        handler.postDelayed({ replies.remove(cid)?.let { replyFailed(it.key, it.text) } }, Constants.NOTIFY_REPLY_WAIT_MS)
    }

    private fun replySent(cid: String) {
        val r = replies.remove(cid) ?: return
        LinkLog.add(this, "通知里回复了一条")
        io.execute { MessageActions.markRead(this, r.key, r.seq) }
    }

    private fun replyFailed(key: String, text: String) {
        LinkLog.add(this, "通知里的回复没发出去")
        io.execute { notifier.replyFailed(key, text) }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        LinkLog.add(this, "后台服务被销毁")
        LinkStats.flush(this)
        watchdog.stop()
        BatteryLog.stop(this)
        socket.stop()
        picker.stop()
        io.shutdown()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = host.messenger.binder

    // adb shell dumpsys activity service com.hengxin.aioa/.link.LinkService [demand|reload|optimize]
    // dumpsys 在主线程回调, 探测端口和查节点要联网, 放到子线程里做
    override fun dump(fd: FileDescriptor?, writer: PrintWriter, args: Array<out String>?) {
        Thread { Diag.dump(this, picker, power, args, writer) }.apply { start(); join(DIAG_TIMEOUT_MS) }
    }

    override fun onStatus(online: Boolean) {
        if (online) watchdog.onOnline()
        host.status(online)
    }

    // 空闲回收不测速 (link.power.policy): 这是常态, 测了也只是多一次经代理的请求
    override fun onDrop(reclaimed: Boolean) {
        if (LinkPower.optimizeOnDrop(power.policy(), reclaimed)) picker.optimizeSoon()
        else if (reclaimed) LinkStats.hit(LinkStats.Key.OPTIMIZE_SKIPPED)
    }

    override fun onText(text: String) = host.frame(text)

    override fun onNetwork() = watchdog.onNetworkChanged()

    override fun onFrame(frame: ServerFrame) {
        LinkStats.hit(LinkStats.Key.RX)
        val used = frame is ServerFrame.Welcome || frame is ServerFrame.Msg || frame is ServerFrame.Ev || frame is ServerFrame.Task || frame is ServerFrame.Sent || frame is ServerFrame.Reacted ||
            (frame is ServerFrame.ChatSync && frame.faces.isNotEmpty())
        if (!used) LinkStats.hit(LinkStats.Key.RX_UNUSED)
        if (DebugReport.enabled(this)) LinkLog.add(this, "收到 ${frame.javaClass.simpleName}${if (used) "" else " (后台用不到)"}")
        when (frame) {
            is ServerFrame.Welcome -> {
                replayHead = frame.head
                // 帧按到达顺序在主线程处理, 此刻库里最大的 seq 就是建连时带的 since
                replaySince = db.maxSeq()
                replayResync = frame.resync
                replayNotified = 0
                Me.set(this, frame.uid, frame.name)
                if (frame.resync && frame.floor > 0) db.dropBefore(frame.floor)
                Thread { Sense.sync(this) }.start()
            }
            is ServerFrame.SenseSync -> Thread { Sense.sync(this) }.start()
            is ServerFrame.Sent -> replySent(frame.cid)
            is ServerFrame.Msg -> if (store(frame, ack = true) && !AioaApp.uiForeground(application) && !quiet(frame)) notifier.message(frame)
            is ServerFrame.Ev -> if (frame.ev.kind != Constants.KIND_METRIC) onEvent(frame.ev)
            is ServerFrame.Task -> notifier.task(frame.task)
            // 表情反应 (#999): 只改库里那条, 不响铃
            is ServerFrame.Reacted -> io.execute { db.setReactions(frame.frame.seq, frame.frame.raw) }
            // 有人换了头像 (#468): 记下的成员头像跟着改, 之后的通知用新图
            is ServerFrame.ChatSync -> if (frame.faces.isNotEmpty()) io.execute { AvatarIndex.addMembers(this, frame.faces) }
            // 进行中的回合卡 (#22166): 临时帧没有 seq, 只给界面进程画, 这里不入库, 不确认, 不推进游标, 不响铃
            is ServerFrame.Turn, is ServerFrame.TurnGone -> Unit
            else -> Unit
        }
    }

    // 补拉的旧事件不提醒; 界面在前台, 已恢复或安静路由时仍交给通知层, 只用来更新或撤掉已有的那条
    private fun onEvent(ev: Envelope) {
        val msg = ev.toMsg()
        // 撤回 / 删除: 本地删掉原消息, 撤掉还挂着的通知
        if (ev.deleted != null) {
            db.insert(msg)
            acks.ack(msg.seq)
            return notifier.retract(ev, msg)
        }
        // 补拉到的定时提醒 (#223) 不受补拉提醒上限管, 照样排本机闹钟
        // 超限的也交给通知层, 只更新或结束已有那条, 不然断线期间错过的结束态让常驻卡永远挂着 (#1208)
        // 原地落定的回合卡 (#1463) 按 max(seq, rev) 比, 落定那一下不算补拉
        val replayed = maxOf(ev.seq, ev.rev) <= replayHead && ev.remind == null
        // 只给服务端真在等的那些 ack (#23111): 补拉的与按提醒设置不提醒的不报
        val rulesKnown = NotifyRulesStore.get(this).uid != null
        if (!store(msg, LinkPolicy.needsAck(ringing(ev), maxOf(ev.seq, ev.rev) <= replayHead, quiet(msg, ev), rulesKnown))) return
        val mode = LinkPolicy.replay(replayed, replayed && LinkPolicy.notifyReplay(replaySince, replayResync, ev.ts, System.currentTimeMillis(), replayNotified))
        if (mode == LinkPolicy.Replay.NOTIFY) replayNotified++
        notifier.event(ev, msg, loud = mode != LinkPolicy.Replay.SETTLE && ev.shouldNotify() && !quiet(msg, ev) && !AioaApp.uiForeground(application))
    }

    // 按提醒设置不响 (#259): 群 > 域 > 全局, 人与 Agent 说的话按 @, 推送源按优先级与定时提醒 (#573)
    private fun quiet(msg: ServerFrame.Msg, ev: Envelope? = null): Boolean {
        val chat = ev == null || ev.source.type in Constants.CHAT_SOURCE_TYPES
        return !NotifyRulesStore.get(this).notifies(msg.group, ev?.by, msg.sid, msg.mentions, chat, ev?.priority, ev?.remind != null)
    }

    // 服务端只对会响的 (路由 push / alert) 等 ack 再决定走不走厂商推送, 其余不用确认 (#1592)
    private fun ringing(ev: Envelope): Boolean = ev.route != null && ev.route !in Constants.QUIET_ROUTES

    // 入库并确认 (ack 由 LinkPolicy.needsAck 判定); 返回是否是别处发来的新消息
    private fun store(msg: ServerFrame.Msg, ack: Boolean): Boolean {
        val fresh = db.insert(msg)
        if (ack) acks.ack(msg.seq)
        return fresh && !msg.mine
    }

    companion object {
        private const val DIAG_TIMEOUT_MS = 15_000L
        fun start(context: Context, action: String? = null) {
            ContextCompat.startForegroundService(context, Intent(context, LinkService::class.java).setAction(action))
        }

        /** 配置变了: fresh 为 true 时 (订阅地址变了) 重新下载订阅并重启内核, 否则只按新配置调整。 */
        fun reload(context: Context, fresh: Boolean) {
            val intent = Intent(context, LinkService::class.java).setAction(Constants.ACTION_RELOAD).putExtra(Constants.EXTRA_FRESH, fresh)
            ContextCompat.startForegroundService(context, intent)
        }

        /** 设置里改了省电模式: :link 按新档位重排看门狗, 不重连; 还没配好时 :link 没在跑, 下次启动自己读。 */
        fun powerModeChanged(context: Context) {
            if (com.hengxin.aioa.config.ConfigStore.load(context) != null) start(context, Constants.ACTION_POWER_MODE)
        }
    }
}
