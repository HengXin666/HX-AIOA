package com.hengxin.aioa.kit

import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// Agent 看板时间轴的换算 (#17938, 照 Orca「Bot 工作面板」timeline.ts, 同 Web ui/overview/bot-timeline.ts): 范围, 刻度, 合并相邻, 按时刻查值。

private const val HOUR = 3_600_000L

enum class BotRange(val label: String) { DAY("全天 24h"), WORK("工作时段"), H3("近 3h"), H6("近 6h") }

data class Period(val from: Long, val to: Long)
data class Tick(val f: Float, val label: String)
data class TlPart(val a: Long, val b: Long)
/** 屏上一块: 一段或几段挨得近的连起来; parts 是原始各段 (已裁到范围内)。 */
data class TlCluster(val a: Long, val b: Long, val parts: List<TlPart>)

const val ZOOM_MIN = 1f
const val ZOOM_MAX = 8f
/** 相邻两段在屏上间距不超过这么多像素 (dp 换算后) 就连成一块, 空档不计时。 */
const val MERGE_GAP_PX = 3f

fun zoomStep(z: Float): Float = if (z >= 4f) 1f else if (z < 2f) 2f else 4f
fun clampZoom(z: Float): Float = z.coerceIn(ZOOM_MIN, ZOOM_MAX)
fun wheelZoom(z: Float, delta: Float): Float = clampZoom(z * exp(-delta.coerceIn(-60f, 60f) * 0.006f))

fun windowFor(range: BotRange, now: Long): Period {
    val zero = bjDayStart(now)
    return when (range) {
        BotRange.DAY -> Period(zero, zero + 24 * HOUR)
        BotRange.WORK -> Period(zero + 8 * HOUR, zero + 20 * HOUR)
        // 同原作: 现在居中, 右半边留给接下来
        BotRange.H3 -> Period(now - 3 * HOUR, now + 3 * HOUR)
        BotRange.H6 -> Period(now - 6 * HOUR, now + 6 * HOUR)
    }
}

/** 拖到某刻的读数: 跨日写 昨日 / 明日, 现在之后写 未来 (同原作 probeTime)。 */
fun probeLabel(t: Long, now: Long): String {
    val day = bjDayStart(t) - bjDayStart(now)
    return (if (day < 0) "昨日 " else if (day > 0) "明日 " else "") + (if (t > now + 30_000) "未来 " else "") + bjHHmm(t)
}

fun fracOf(p: Period, t: Long): Float = (t - p.from).toFloat() / (p.to - p.from)
fun timeAt(p: Period, f: Float): Long = p.from + ((p.to - p.from) * f.coerceIn(0f, 1f)).roundToLong()

fun ticks(p: Period, widthPx: Float, density: Float): List<Tick> {
    val dp = widthPx / density
    val n = if (dp >= 1400) 24 else if (dp >= 900) 12 else if (dp >= 570) 6 else if (dp >= 310) 4 else 2
    return (0..n).map { i ->
        val t = p.from + (p.to - p.from) * i / n
        Tick(i.toFloat() / n, if (i == n && t == bjDayStart(t)) "24:00" else bjHHmm(t))
    }
}

fun clusters(parts: List<TlPart>, p: Period, widthPx: Float, gapPx: Float = MERGE_GAP_PX): List<TlCluster> {
    val pxPerMs = widthPx / (p.to - p.from)
    val out = mutableListOf<TlCluster>()
    parts.sortedBy { it.a }.forEach { s ->
        val a = max(s.a, p.from)
        val b = min(s.b, p.to)
        if (b < a || (b == a && s.a != s.b)) return@forEach
        val part = TlPart(a, b)
        val last = out.lastOrNull()
        if (last != null && (part.a - last.b) * pxPerMs <= gapPx) out[out.lastIndex] = TlCluster(last.a, max(last.b, part.b), last.parts + part)
        else out += TlCluster(part.a, part.b, listOf(part))
    }
    return out
}

/** 有效时长: 重叠只算一次, 空档不算。 */
fun effective(parts: List<TlPart>): Long {
    var sum = 0L
    var end = Long.MIN_VALUE
    parts.sortedBy { it.a }.forEach { s ->
        if (s.b <= end) return@forEach
        sum += s.b - max(s.a, end)
        end = s.b
    }
    return sum
}

fun partAt(parts: List<TlPart>, t: Long): TlPart? = parts.firstOrNull { it.a <= t && t <= it.b }

/** 以锚点 (占可见宽的比例) 为不动点从 z0 缩放到 z1 后的滚动位置。 */
fun anchoredScroll(scroll: Float, visible: Float, z0: Float, z1: Float, anchor: Float): Float {
    val x = scroll + visible * anchor
    return ((x / z0) * z1 - visible * anchor).coerceIn(0f, max(0f, visible * z1 - visible))
}

/** 一行的各段: 命令在跑时最后一段延到现在。 */
fun partsOf(r: BotRow, now: Long): List<TlPart> =
    r.segs.mapIndexed { i, (a, b) -> TlPart(a, if (i == r.segs.lastIndex && r.running) max(now, b) else b) }

fun span(ms: Long): String {
    val m = (ms + 30_000) / 60_000
    return when {
        m < 1 -> "不到 1 分钟"
        m < 60 -> "$m 分钟"
        else -> "${m / 60} 小时" + if (m % 60 > 0) " ${m % 60} 分" else ""
    }
}
