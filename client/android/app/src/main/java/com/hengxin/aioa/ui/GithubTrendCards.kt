package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.DataCard
import com.hengxin.hxui.FocusBars
import com.hengxin.hxui.StackBars
import com.hengxin.hxui.TrendChart
import com.hengxin.hxui.chartPalette
import kotlin.math.roundToInt

// GitHub 走势的数据卡 (布局 v2, refs/grok-cards.png): 提交只亮当前柱 + 均值虚线, PR / Issue 用堆叠柱分开 合入 / 新开 / 关闭, 评论是走势线 + avg。
// GitHub 页与单仓库页共用; 原来的双轴合一图 (TrendPanel) 收在 "详细图" 里
private const val TEN = 10f
private const val DAY_AT = 8

/** 横轴只标头, 中, 尾三格 (窄图放不下每格一个), 其余空串; 按天标 "23", 按周标 "11-23"。 */
fun sparseTicks(labels: List<String>, weekly: Boolean): List<String> {
    if (labels.isEmpty()) return emptyList()
    val keep = setOf(0, labels.lastIndex / 2, labels.lastIndex)
    return labels.mapIndexed { i, s -> if (i in keep) shortLabel(s, weekly) else "" }
}

private fun shortLabel(s: String, weekly: Boolean): String = if (weekly) trendAxis(s) else s.drop(DAY_AT).trimStart('0').ifEmpty { trendAxis(s) }

/** 均值, 保留一位小数 (空表为 0)。 */
fun meanOf(values: List<Int>): Float = if (values.isEmpty()) 0f else (values.sum() * TEN / values.size).roundToInt() / TEN

private fun oneDecimal(v: Float): String = if (v == v.roundToInt().toFloat()) v.roundToInt().toString() else "%.1f".format(v)

/**
 * 一组走势数据卡: 提交, PR, Issue, 评论; 某类整段都是 0 时那张不画 (提交总是画)。
 * range 是右上的范围 ("14 天" / "12 周"), received 给了就写进评论卡的说明。
 * failed (#2074): 上次拉取没拿到的部分 (GH_TREND_PARTS), 对应的卡写 "没拿到", 不画旧数。
 */
@Composable
fun TrendCards(points: List<GhTrendPoint>, weekly: Boolean, received: Int = 0, failed: Set<String> = emptySet()) {
    if (points.isEmpty()) return
    val c = Aioa.colors
    val pal = chartPalette()
    val range = if (weekly) "${points.size} 周" else "${points.size} 天"
    val per = if (weekly) "周均" else "日均"
    val ticks = sparseTicks(points.map { it.label }, weekly)
    val sum = points.fold(GhTrendPoint("")) { a, b -> a + b }
    val commits = points.map { it.commits }
    val best = points.maxByOrNull { it.commits }?.takeIf { it.commits > 0 }
    Column(verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        val avg = meanOf(commits)
        if (PART_COMMITS in failed) MissedCard(ICON_COMMIT, TITLE_COMMIT, range) else DataCard(
            ICON_COMMIT, TITLE_COMMIT, "${sum.commits}", unit = "次", meta = "$range · 次",
            delta = "$per ${oneDecimal(avg)}", caption = best?.let { "最多 ${trendAxis(it.label)} · ${it.commits} 次" } ?: "这段时间还没有提交",
            accent = pal.primary,
        ) { FocusBars(commits.map { it.toFloat() }, it, labels = ticks, target = avg.takeIf { a -> a > 0f }, fmt = ::oneDecimalInt) }
        if (PART_PRS in failed) MissedCard(ICON_PR, LABEL_PR, range)
        else if (sum.prOpened + sum.prMerged + sum.prClosed > 0) DataCard(
            ICON_PR, "PR", "${sum.prMerged}", unit = "合入", meta = range,
            delta = "新开 ${sum.prOpened}", caption = "没合入就关 ${sum.prClosed}", accent = pal.success,
        ) { StackBars(points.map { listOf(it.prMerged.toFloat(), it.prOpened.toFloat(), it.prClosed.toFloat()) }, listOf(pal.success, pal.accent, pal.danger), labels = ticks, legend = listOf("合入", "新开", "关闭")) }
        if (PART_ISSUES in failed) MissedCard(ICON_ISSUE, LABEL_ISSUE, range)
        else if (sum.issueOpened + sum.issueClosed + sum.issueDropped > 0) DataCard(
            ICON_ISSUE, LABEL_ISSUE, "${sum.issueClosed}", unit = "关闭", meta = range,
            delta = "新开 ${sum.issueOpened}", caption = "未完成就关 ${sum.issueDropped}", accent = pal.teal,
        ) { StackBars(points.map { listOf(it.issueClosed.toFloat(), it.issueOpened.toFloat(), it.issueDropped.toFloat()) }, listOf(pal.teal, pal.amber, pal.neutral), labels = ticks, legend = listOf("完成", "新开", "未完成")) }
        if (PART_COMMENTS in failed) MissedCard(ICON_COMMENT, TITLE_COMMENT, range)
        else if (sum.comments + sum.reviews > 0) {
            val cm = points.map { it.comments.toFloat() }
            DataCard(
                ICON_COMMENT, TITLE_COMMENT, "${sum.comments}", unit = "条", meta = "$range · 条",
                delta = if (sum.reviews > 0 && PART_REVIEWS !in failed) "评审 ${sum.reviews}" else null, deltaTone = c.textSecondary,
                caption = if (received > 0) "新开的 Issue / PR 收到 $received 条评论" else "PR 与 Issue 里我发的评论", accent = pal.amber,
            ) { TrendChart(cm, it, avg = meanOf(points.map { p -> p.comments }), lo = 0f) }
        }
    }
}

private const val ICON_COMMIT = "git-commit-horizontal"
private const val ICON_COMMENT = "message-square"
private const val TITLE_COMMIT = "提交"
private const val TITLE_COMMENT = "评论"
private const val PART_COMMITS = "commits"
private const val PART_PRS = "prs"
private const val PART_ISSUES = "issues"
private const val PART_COMMENTS = "comments"
private const val PART_REVIEWS = "reviews"

/** 这部分上次没拿到 (#2074): 同一张数据卡, 数字处写 "没拿到", 不画图。 */
@Composable
private fun MissedCard(icon: String, title: String, range: String) {
    DataCard(icon, title, MISSED, unit = "", meta = range, caption = "这部分上次没从 GitHub 拿到", accent = Aioa.colors.textSecondary) {}
}

private const val MISSED = "没拿到"

private fun oneDecimalInt(v: Float): String = oneDecimal((v * TEN).roundToInt() / TEN)
