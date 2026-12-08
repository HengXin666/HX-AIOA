package com.hengxin.aioa.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.MetricPoint
import com.hengxin.aioa.proto.ProbeHost
import com.hengxin.aioa.proto.ProbeStatus
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.UpdRun
import com.hengxin.aioa.proto.UpdState

private const val KEEP_POINTS = 120

/** 探针上报阶段时的一句提示: 下载中不打扰, 换好重启与失败各说一句; 完成看主机卡片的版本号。 */
fun probeUpdateNote(s: ProbeStatus): String? = when (s.stage) {
    UpdState.RESTART -> "${s.subject} 新版已就绪, 正在重启"
    UpdState.ERROR -> "${s.subject} 探针更新失败, 旧版继续在跑" + (s.err?.let { ": $it" } ?: "")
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
            if (cur == null || !cur.has(s.subject) || cur.items.size == 1) probeUpdateNote(s)?.let { Capsule.show(it, long = s.stage == UpdState.ERROR) }
            run = cur?.onStatus(s)
            true
        }
        else -> false
    }

    /** 页面关心的主机字段; 正在换新版的主机重启那几秒仍按在线算。 */
    fun probeHosts(): List<ProbeHost> {
        val on = probes.toSet()
        val cards = hosts.map { h ->
            ProbeHost(h.subject, h.online || h.subject in on || run?.updating(h.subject) == true, h.pv, legacy = h.pv == null && h.hostname != null)
        }
        return cards + probes.filter { s -> hosts.none { it.subject == s } }.map { ProbeHost(it, true, null) }
    }

    fun startUpdate(subjects: List<String>, now: Long) {
        run = UpdRun.start(subjects, now)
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

    fun dismissUpdate() {
        run = null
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

    fun series(subject: String, key: String): List<Pair<Long, Float>> =
        samples[subject].orEmpty().mapNotNull { p -> p.values[key]?.let { p.ts to it.toFloat() } }
}
