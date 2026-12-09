package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BigNumber
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart

// 全局视图最多列几个仓库, 其余点进仓库列表看
private const val MAX_REPOS = 5
// 刻度条最多这么多格, 分支更多时按比例
private const val MAX_TICKS = 48
private const val MIN_TICKS = 12

@Composable
fun freshColor(f: Freshness): Color = when (f) {
    Freshness.FRESH -> Aioa.colors.success
    Freshness.AGING -> Aioa.colors.warning
    Freshness.STALE -> Aioa.colors.textSecondary
}

private fun freshLabel(f: Freshness): String = when (f) {
    Freshness.FRESH -> "$FRESH_DAYS 天内"
    Freshness.AGING -> "$FRESH_DAYS-$AGING_DAYS 天"
    Freshness.STALE -> "更久"
}

/**
 * 全局: 所有关注仓库里还没合入默认分支的分支 (布局 v2 活动卡排法): 大数字 + 按新鲜度分色的刻度条与图例,
 * 下面一组 KitRow 每个仓库一行 (条数, 最新的那条), 点进仓库的 "未合入"。
 */
@Composable
fun BranchBoard(b: GithubBranches, openRepo: (String) -> Unit) {
    if (!b.loaded) return
    val c = Aioa.colors
    val withAny = b.repos.filter { it.branches.isNotEmpty() }
    Card {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("git-branch", c.text, 15.dp)
            Text("未合入分支", c.text, GH_ROW_SP, Modifier.weight(1f))
            Text("${withAny.size} 个仓库", c.textSecondary, GH_META_SP)
        }
        b.error?.takeIf { b.repos.isEmpty() }?.let { Paragraph(it, c.danger, 13) }
        Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            BigNumber("${b.total}", "条")
            if (b.total == 0) Text("全部已合入", c.success, GH_META_SP)
        }
        if (b.total > 0) {
            val all = b.all
            val parts = Freshness.entries.map { f -> TickPart(all.count { freshnessOf(it.at) == f }.toFloat() / all.size, freshColor(f), freshLabel(f)) }
            TickMeter(parts, ticks = (all.size * 4).coerceIn(MIN_TICKS, MAX_TICKS))
            TickLegend(parts)
        }
    }
    if (withAny.isEmpty()) return
    KitRowGroup {
        withAny.take(MAX_REPOS).forEach { r ->
            val head = r.branches.maxByOrNull { it.at }
            val fresh = head?.let { freshnessOf(it.at) } ?: Freshness.STALE
            KitRow(
                r.repo.substringAfter('/'), head?.let { metaOf(it.name, ago(it.at)) }.orEmpty(),
                value = "${r.branches.size}", status = freshLabel(fresh), statusColor = freshColor(fresh),
                lead = { GlassGlyph("git-branch", freshColor(fresh)) }, end = { MetaChevron() }, onClick = { openRepo(r.repo) },
            )
        }
    }
    if (withAny.size > MAX_REPOS) Text("还有 ${withAny.size - MAX_REPOS} 个仓库, 在仓库列表里看", c.textSecondary, GH_META_SP)
}

/** 一行一个分支: 图标色是新鲜度 (CI 失败为红), 元信息是 PR 号, 谁, 多久前; 右侧 +独有 / -落后。点开浏览器看分支或 PR。 */
@Composable
fun OpenBranchRow(b: GhOpenBranch) {
    val c = Aioa.colors
    val context = LocalContext.current
    val tint = if (b.ci == CiStatus.FAILURE) c.danger else freshColor(freshnessOf(b.at))
    KitRow(
        b.name, metaOf(b.pr?.let { "#$it" }.orEmpty(), b.by, ago(b.at)),
        value = "+${b.ahead}", status = "落后 ${b.behind}", valueColor = c.success,
        statusColor = if (b.behind > 0) c.warning else c.textSecondary,
        lead = { GlassGlyph("git-branch", tint) }, onClick = { openUrl(context, b.prUrl ?: b.url) },
    )
}

/** 小标题行: 左边粗体标题, 右边可放芯片或一句说明; GitHub 页各段共用。 */
@Composable
fun GhHead(title: String, note: String = "", trailing: @Composable () -> Unit = {}) {
    val c = Aioa.colors
    Row(Modifier.padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.text, GH_ROW_SP, Modifier.weight(1f), FontWeight.SemiBold)
        if (note.isNotEmpty()) Text(note, c.textSecondary, GH_META_SP)
        trailing()
    }
}
