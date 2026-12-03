package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.BigReadout
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import com.hengxin.aioa.kit.AlertDialog
import androidx.compose.material3.OutlinedTextField
import com.hengxin.aioa.kit.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Text
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

// 额度条, 状态颜色, 时间与数值格式, 输入弹窗; 与 Web ui/cloudagent/util.ts, Quota.tsx, runs.ts 同一套规则
// 剩余低于这些百分比时变色 (同 Web CA_QUOTA_WARN / CA_QUOTA_CRIT)
private const val LEFT_WARN = 30.0
private const val LEFT_CRIT = 10.0
private val UNITS = listOf(1e9 to "B", 1e6 to "M", 1e3 to "K")
private const val NAME_MAX = 80
// 进度条最短也露一点 (同 Web MIN_BAR)
private const val MIN_BAR = 0.015f
private const val BAND_TICKS = 40
private val BAND_H = 6.dp
private const val QUOTA_TICKS = 40
private val QUOTA_H = 14.dp
private const val QUOTA_SP = 28

internal fun short(n: Double): String {
    for ((v, u) in UNITS) if (abs(n) >= v) return "%.1f".format(Locale.US, n / v).removeSuffix(".0") + u
    return if (n == n.toLong().toDouble()) n.toLong().toString() else "%.1f".format(Locale.US, n)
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

// 一条发送的完成情况 (云端回调写回) 怎么显示
internal val RUN_TEXT = mapOf(RUN_RUNNING to "回复中", "done" to "已回复", "error" to "出错", "interrupted" to "被中断", "timeout" to "超时")

@Composable
internal fun runColor(status: String): Color {
    val c = Aioa.colors
    return when (status) {
        RUN_RUNNING -> c.accent
        "done" -> c.success
        "error" -> c.danger
        else -> c.warning
    }
}

@Composable
internal fun bandColor(b: QuotaBand): Color {
    val c = Aioa.colors
    return when (b) {
        QuotaBand.Healthy -> c.success
        QuotaBand.Watch, QuotaBand.Low -> c.warning
        QuotaBand.Critical -> c.danger
        QuotaBand.Unavailable -> c.textSecondary
    }
}

/** 列表行里的细额度刻度条 (TickMeter): 已用的格按分档上色; 还没取到时全是暗格。 */
@Composable
internal fun BandBar(state: QuotaState?, modifier: Modifier = Modifier) {
    val parts = if (state == null) emptyList() else listOf(TickPart(maxOf(state.used / PERCENT.toFloat(), MIN_BAR), bandColor(state.band)))
    TickMeter(parts, modifier, ticks = BAND_TICKS, height = BAND_H)
}

@Composable
internal fun QuotaBar(m: CaMeter) {
    val c = Aioa.colors
    val used = usedOf(m)
    val left = PERCENT - used
    val tone = when {
        left <= LEFT_CRIT -> c.danger
        left <= LEFT_WARN -> c.warning
        else -> c.textSecondary
    }
    // 活动卡读法: 小标签 + 细体大数字 (剩余) + 刻度条 (已用, 按剩余分档上色) + 一行用量与重置时间
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val v = if (m.unit == "percent") "已用 ${used.roundToInt()}%" else "${short(m.used)} / ${short(m.limit)} · 已用 ${used.roundToInt()}%"
        BigReadout(m.label, "${left.roundToInt()}", unit = "% 剩余", note = v + if (m.resetAt > 0) " · ${when0(m.resetAt)} 重置" else "", sizeSp = QUOTA_SP)
        TickMeter(listOf(TickPart((used / PERCENT).toFloat(), if (tone == c.textSecondary) c.text else tone)), ticks = QUOTA_TICKS, height = QUOTA_H)
    }
}

/** 单个账号的套餐与额度; loaded=false 加载中, q=null 取不到。 */
@Composable
internal fun AccountQuota(loaded: Boolean, q: CaQuotaAccount?) {
    val c = Aioa.colors
    when {
        !loaded -> StateBody(CardState.Loading) {}
        q == null -> StateBody(CardState.Empty, "额度暂时取不到", emptyIcon = "gauge") {}
        q.error != null -> StateBody(CardState.Error(q.error)) {}
        q.meters.isEmpty() -> StateBody(CardState.Empty, "云端没有给出额度", emptyIcon = "gauge") {}
        else -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { q.meters.forEach { QuotaBar(it) } }
    }
}

/** 一行输入的弹窗 (改名, 新建分组, 新建项目对话); onSubmit 抛错时弹窗不关, 错误由调用方提示。 */
@Composable
internal fun TextAsk(title: String, initial: String = "", placeholder: String = "", onSubmit: suspend (String) -> Unit, onClose: () -> Unit) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    var v by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onClose() },
        title = { Text(title, c.text, 18) },
        text = { OutlinedTextField(v, { if (it.length <= NAME_MAX) v = it }, Modifier.fillMaxWidth(), singleLine = true, placeholder = { Text(placeholder, c.textSecondary, 14) }) },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    runCatching { onSubmit(v.trim()) }.onSuccess { onClose() }
                    busy = false
                }
            }, enabled = !busy && v.isNotBlank() && v.trim() != initial) { Text("保存", c.accent, 14) }
        },
        dismissButton = { TextButton(onClose) { Text("取消", c.textSecondary, 14) } },
    )
}
