package com.hengxin.aioa.link

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.pm.PackageInfoCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.NetRecheck
import com.hengxin.aioa.proto.ServerFrame
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

// 单条长连接: 优先连 v1 流, 服务端还没有 v1 (握手 404) 时退回旧 /ws; 网络切换立即重连, 失败指数退避
// pingSec 为 0 时不开 OkHttp 协议 ping, 心跳完全交给看门狗的 check, 一条连接只有一个心跳来源
class LinkSocket(
    private val context: Context,
    private val device: String,
    private val since: () -> Long,
    private val listener: Listener,
    private val forLink: Boolean,
    private val pingSec: Long = Constants.UI_PING_INTERVAL_SEC,
    // 界面进程的连接: 日志加前缀, 不计入后台连接统计
    private val ui: Boolean = false,
    // :link 此刻没有界面绑着: 建连带 quiet=1, 服务端不发界面专用的流式帧 (#2224)
    private val quiet: () -> Boolean = { false },
    // 省电策略 (link.power.policy): 醒着的保活与后台退避上限按档位; 界面进程用默认的正常档
    private val power: () -> LinkPowerPolicy = { LinkPower.policy(PowerState()) },
) {
    interface Listener {
        fun onFrame(frame: ServerFrame)
        fun onStatus(online: Boolean)
        /** 断开, 在 onStatus(false) 之前回调; reclaimed = 空闲超过边缘上限后的正常回收, 不是节点或网络坏了。 */
        fun onDrop(reclaimed: Boolean) {}
        /** 原样的文本帧 (含解析不了的), 在 onFrame 之前回调; :link 用它转给绑上来的界面 (#1301)。 */
        fun onText(text: String) {}
        fun onNetwork() {}
    }

    /** 一次健康检查的结论, 看门狗据此调整心跳间隔并决定何时释放唤醒锁。 */
    enum class Probe { ALIVE, SKIPPED, DEAD, OFFLINE }

    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    // 构建号 = versionCode = Release 标签 android-N 的 N, 握手时带上, 服务端按它过滤插件界面 (#156)
    private val build by lazy { runCatching { PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0)) }.getOrDefault(0L) }
    // 建连 (含读配置, 探测本机代理端口) 放在后台线程, 回调统一切回主线程
    private val handler = Handler(worker.looper)
    private val main = Handler(Looper.getMainLooper())
    // 不用 OkHttp 协议 ping: 经代理时 pong 晚到一次就判整条连接失败。改为文本 ping 保活, 多次无数据才重连
    private val client = Net.base

    @Volatile
    private var socket: WebSocket? = null
    private val backoff = LinkPolicy.Backoff()

    @Volatile
    private var running = false
    // 以下状态只在 handler 线程读写
    private var open = false
    private var connectAt = 0L
    private var probeAt = 0L
    private var lastPong = 0L
    private var probeDone: ((Probe) -> Unit)? = null
    // 旧服务端没有 v1 流时置位, 本进程内不再尝试 v1
    private var legacy = false

    @Volatile
    private var lastRx = 0L
    private val reconnectTask = Runnable { connect() }
    private val probeCheck = Runnable { verifyProbe() }
    private val keepAlive = Runnable { keepAlive() }
    private val edgeKeep = Runnable { edgeKeep() }

    // 默认网络上次看到的地址 (#2403 换网探活), 只在 handler 线程读写
    private var addrs: Pair<Network, Set<String>>? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            handler.post { log("网络可用"); reconnectNow() }
            main.post { listener.onNetwork() }
        }

        // 同一个默认网络地址变了 (#2403, 同 Web 换网探活): 不等心跳, 当场发 ping, 5 秒没 pong 就带 since 重建补拉
        override fun onLinkPropertiesChanged(network: Network, lp: LinkProperties) {
            val now = lp.linkAddresses.map { it.toString() }.toSet()
            handler.post {
                val before = addrs?.takeIf { it.first == network }?.second
                addrs = network to now
                if (!NetRecheck.changed(before, now)) return@post
                log("网络地址变了, 探活")
                check(0L) { if (it == Probe.DEAD) log("换网探活: 连接已死, 已重连") }
            }
        }

        override fun onLost(network: Network) {
            handler.post { log("网络断开") }
        }
    }

    // 注册网络回调时系统会立刻回调一次 onAvailable, 由它发起首次连接
    fun start() {
        if (running) return
        running = true
        connectivity.registerDefaultNetworkCallback(networkCallback)
    }

    fun stop() {
        if (!running) return
        running = false
        connectivity.unregisterNetworkCallback(networkCallback)
        handler.removeCallbacks(reconnectTask)
        handler.removeCallbacks(keepAlive)
        handler.removeCallbacks(edgeKeep)
        socket?.close(Constants.NORMAL_CLOSE, null)
        socket = null
    }

    fun send(text: String): Boolean = socket?.send(text) ?: false

    // 代理可用性变化后调用, 让连接按新路径重建
    fun restart() {
        handler.post { log("代理路径变化, 重建连接"); reconnectNow() }
    }

    /** 距上次收到任何数据的毫秒数, 用它判断 NAT 映射是否刚被刷新过。 */
    fun idleMs(): Long = SystemClock.elapsedRealtime() - lastRx

    // 看门狗 / 亮屏调用: 最近有流量免探测; 空闲未到边缘上限就发文本 ping 等 pong; 超过上限或离线太久直接重建
    fun check(skipIdleMs: Long, done: (Probe) -> Unit) = handler.post {
        if (!running) return@post done(Probe.OFFLINE)
        val now = SystemClock.elapsedRealtime()
        val idle = now - lastRx
        when (LinkPolicy.onWake(open, idle, now - connectAt, skipIdleMs)) {
            LinkPolicy.Wake.SKIP -> done(Probe.SKIPPED)
            LinkPolicy.Wake.PROBE -> probe(now, done)
            LinkPolicy.Wake.RECONNECT -> {
                if (open) {
                    log("看门狗: 空闲 ${idle / MS_PER_SEC}s 超过边缘上限, 连接已被回收, 重建")
                    if (!ui) LinkStats.hit(LinkStats.Key.IDLE_CLOSE)
                } else {
                    log("看门狗: 当前离线, 立即重连")
                }
                reconnectNow()
                done(Probe.OFFLINE)
            }
            LinkPolicy.Wake.WAIT -> done(Probe.OFFLINE)
        }
    }

    private fun probe(now: Long, done: (Probe) -> Unit) {
        probeAt = now
        if (socket?.send(Frames.PING) != true) {
            log("看门狗: 发送探测失败, 重连")
            reconnectNow()
            return done(Probe.DEAD)
        }
        probeDone?.invoke(Probe.SKIPPED)
        probeDone = done
        handler.removeCallbacks(probeCheck)
        handler.postDelayed(probeCheck, Constants.PROBE_TIMEOUT_MS)
    }

    private fun onPong() {
        lastPong = SystemClock.elapsedRealtime()
        val done = probeDone ?: return
        probeDone = null
        handler.removeCallbacks(probeCheck)
        done(Probe.ALIVE)
    }

    private fun verifyProbe() {
        val done = probeDone
        probeDone = null
        if (!running || !open) return done?.invoke(Probe.OFFLINE) ?: Unit
        if (lastPong >= probeAt) return done?.invoke(Probe.ALIVE) ?: Unit
        log("看门狗: ${Constants.PROBE_TIMEOUT_MS / MS_PER_SEC}s 内没收到 pong, 连接已死, 重连")
        reconnectNow()
        done?.invoke(Probe.DEAD)
    }

    // 前台保活: 空闲满一个间隔发文本 ping, 连续多个间隔收不到任何数据 (含 pong) 才判定断线
    private fun keepAlive() {
        if (!running || !open || pingSec <= 0) return
        val intervalMs = pingSec * MS_PER_SEC
        val idle = idleMs()
        if (idle > intervalMs * Constants.UI_DEAD_INTERVALS) {
            log("${idle / MS_PER_SEC}s 没有收到数据, 重连")
            return reconnectNow()
        }
        if (idle >= intervalMs) socket?.send(Frames.PING)
        handler.postDelayed(keepAlive, intervalMs)
    }

    // :link 保活 (#149): Handler 计时在深睡时停走, 只在 CPU 本来醒着时让连接不被边缘 100 秒回收
    private fun edgeKeep() {
        if (!running || !open) return
        val (ping, next) = LinkPolicy.keepAlive(idleMs())
        if (ping && power().awakePing) socket?.send(Frames.PING)
        handler.postDelayed(edgeKeep, next)
    }

    private fun background(): Boolean = !com.hengxin.aioa.AioaApp.uiForeground(context.applicationContext as android.app.Application)

    private fun log(event: String) {
        // 后台连接的记录标上 App 当时是否打开, 方便区分 "打开 App 时的重连" 与 "后台自己的重连"
        val app = context.applicationContext as android.app.Application
        val line = if (ui) "${DebugReport.UI_PREFIX} $event" else "$event ${if (com.hengxin.aioa.AioaApp.uiForeground(app)) DebugReport.FG else DebugReport.BG}"
        com.hengxin.aioa.data.StartTrace.mark("连接 $line")
        LinkLog.add(context, line)
    }

    private fun reconnectNow() {
        if (!running) return
        handler.removeCallbacks(reconnectTask)
        backoff.reset()
        connect()
    }

    private fun connect() {
        if (!running) return
        socket?.cancel()
        socket = null
        open = false
        handler.removeCallbacks(probeCheck)
        handler.removeCallbacks(keepAlive)
        handler.removeCallbacks(edgeKeep)
        probeDone?.invoke(Probe.OFFLINE)
        probeDone = null
        connectAt = SystemClock.elapsedRealtime()
        val config = ConfigStore.load(context) ?: return log("未配置服务端, 不连接")
        val base = runCatching { config.server.toHttpUrl() }.getOrNull() ?: return log("服务端地址无效")
        val builder = base.newBuilder()
        if (legacy) {
            builder.addPathSegment(Constants.WS_PATH)
        } else {
            builder.addPathSegments(Constants.STREAM_PATH).addQueryParameter(Constants.QUERY_ROLE, Constants.ROLE_CLIENT)
                .addQueryParameter(Constants.QUERY_PROTOCOL, Constants.PROTOCOL_VERSION.toString())
                .addQueryParameter(Constants.QUERY_CLIENT, Constants.CLIENT_ANDROID)
                .addQueryParameter(Constants.QUERY_CLIENT_BUILD, build.toString())
        }
        val url = builder
            .addQueryParameter(Constants.QUERY_TOKEN, Auth.bearer(context, config))
            .addQueryParameter(Constants.QUERY_DEVICE, device)
            .addQueryParameter(Constants.QUERY_SINCE, since().toString())
            .apply { if (quiet()) addQueryParameter(Constants.QUERY_QUIET, Constants.QUIET_ON) }
            .build()
        val proxy = Net.proxy(context, forLink)
        val route = if (proxy.type() == java.net.Proxy.Type.DIRECT) "直连" else "代理"
        log("开始连接 ($route, ${if (legacy) "旧 /ws" else "v1"})")
        val routed = client.newBuilder().proxy(proxy).build()
        socket = routed.newWebSocket(Request.Builder().url(url).build(), SocketListener())
    }

    private fun scheduleReconnect() {
        if (!running) return
        handler.removeCallbacks(reconnectTask)
        val wait = backoff.next(background(), power().bgBackoffCapMs)
        handler.postDelayed(reconnectTask, wait)
        log("${wait}ms 后重连")
    }

    private inner class SocketListener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            handler.post {
                if (webSocket !== socket) return@post
                open = true
                lastRx = SystemClock.elapsedRealtime()
                backoff.reset()
                if (!ui) LinkStats.hit(LinkStats.Key.CONNECT)
                log("已连接")
                handler.removeCallbacks(keepAlive)
                handler.removeCallbacks(edgeKeep)
                if (pingSec > 0) handler.postDelayed(keepAlive, pingSec * MS_PER_SEC)
                else if (forLink) handler.postDelayed(edgeKeep, Constants.LINK_KEEPALIVE_MS)
            }
            main.post { listener.onStatus(true) }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            lastRx = SystemClock.elapsedRealtime()
            if (text == Frames.PONG) {
                handler.post { onPong() }
                return
            }
            val frame = Frames.parse(text)
            main.post {
                listener.onText(text)
                if (frame != null) listener.onFrame(frame)
            }
        }

        // 服务端发来关闭帧后必须回应, 否则 OkHttp 会一直挂着这条半关闭的连接, 永远等不到 onClosed
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(Constants.NORMAL_CLOSE, null)
            lost(webSocket, "服务端关闭 $code $reason")
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket, "已关闭 $code $reason")

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (response?.code == HTTP_NOT_FOUND && !legacy) {
                handler.post { if (webSocket === socket) legacy = true }
            }
            lost(webSocket, "连接失败: ${response?.code?.let { "HTTP $it " }.orEmpty()}${t.javaClass.simpleName} ${t.message.orEmpty()}")
        }

        private fun lost(webSocket: WebSocket, why: String) {
            handler.post {
                if (webSocket !== socket) return@post
                val idle = idleMs()
                // 空闲超过边缘上限后才读到的关闭是正常回收 (#149): 不算异常断线, 不进失败转发, 直接重建
                val reclaimed = open && LinkPolicy.idleClosed(idle)
                if (reclaimed) log("空闲 ${idle / MS_PER_SEC}s 后连接被边缘回收 (${why.substringAfter(": ").trim()}), 重建") else log(why)
                if (!ui && open) LinkStats.hit(if (reclaimed) LinkStats.Key.IDLE_CLOSE else LinkStats.Key.DISCONNECT)
                handler.removeCallbacks(keepAlive)
                handler.removeCallbacks(edgeKeep)
                socket = null
                open = false
                probeDone?.invoke(Probe.DEAD)
                probeDone = null
                main.post {
                    listener.onDrop(reclaimed)
                    listener.onStatus(false)
                }
                when {
                    !reclaimed -> scheduleReconnect()
                    power().awakePing -> reconnectNow()
                    // 省电档不发醒着的保活, 回收后立刻重建只会每 100 秒建连一次; 交给看门狗, 亮屏与网络回调
                    else -> log("省电: 空闲回收后不立即重建, 等下次看门狗或亮屏")
                }
            }
        }
    }

    private companion object {
        const val MS_PER_SEC = 1000L
        const val HTTP_NOT_FOUND = 404
        val worker: HandlerThread by lazy { HandlerThread("link-socket").apply { start() } }
    }
}
