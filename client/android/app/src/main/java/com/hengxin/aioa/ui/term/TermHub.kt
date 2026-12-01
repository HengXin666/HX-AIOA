package com.hengxin.aioa.ui.term

import android.os.Handler
import android.os.Looper
import com.hengxin.aioa.data.LocalTally
import com.hengxin.aioa.data.Tally
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.ServerFrame
import java.util.Base64

/** 一个终端窗口: 收会话就绪, 输出字节 (base64), 断线重连中, 关闭原因。 */
interface TermSink {
    /** 打开或接回成功; trunc 表示断线期间的输出超过探针缓冲, 只补回了最近一段。 */
    fun ready(trunc: Boolean = false)
    fun data(b64: String)
    fun reconnecting(reason: String?)
    fun closed(reason: String?)
}

// 每收这么多字节回一次 term_ack (与 protocol TERM_ACK_EVERY 同值)
private const val ACK_EVERY = 64 * 1024L
// 断线时排队的输入上限, 超过丢最早的
private const val QUEUE_MAX = 64 * 1024
private const val RETRY_MIN_MS = 1_000L
private const val RETRY_MAX_MS = 15_000L
// 与探针默认保留时长一致: 断开超过这么久不再接回
private const val GIVE_UP_MS = 30 * 60_000L
// 发了 term_attach 这么久没回 ready / detach / close: 当作丢了, 重试
private const val ATTACH_TIMEOUT_MS = 10_000L
const val TXT_RECONNECTING = "重连中"
const val TXT_TRUNC = "断线期间输出过多, 只补回了最近 1 MB"
private const val TXT_GIVE_UP = "断开太久, 会话已结束"

/** 主线程定时器; 单测换成手动推进的。 */
fun interface Scheduler {
    fun after(ms: Long, task: () -> Unit)
}

private val mainScheduler = Scheduler { ms, task -> Handler(Looper.getMainLooper()).postDelayed(task, ms) }

/**
 * 终端会话路由 (#126): 按 sid 把服务端的帧分给打开的终端窗口。
 * 断线不关窗口: 探针那边会话保留 30 分钟, 重连后凭 term_ready 给的一次性凭证 term_attach 接回, 按输出字节序号补发并去重。
 */
