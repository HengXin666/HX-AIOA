package com.hengxin.aioa.ui.mmb

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AdaptiveGrid
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.LiveDot
import com.hengxin.aioa.kit.PillButton
import com.hengxin.aioa.kit.ProgressBar
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ErrorNote
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private const val TICK_MS = 1000L
private const val ROW_TICK_MS = 30_000L
private const val FILTER_ALL = 0
private const val FILTER_DROP = 1
private const val FILTER_HIT = 2
private val ROW_MIN_CELL = 300.dp

/** 本地时钟, 每 step 毫秒走一次, 对齐到整秒; 看板不显示时不走。 */
@Composable
internal fun rememberNow(step: Long = TICK_MS): Long {
    val now by produceState(System.currentTimeMillis(), step) {
        while (true) {
            delay(step - System.currentTimeMillis() % TICK_MS)
            value = System.currentTimeMillis()
        }
    }
    return now
}

/** 同一天只显示时分秒, 跨天带上日期。 */
internal fun stamp(ts: Long, now: Long): String {
    val a = Calendar.getInstance().apply { timeInMillis = ts }
    val b = Calendar.getInstance().apply { timeInMillis = now }
    val sameDay = a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)
    return SimpleDateFormat(if (sameDay) "HH:mm:ss" else "MM-dd HH:mm", Locale.ROOT).format(Date(ts))
}

internal fun day(ts: Long): String = SimpleDateFormat("MM-dd", Locale.ROOT).format(Date(ts))

/** 报价链接交给系统: 装了京东, 淘宝等 App 的会直接在 App 里打开。 */
internal fun openOffer(context: Context, url: String): Boolean = runCatching {
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}.isSuccess

/**
 * 慢慢买比价看板 (组件类型 price_watch): 本轮采集进度 (秒级), 汇总, 监控项列表;
 * 宽屏时列表按可用宽度排成多列, 与其他工作台组件一样随面板宽度变化。
 */
@Composable
fun MmbBoard(state: MmbState, limit: Int) {
    val c = Aioa.colors
    val context = LocalContext.current
    LaunchedEffect(state) { state.ensure() }
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var adding by rememberSaveable { mutableStateOf(false) }
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    var filter by rememberSaveable { mutableStateOf(FILTER_ALL) }
    var open by rememberSaveable { mutableStateOf(setOf<String>()) }
    val err = state.error
    if (!state.loaded) return StateBody(if (err != null) CardState.Error(err) else CardState.Loading, onRetry = state::retry) {}
    if (adding) MmbEdit(null, { adding = false }) { state.save(it, true) }
    state.watches.firstOrNull { it.id == editing }?.let { w -> MmbEdit(w, { editing = null }) { state.save(it, false) } }
    state.watches.firstOrNull { it.id == removing }?.let { w -> MmbDelete(w, { removing = null }) { state.delete(w) } }
    val all = Mmb.sort(state.rows())
    val titles = all.associate { it.watch.id to it.watch.title }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        state.note?.let { ErrorNote(it, onDismiss = { state.note = null }) }
        RunHeader(state.run) { titles[it] }
        val (n, drops, hits) = Mmb.summary(all)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Chip("监控 $n 项", filter == FILTER_ALL) { filter = FILTER_ALL }
                Chip("降价 $drops 项", filter == FILTER_DROP) { filter = if (filter == FILTER_DROP) FILTER_ALL else FILTER_DROP }
                Chip("到价 $hits 项", filter == FILTER_HIT) { filter = if (filter == FILTER_HIT) FILTER_ALL else FILTER_HIT }
            }
            Spacer(Modifier.width(8.dp))
            PillButton("添加", ButtonStyle.Primary) { adding = true }
        }
        val shown = when (filter) {
            FILTER_DROP -> all.filter { it.dropped }
            FILTER_HIT -> all.filter { it.hit }
            else -> all
        }.take(limit)
        if (all.isEmpty()) return@Column StateBody(CardState.Empty, "还没有监控项, 点 添加 写个搜索词, 采集器下一轮就会去比价") {}
        if (shown.isEmpty()) return@Column Text(if (filter == FILTER_HIT) "还没有到价的" else "这一轮没有降价的", c.textSecondary, 13)
        val cur = state.run?.takeIf { it.state == Mmb.RUN_RUNNING }?.cur
        AdaptiveGrid(shown, minCell = ROW_MIN_CELL) { row ->
            val id = row.watch.id
            MmbItem(
                row, fetching = id == cur, expanded = id in open,
                onToggle = { open = if (id in open) open - id else open + id },
                onOn = { state.setOn(row.watch, it) },
                onEdit = { editing = id },
                onDelete = { removing = id },
                onOffer = { url -> if (!openOffer(context, url)) state.note = "没有能打开这个链接的应用" },
            )
        }
    }
}

/** 全局进度: 状态, 第 i / n 项, 正在采哪一项, 本轮开始, 最后更新 (每秒走), 下一轮, 超过 2 小时没动时告警。 */
@Composable
private fun RunHeader(run: MmbRun?, title: (String) -> String?) {
    val c = Aioa.colors
    if (run == null) return Text("采集器还没上报过进度, 开始采集后这里实时显示。", c.textSecondary, 13, maxLines = 2)
    val now = rememberNow()
    val (label, tone) = when (run.state) {
        Mmb.RUN_RUNNING -> "采集中" to c.success
        Mmb.RUN_ERROR -> "出错" to c.danger
        else -> "空闲" to c.textSecondary
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (run.state == Mmb.RUN_RUNNING) LiveDot(tone, 6.dp) else Dot(tone)
            Spacer(Modifier.width(6.dp))
            Text(label, tone, 15, weight = FontWeight.SemiBold)
            Spacer(Modifier.width(8.dp))
            Text("第 ${run.i} / ${run.n} 项", c.text, 13)
            Spacer(Modifier.weight(1f))
            Text("最后更新 ${Mmb.agoText(run.at, now)}", c.textSecondary, 12)
        }
        ProgressBar(if (run.n > 0) run.i.toFloat() / run.n else 0f)
        if (run.state == Mmb.RUN_RUNNING) run.cur?.let { id -> Text("正在采: ${title(id) ?: id}", c.text, 13) }
        val next = run.next?.let { " · 下一轮 ${stamp(it, now)} (${Mmb.untilText(it, now)})" }.orEmpty()
        if (run.started > 0) Text("本轮开始 ${stamp(run.started, now)}$next", c.textSecondary, 12, maxLines = 2)
        if (run.state == Mmb.RUN_ERROR) run.err?.let { Text(it, c.danger, 12, maxLines = 3) }
        if (Mmb.stale(run, now)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon("alert-triangle", c.warning, 14.dp)
                Spacer(Modifier.width(4.dp))
                Text("超过 2 小时没有新进度, 采集器可能停了", c.warning, 12)
            }
        }
    }
}
