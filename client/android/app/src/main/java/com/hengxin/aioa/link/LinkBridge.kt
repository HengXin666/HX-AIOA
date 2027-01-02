package com.hengxin.aioa.link

import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.RemoteException
import androidx.core.os.HandlerCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.proto.Frames
import java.util.concurrent.Executors

/**
 * 界面进程与 :link 进程共用一条长连接 (#1301)。:link 的 [LinkService] 持有唯一的 WebSocket,
 * 界面绑定它: 收到的文本帧与在线状态转给界面, 界面要发的帧交给它发。绑上立刻拿到在线状态与最近的粘性帧,
 * 所以打开 App / 从后台回来不再先显示离线。闲时连接在服务端休眠, 不耗额度; 少一条连接就少一半建连。
 */
internal object LinkBridge {
    const val HELLO = 1
    const val BYE = 2
    const val SEND = 3
    const val RESTART = 4
    const val FRAME = 5
    const val STATUS = 6
    // 界面在保留连接期间回到前台 (#2403): 绑定还在, 不再打招呼, 单独让 :link 探活一次
    const val PROBE = 7
    const val KEY_TEXT = "s"
    // Binder 单次事务上限约 1 MB 且整个进程共享: 大帧切块传, 按顺序拼回 (Messenger 保序)
    const val CHUNK = 128 * 1024

    private val T = Regex("^\\{\"t\":\"([a-z_]+)\"")
    private val SID = Regex("\"sid\":\"([^\"]+)\"")

    fun typeOf(text: String): String? = T.find(text)?.groupValues?.get(1)
    fun sidOf(text: String): String? = SID.find(text)?.groupValues?.get(1)

    /** 按块发出一条文本; 对端已死返回 false。 */
    fun post(to: Messenger, what: Int, text: String, replyTo: Messenger? = null): Boolean {
        val total = maxOf(1, (text.length + CHUNK - 1) / CHUNK)
        return try {
            for (i in 0 until total) {
                val part = text.substring(i * CHUNK, minOf(text.length, (i + 1) * CHUNK))
                to.send(Message.obtain(null, what, i, total).apply { data = Bundle().apply { putString(KEY_TEXT, part) }; this.replyTo = replyTo })
            }
            true
        } catch (e: RemoteException) {
            false
        }
    }

    fun signal(to: Messenger, what: Int, arg: Int = 0, replyTo: Messenger? = null): Boolean = try {
        to.send(Message.obtain(null, what, arg, 0).apply { this.replyTo = replyTo })
        true
    } catch (e: RemoteException) {
        false
    }

    /** 把分块拼回整条; 不是最后一块时返回 null。 */
    class Inbox {
        private val buf = StringBuilder()
        fun take(m: Message): String? {
            val part = m.data?.getString(KEY_TEXT).orEmpty()
            if (m.arg1 == 0) buf.setLength(0)
            buf.append(part)
            if (m.arg1 < m.arg2 - 1) return null
            return buf.toString().also { buf.setLength(0) }
        }
    }
}

/**
 * :link 这一侧: 记住在线状态与粘性帧, 转发给绑上来的界面; 界面走了替它收尾 (停指标订阅, 终端只脱离不关, 回来能接回)。
 * 全部在 :link 主线程上跑。
 */
internal class LinkHost(private val send: (String) -> Boolean, private val probe: () -> Unit, private val restart: () -> Unit) {
    private val clients = mutableListOf<Messenger>()
    private var online = false
    private val sticky = LinkedHashMap<String, String>()
    private val terms = HashSet<String>()
    private var watching = false
    private val inbox = LinkBridge.Inbox()
    val messenger = Messenger(Handler(Looper.getMainLooper()) { m -> receive(m); true })

    // 建连线程读它决定带不带 quiet (#2224), 主线程改 clients
    @Volatile
    private var ui = false

    fun hasUi(): Boolean = ui

    fun status(on: Boolean) {
        online = on
        if (!on) {
            // 断线后服务端已忘了这条连接上的订阅与终端; 粘性帧等新连接的 welcome 等再换
            terms.clear()
            watching = false
        }
        for (c in clients.toList()) if (!LinkBridge.signal(c, LinkBridge.STATUS, if (on) 1 else 0)) gone(c)
    }

