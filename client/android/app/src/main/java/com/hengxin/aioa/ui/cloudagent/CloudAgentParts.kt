package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ProgressLine
import com.hengxin.aioa.kit.Text
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

// 额度条, 状态颜色, 时间与数值格式; 与 Web ui/cloudagent/util.ts, Quota.tsx 同一套规则
private const val WARN = 70.0
private const val CRIT = 90.0
private val UNITS = listOf(1e9 to "B", 1e6 to "M", 1e3 to "K")

internal fun short(n: Double): String {
    for ((v, u) in UNITS) if (abs(n) >= v) return "%.1f".format(n / v).removeSuffix(".0") + u
    return if (n == n.toLong().toDouble()) n.toLong().toString() else "%.1f".format(n)
}

/** 时间戳 -> "11-29 18:30"; 今天只显示时分; 0 为空。 */
internal fun when0(ms: Long): String {
    if (ms <= 0) return ""
    val d = Calendar.getInstance().apply { timeInMillis = ms }
    val now = Calendar.getInstance()
    val today = d.get(Calendar.YEAR) == now.get(Calendar.YEAR) && d.get(Calendar.DAY_OF_YEAR) == now.get(Calendar.DAY_OF_YEAR)
    return SimpleDateFormat(if (today) "HH:mm" else "MM-dd HH:mm", Locale.CHINA).format(Date(ms))
}

/** 远端的状态字符串不固定, 只认几类常见词。 */
@Composable
internal fun statusColor(s: String?): Color {
    val c = Aioa.colors
    val v = s.orEmpty().lowercase()
    return when {
        Regex("run|work|busy|think|生成|执行").containsMatchIn(v) -> c.accent
        Regex("err|fail|错误|失败").containsMatchIn(v) -> c.danger
        Regex("wait|pend|queue|等待").containsMatchIn(v) -> c.warning
        Regex("idle|online|ready|空闲|在线|done").containsMatchIn(v) -> c.success
        else -> c.textSecondary
    }
}

@Composable
internal fun QuotaBar(m: CaMeter) {
    val c = Aioa.colors
    val p = m.percent.coerceIn(0.0, PERCENT)
    val tone = when {
        p >= CRIT -> c.danger
        p >= WARN -> c.warning
        else -> c.textSecondary
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row {
            Text(m.label, c.text, 12, Modifier.weight(1f))
            val v = if (m.unit == "percent") "${p.roundToInt()}%" else "${short(m.used)} / ${short(m.limit)} · ${p.roundToInt()}%"
            Text(v, tone, 12)
        }
        ProgressLine((p / PERCENT).toFloat())
        if (m.resetAt > 0) Text("${when0(m.resetAt)} 重置", c.textSecondary, 11)
    }
}
