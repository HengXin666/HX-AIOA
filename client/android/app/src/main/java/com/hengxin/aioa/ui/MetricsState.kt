package com.hengxin.aioa.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.MetricPoint
import com.hengxin.aioa.proto.ServerFrame

private const val KEEP_POINTS = 120
private const val STAGE_RESTART = "restart"
private const val STAGE_ERROR = "error"

/** "更新探针" 之后的结果提示: 下载中不打扰, 换好重启与失败各说一句; 完成看主机卡片的版本号。 */
fun probeUpdateNote(f: ServerFrame.ProbeUpdate): String? = when (f.stage) {
    STAGE_RESTART -> "${f.subject} 新版已就绪, 正在重启"
    STAGE_ERROR -> "${f.subject} 探针更新失败, 旧版继续在跑" + (f.err?.let { ": $it" } ?: "")
    else -> null
}

/** 实时指标的界面状态: 在线探针列表 + 每个主体最近的点。只在资源页可见时 watch, 离开即取消。 */
class MetricsState(private val sendWatch: (List<String>) -> Boolean) {
    var probes by mutableStateOf<List<String>>(emptyList())
        private set
    val samples = mutableStateMapOf<String, List<MetricPoint>>()
    var hosts by mutableStateOf<List<HostCard>>(emptyList())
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
            true
        }
        is ServerFrame.Metric -> {
            val merged = if (frame.history) frame.points else samples[frame.subject].orEmpty() + frame.points
            samples[frame.subject] = merged.takeLast(KEEP_POINTS)
            true
        }
        is ServerFrame.ProbeUpdate -> {
            probeUpdateNote(frame)?.let { Capsule.show(it, long = frame.stage == STAGE_ERROR) }
            true
        }
        else -> false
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