    fun frame(text: String) {
        remember(text)
        for (c in clients.toList()) if (!LinkBridge.post(c, LinkBridge.FRAME, text)) gone(c)
    }

    private fun remember(text: String) {
        val t = LinkBridge.typeOf(text) ?: return
        when {
            t == "welcome" -> {
                sticky.clear()
                sticky[t] = text
            }
            t == "presence" -> Regex("\"channel\":\"([^\"]+)\"").find(text)?.let { sticky["presence:" + it.groupValues[1]] = text }
            // online / projects 有全量与增量两种, 只留全量
            t == "online" || t == "projects" -> if (text.contains("\"full\":true")) sticky[t] = text
            t in STICKY -> sticky[t] = text
        }
    }

    private fun receive(m: Message) {
        when (m.what) {
            LinkBridge.HELLO -> hello(m.replyTo ?: return)
            LinkBridge.BYE -> m.replyTo?.let(::gone)
            LinkBridge.RESTART -> restart()
            LinkBridge.PROBE -> probe()
            LinkBridge.SEND -> inbox.take(m)?.let(::outgoing)
        }
    }

    private fun hello(c: Messenger) {
        val before = clients.size
        if (clients.none { it.binder == c.binder }) {
            clients.add(c)
            runCatching { c.binder.linkToDeath({ Handler(Looper.getMainLooper()).post { gone(c) } }, 0) }
        }
        quietTurn(before)
        if (!LinkBridge.signal(c, LinkBridge.STATUS, if (online) 1 else 0)) return gone(c)
        if (online) for (f in sticky.values) if (!LinkBridge.post(c, LinkBridge.FRAME, f)) return gone(c)
        // 界面回到前台: 连接可能在深睡里死了却没报关闭, 立刻探一次, 死了就带 since 重建
        probe()
    }

    private fun outgoing(text: String) {
        when (LinkBridge.typeOf(text)) {
            "watch" -> watching = !text.contains("\"subjects\":[]")
            "term_open", "term_attach" -> LinkBridge.sidOf(text)?.let(terms::add)
            "term_close" -> LinkBridge.sidOf(text)?.let(terms::remove)
        }
        send(text)
    }

    // 后台安静 (#2224): 第一个界面绑上先让服务端恢复界面帧, 最后一个走了让它只发消息; 连接不断
    private fun quietTurn(before: Int) {
        ui = clients.isNotEmpty()
        LinkPolicy.quietTurn(before, clients.size)?.let { send(Frames.quiet(it)) }
    }

    private fun gone(c: Messenger) {
        val before = clients.size
        if (!clients.removeAll { it.binder == c.binder }) return
        quietTurn(before)
        if (clients.isNotEmpty()) return
        if (watching && send("{\"t\":\"watch\",\"subjects\":[]}")) watching = false
        for (sid in terms) send("{\"t\":\"term_detach\",\"sid\":\"$sid\"}")
        terms.clear()
    }

    private companion object {
        val STICKY = setOf("probes", "hosts", "agents", "settings")
    }
}

/**
 * 界面这一侧: 绑上 [LinkService] 就走它那条连接; 绑不上 (服务起不来) 才用自己的 [LinkSocket] 兜底。
 * 对 ChatModel 来说和 LinkSocket 一样: start / stop / send / restart, 回调走同一个 Listener, 都在主线程。
 */
class UiLink(private val app: Application, private val listener: LinkSocket.Listener, private val own: LinkSocket, private val online: () -> Boolean = { false }) {
    @Volatile
    var shared = false
        private set
    @Volatile
    private var bound = false
    @Volatile
    private var service: Messenger? = null
    private val inbox = LinkBridge.Inbox()
    // 冷启动 (#1848): 主线程被首次组合占满几秒, 在线状态与帧用异步消息投递, 不排在帧同步屏障后面
    private val main = HandlerCompat.createAsync(Looper.getMainLooper())
    private val me = Messenger(HandlerCompat.createAsync(Looper.getMainLooper()) { m -> receive(m); true })
    // 绑定回调在后台线程收 (Android 10+): :link 一就绪就打招呼开始转帧, 不等主线程空出来
    private val binder = Executors.newSingleThreadExecutor()
    private val ownIfSlow = Runnable {
        if (!bound || service != null) return@Runnable
        com.hengxin.aioa.data.StartTrace.mark("绑 :link 慢, 界面先自己连")
        useOwn()
    }
    // 界面自己的连接在顶班: 绑上 :link 后也留着, 等 :link 报在线才收掉, 中间不掉线 (#1848)
    private var ownOn = false

