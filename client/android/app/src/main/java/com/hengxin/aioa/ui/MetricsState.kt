package com.hengxin.aioa.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.hxui.kitToast
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.MetricPoint
import com.hengxin.aioa.proto.ProbeHost
import com.hengxin.aioa.proto.ProbeStatus
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.UpdRun
import com.hengxin.aioa.proto.UpdOffer
import com.hengxin.aioa.proto.UpdState
import com.hengxin.aioa.proto.hostLabel
import com.hengxin.aioa.ui.res.HostBuffer

// 与 Web METRIC_KEEP 同值: 探针 watch 时一次推来最近 1440 个一分钟点 (history), 主机详情的 1h / 6h / 24h 走势都切这一份, 不另取
private const val KEEP_POINTS = 1_440

/** 探针上报阶段时的一句提示: 下载中不打扰, 换好重启与失败各说一句; 完成看主机卡片的版本号; label 是主机卡上的写法 */
fun probeUpdateNote(s: ProbeStatus, label: String): String? = when (s.stage) {
    UpdState.RESTART -> "$label 新版已就绪, 正在重启"
    UpdState.ERROR -> "$label 探针更新失败, 旧版继续在跑" + (s.err?.let { ": $it" } ?: "")
    else -> null
}

/** 实时指标的界面状态: 在线探针列表 + 每个主体最近的点。只在资源页可见时 watch, 离开即取消。 */
class MetricsState(private val sendWatch: (List<String>) -> Boolean) {
    var probes by mutableStateOf<List<String>>(emptyList())
        private set
    val samples = mutableStateMapOf<String, List<MetricPoint>>()
    var hosts by mutableStateOf<List<HostCard>>(emptyList())
        private set

    /** 正在进行或刚结束的一键更新 (#488); 关掉前一直在主机区顶上。 */
    var run by mutableStateOf<UpdRun?>(null)
        private set

    /** 主机区顶上的提示条被收起时的键 (UpdOffer.key / UpdRun.key); 键变了才再出现 */
    var hiddenBar by mutableStateOf<String?>(null)
        private set

    // 界面当前想看的主体; 断线重连后按它重新声明
    private var watching: List<String> = emptyList()

    fun watch(subjects: List<String>) {
        watching = subjects
        sendWatch(subjects)
    }

    fun onOnline() {
        if (watching.isNotEmpty()) sendWatch(watching)
    }

    fun onFrame(frame: ServerFrame): Boolean = when (frame) {
        is ServerFrame.Probes -> {
            probes = frame.subjects
            true
        }
        is ServerFrame.Hosts -> {
            hosts = frame.hosts
            tick(System.currentTimeMillis())
            true
        }
        is ServerFrame.Metric -> {
            val merged = if (frame.history) frame.points else samples[frame.subject].orEmpty() + frame.points
            samples[frame.subject] = merged.takeLast(KEEP_POINTS)
            true
        }
        is ServerFrame.ProbeUpdate -> {
            val s = frame.status
            val cur = run
            // 批量更新的进度在主机区顶上看; 单台 (或不是从这里发起的) 才弹一句
            if (cur == null || !cur.has(s.subject) || cur.items.size == 1) probeUpdateNote(s, labelOf(s.subject))?.let { kitToast(it, long = s.stage == UpdState.ERROR) }
            run = cur?.onStatus(s)
            true
        }
        else -> false
    }

    /** 页面关心的主机字段; 正在换新版的主机重启那几秒仍按在线算。 */
    fun probeHosts(): List<ProbeHost> {
        val on = probes.toSet()
        val cards = hosts.map { h -> probeHost(h, h.online || h.subject in on || run?.updating(h.subject) == true) }
        return cards + probes.filter { s -> hosts.none { it.subject == s } }.map { ProbeHost(it, true, null) }
    }

    fun probeHost(h: HostCard, online: Boolean = h.online) =
        ProbeHost(h.subject, online, h.pv, legacy = h.pv == null && h.hostname != null, label = hostLabel(h.hostname, h.subject))

    fun labelOf(subject: String): String = hosts.firstOrNull { it.subject == subject }?.let { hostLabel(it.hostname, it.subject) } ?: hostLabel(null, subject)

    fun startUpdate(subjects: List<String>, now: Long) {
        run = UpdRun.start(subjects, now)
        hiddenBar = null
    }

    fun updateFailed(subject: String, err: String) {
        run = run?.sendFailed(subject, err)
    }

    /** 失败的几台重新开始计时, 返回要重发的主体。 */
    fun retryFailed(now: Long): List<String> {
        val (next, again) = run?.retryFailed(now) ?: return emptyList()
        run = next
        return again
    }

    fun tick(now: Long) {
        val cur = run ?: return
        if (!cur.over) run = cur.check(probeHosts().associateBy { it.subject }, now)
    }

    /** 收起提示条: 进行中只是不显示 (更新照常, 结束后结果再出现); 结束的更新清掉, 剩下的提示一并收起 */
    fun hideBar() {
        val cur = run
        if (cur != null && !cur.over) {
            hiddenBar = cur.key
            return
        }
        run = null
        hiddenBar = UpdOffer.of(probeHosts())?.key
    }

    /** 服务端解析好的当前值: 同一时刻的字段合并, 更新的点追加, 不打乱实时推送的序列。 */
    fun prime(subject: String, point: MetricPoint) {
        val cur = samples[subject].orEmpty()
        val last = cur.lastOrNull()
        samples[subject] = when {
            last == null || last.ts < point.ts -> (cur + point).takeLast(KEEP_POINTS)
            last.ts == point.ts -> cur.dropLast(1) + last.copy(values = last.values + point.values)
            else -> return
        }
    }

    /** 主机详情走势用的缓冲 (#167): 时刻从旧到新, 每个字段一列, 那一刻没报的字段是 null */
    fun buffer(subject: String): HostBuffer {
        val pts = samples[subject].orEmpty()
        val keys = pts.flatMap { it.values.keys }.toSet()
        return HostBuffer(pts.map { it.ts }, keys.associateWith { k -> pts.map { it.values[k] } })
    }

    fun series(subject: String, key: String): List<Pair<Long, Float>> =
        samples[subject].orEmpty().mapNotNull { p -> p.values[key]?.let { p.ts to it.toFloat() } }
}