class TermHub(
    private val send: (String) -> Boolean,
    private val scheduler: Scheduler = mainScheduler,
    private val now: () -> Long = System::currentTimeMillis,
    private val tally: (Tally, Long) -> Unit = { kind, n -> LocalTally.add(kind, n) },
) {
    private class Sess(val subject: String, val sink: TermSink, var cols: Int, var rows: Int) {
        var resume = ""
        // 已收到的输出字节数 = 下一块应有的序号
        var recv = 0L
        var acked = 0L
        var live = false
        var attaching = false
        var lostAt: Long? = null
        var retry = RETRY_MIN_MS
        val queue = ArrayDeque<String>()
        var queued = 0
    }

    private val sessions = mutableMapOf<String, Sess>()
    // 每个会话的文件操作; 帧只在会话接上时发
    private val files = mutableMapOf<String, TermFs>()

    fun fs(sid: String): TermFs = files.getOrPut(sid) { TermFs { o -> sessions[sid]?.live == true && send(o.put("sid", sid).toString()) } }
    // 每个会话的 Docker 操作 (dk_*, 同 fs_* 一样挂在会话上)
    private val dockers = mutableMapOf<String, TermDocker>()

    fun docker(sid: String): TermDocker = dockers.getOrPut(sid) { TermDocker { o -> sessions[sid]?.live == true && send(o.put("sid", sid).toString()) } }
    // 周报 (#140): 每个会话的开始时间, 关掉时把时长记进本机计数
    private val started = mutableMapOf<String, Long>()
    private var online = true

    /** kind 为 [TERM_KIND_DK] 是 Docker 页的会话 (#206): 不开 pty, 只给 dk_* 挂靠, 不计终端时长。 */
    fun open(sid: String, subject: String, ticket: String, cols: Int, rows: Int, sink: TermSink, kind: String? = null): Boolean {
        sessions[sid] = Sess(subject, sink, cols, rows)
        if (kind == null) {
            started[sid] = now()
            tally(Tally.TERM, 1)
        }
        return send(Frames.termOpen(sid, subject, ticket, cols, rows, kind))
    }

    fun input(sid: String, b64: String) {
        val s = sessions[sid] ?: return
        if (s.live && send(Frames.term(sid, b64))) return
        s.queue.addLast(b64)
        s.queued += b64.length
        while (s.queued > QUEUE_MAX && s.queue.size > 1) s.queued -= s.queue.removeFirst().length
    }

    fun resize(sid: String, cols: Int, rows: Int) {
        val s = sessions[sid] ?: return
        s.cols = cols
        s.rows = rows
        if (s.live) send(Frames.termResize(sid, cols, rows))
    }

    fun close(sid: String) {
        if (sessions.remove(sid) != null) send(Frames.termClose(sid))
        ended(sid)
    }

    /** 长连接断了: 窗口留着显示 "重连中", 会话在探针上保留。 */
    fun onOffline() {
        online = false
        for ((sid, s) in sessions) lose(sid, s, "连接断开")
    }

    /** 长连接回来了: 逐个接回。 */
    fun onOnline() {
        online = true
        for ((sid, s) in sessions.toList()) attach(sid, s)
    }

    fun onFrame(frame: ServerFrame): Boolean = when (frame) {
        is ServerFrame.TermReady -> true.also { ready(frame) }
        is ServerFrame.TermData -> true.also { data(frame) }
        is ServerFrame.TermDetach -> true.also { detached(frame.sid, frame.reason) }
        is ServerFrame.TermFile -> true.also { files[frame.sid]?.onFrame(frame.json) }
        is ServerFrame.TermDocker -> true.also { dockers[frame.sid]?.onFrame(frame.json) }
        is ServerFrame.TermClose -> true.also { sessions.remove(frame.sid)?.sink?.closed(frame.reason); ended(frame.sid) }
        else -> false
    }

    private fun ready(f: ServerFrame.TermReady) {
        val s = sessions[f.sid] ?: return
        f.resume?.let { s.resume = it }
        // 接回时从 from 开始补发; 首次打开 from 为 0
        if (f.from != null) s.recv = f.from
        s.acked = s.recv
        s.live = true
        s.attaching = false
        s.retry = RETRY_MIN_MS
        // 回一次 ack: 探针见到 ack 才开流控 (不回 ack 的旧客户端不受影响)
        send(Frames.termAck(f.sid, s.recv))
        s.sink.ready(f.trunc)
        while (s.queue.isNotEmpty()) {
            val b = s.queue.removeFirst()
            s.queued -= b.length
            send(Frames.term(f.sid, b))
        }
    }

    private fun data(f: ServerFrame.TermData) {
        val s = sessions[f.sid] ?: return
        var bytes = Base64.getDecoder().decode(f.d)
        if (f.seq != null) {
            val end = f.seq + bytes.size
            // 补发与实时输出重叠: 已收过的部分丢掉
            if (end <= s.recv) return
            if (f.seq < s.recv) bytes = bytes.copyOfRange((s.recv - f.seq).toInt(), bytes.size)
            s.recv = end
        } else {
            s.recv += bytes.size
        }
        s.sink.data(Base64.getEncoder().encodeToString(bytes))
        if (s.recv - s.acked >= ACK_EVERY) {
            s.acked = s.recv
            send(Frames.termAck(f.sid, s.recv))
        }
    }

    private fun detached(sid: String, reason: String?) {
        val s = sessions[sid] ?: return
        lose(sid, s, reason)
        schedule(sid, s)
    }

    private fun lose(sid: String, s: Sess, reason: String?) {
        if (s.live || s.lostAt == null) s.lostAt = now()
        s.live = false
        s.attaching = false
        files[sid]?.failAll("终端连接断开")
        dockers[sid]?.failAll("终端连接断开")
        s.sink.reconnecting(reason)
    }

    private fun schedule(sid: String, s: Sess) {
        val wait = s.retry
        s.retry = (s.retry * 2).coerceAtMost(RETRY_MAX_MS)
        scheduler.after(wait) { if (sessions[sid] === s && !s.live) attach(sid, s) }
    }

    private fun attach(sid: String, s: Sess) {
        if (!online || s.live || s.attaching) return
        if (s.resume.isEmpty()) return closeLocal(sid, s, "会话未就绪")
        if (now() - (s.lostAt ?: now()) > GIVE_UP_MS) return closeLocal(sid, s, TXT_GIVE_UP)
        s.attaching = true
        if (!send(Frames.termAttach(sid, s.subject, s.resume, s.recv, s.cols, s.rows))) {
            s.attaching = false
            return
        }
        scheduler.after(ATTACH_TIMEOUT_MS) {
            if (sessions[sid] === s && s.attaching) {
                s.attaching = false
                schedule(sid, s)
            }
        }
    }

    private fun closeLocal(sid: String, s: Sess, reason: String) {
        sessions.remove(sid)
        s.sink.closed(reason)
        ended(sid)
    }

    private fun ended(sid: String) {
        files.remove(sid)?.failAll("终端已关闭")
        dockers.remove(sid)?.failAll("终端已关闭")
        started.remove(sid)?.let { tally(Tally.TERM_MS, now() - it) }
    }
}