    private fun useOwn() {
        ownOn = true
        own.start()
    }

    private val conn = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val s = Messenger(binder ?: return)
            if (!bound) return
            service = s
            shared = true
            com.hengxin.aioa.data.StartTrace.mark("界面绑上 :link")
            main.post { main.removeCallbacks(ownIfSlow) }
            if (!LinkBridge.signal(s, LinkBridge.HELLO, replyTo = me)) main.post(::fallback)
        }

        // :link 进程没了: 先自己连着, 系统重启服务后会再回调 onServiceConnected
        override fun onServiceDisconnected(name: ComponentName?) {
            main.post(::fallback)
        }
    }

    fun start() {
        // 切走后连接还留着 (UI_LINGER_MS 内) 又回到前台 (#2403): 不重绑也就没有打招呼时的探活, 单独探一次
        if (bound) return probe()
        val intent = Intent(app, LinkService::class.java)
        bound = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) app.bindService(intent, Context.BIND_AUTO_CREATE, binder, conn)
            else app.bindService(intent, conn, Context.BIND_AUTO_CREATE)
        }.getOrDefault(false)
        if (!bound) useOwn() else main.postDelayed(ownIfSlow, Constants.LINK_BIND_WAIT_MS)
    }

    fun stop() {
        main.removeCallbacks(ownIfSlow)
        if (bound) {
            service?.let { LinkBridge.signal(it, LinkBridge.BYE, replyTo = me) }
            runCatching { app.unbindService(conn) }
            bound = false
        }
        service = null
        shared = false
        ownOn = false
        own.stop()
    }

    fun send(text: String): Boolean {
        val s = service?.takeIf { !ownOn } ?: return own.send(text)
        return LinkBridge.post(s, LinkBridge.SEND, text, me)
    }

    /** 回到前台探活: 最近 UI_FRESH_MS 内有流量就免, 否则发 ping 等 pong, 死了带 since 重建 (同绑上时打招呼的探活)。 */
    fun probe() {
        val s = service?.takeIf { !ownOn }
        if (s == null) {
            own.check(Constants.UI_FRESH_MS) {}
            return
        }
        LinkBridge.signal(s, LinkBridge.PROBE, replyTo = me)
    }

    fun restart() {
        val s = service?.takeIf { !ownOn } ?: return own.restart()
        LinkBridge.signal(s, LinkBridge.RESTART, replyTo = me)
    }

    private fun fallback() {
        service = null
        shared = false
        listener.onStatus(false)
        if (bound) useOwn()
    }

    // 自己的连接顶班时: :link 报离线不转 (界面仍在线), 报在线就收掉自己的, 界面本来在线不再重复上线
    private fun status(on: Boolean) {
        if (!ownOn) return listener.onStatus(on)
        if (!on) return
        ownOn = false
        own.stop()
        com.hengxin.aioa.data.StartTrace.mark("收掉界面自己的连接")
        if (!online()) listener.onStatus(true)
    }

    private fun receive(m: Message) {
        when (m.what) {
            LinkBridge.STATUS -> {
                com.hengxin.aioa.data.StartTrace.mark("界面收到在线=${m.arg1 == 1}")
                status(m.arg1 == 1)
            }
            LinkBridge.FRAME -> inbox.take(m)?.let { text ->
                val t0 = android.os.SystemClock.uptimeMillis()
                com.hengxin.aioa.proto.Frames.parse(text)?.let(listener::onFrame)
                com.hengxin.aioa.data.StartTrace.mark("界面处理帧 ${LinkBridge.typeOf(text)} ${text.length}B ${android.os.SystemClock.uptimeMillis() - t0}ms")
            }
        }
    }
}
