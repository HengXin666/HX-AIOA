package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/GithubPage, GithubHeat, GithubCiCard, GithubBranchBoard, GithubTrendCard(s), GithubMinePage, GithubRepoPage 的排法 (布局 v2)
private const val ROW_SP = 15
private const val META_SP = 12

@Composable
private fun Head(title: String, note: String = "", trailing: @Composable () -> Unit = {}) {
    val c = Aioa.colors
    Row(Modifier.padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.text, ROW_SP, Modifier.weight(1f), FontWeight.SemiBold)
        if (note.isNotEmpty()) Text(note, c.textSecondary, META_SP)
        trailing()
    }
}

@Composable
private fun GhRowShot(icon: String, title: String, meta: String, value: String = "", status: String = "", tint: androidx.compose.ui.graphics.Color = Aioa.colors.text, valueColor: androidx.compose.ui.graphics.Color = Aioa.colors.text) =
    KitRow(title, meta, value = value, status = status, valueColor = valueColor, lead = { GlassGlyph(icon, tint) }, onClick = {})

@Composable
private fun CiCard(ok: Int, failed: Int, scope: String, caption: String) {
    val c = Aioa.colors
    val n = (ok + failed).toFloat()
    DataCard("circle-play", "CI 成功率", "${ok * 100 / (ok + failed)}", unit = "%", meta = scope, delta = if (failed > 0) "$failed 失败" else "全部通过",
        deltaTone = if (failed > 0) c.danger else c.success, caption = caption, accent = chartPalette().green) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            RingMeter(listOf(TickPart(ok / n, c.success, "成功"), TickPart(failed / n, c.danger, "失败"))) { BigNumber("$ok/${ok + failed}", sizeSp = 17) }
        }
    }
}

/** GitHub 列表页上半: Actions 额度行 (#780, 点进额度子页), 热力卡, CI 成功率, 未合入分支, 走势数据卡。 */
@Composable
fun GithubListTopPage() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("GitHub", {}, action = PageAction("同步", "refresh-cw") {}) {
        GhQuotaEntryShot()
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon("flame", p.green, 15.dp)
                Text("提交热力", c.text, ROW_SP, Modifier.weight(1f))
                Text("近 140 天 · 次", c.textSecondary, META_SP)
            }
            Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                BigNumber("23", "次 本周")
                SoftTag("连续 6 天", c.success)
            }
            Text("最高 11-18 · 31 次 · 近 140 天 亮了 87 天, 共 642 次", c.textSecondary, META_SP)
            HeatCells(GH_HEAT, 7, p.green, Modifier.padding(top = 8.dp), highlight = 136)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("历史提交已覆盖到 2021-03-02", c.textSecondary, 11, Modifier.weight(1f))
                HeatScale(p.green)
            }
        }
        CiCard(5, 1, "各仓库最新一次", "6 个仓库 · 开放 4 PR · 7 Issue")
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon("git-branch", c.text, 15.dp)
                Text("未合入分支", c.text, ROW_SP, Modifier.weight(1f))
                Text("3 个仓库", c.textSecondary, META_SP)
            }
            BigNumber("7", "条", modifier = Modifier.padding(top = 6.dp))
            val parts = listOf(TickPart(3 / 7f, c.success, "3 天内"), TickPart(2 / 7f, c.warning, "3-14 天"), TickPart(2 / 7f, c.textSecondary, "更久"))
            TickMeter(parts, ticks = 28)
            TickLegend(parts)
        }
        Head("走势") { Chip("14 天", true) {}; Chip("12 周", false) {}; Chip("详细", false) {} }
        DataCard("git-commit-horizontal", "提交", "83", unit = "次", meta = "14 天 · 次", delta = "日均 5.9", caption = "最多 11-25 · 12 次", accent = p.primary) {
            FocusBars(GH_COMMITS, it, labels = GH_TICKS, target = 5.9f)
        }
        DataCard("git-pull-request", "PR", "13", unit = "合入", meta = "14 天", delta = "新开 7", caption = "绿是合入, 蓝是新开, 红是没合入就关 (1)", accent = p.success) {
            StackBars(GH_PR_STACKS, listOf(p.success, p.accent, p.danger), labels = GH_TICKS, legend = listOf("合入", "新开", "关闭"))
        }
    }
}

/** GitHub 列表页下半: Issue / 评论数据卡, 今天, 仓库 KitRowGroup。 */
@Composable
fun GithubListBottomPage() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("GitHub", {}, action = PageAction("同步", "refresh-cw") {}) {
        DataCard("circle-dot", "Issue", "8", unit = "关闭", meta = "14 天", delta = "新开 7", caption = "青是关闭完成, 黄是新开, 灰是未完成就关 (1)", accent = p.teal) {
            StackBars(GH_ISSUE_STACKS, listOf(p.teal, p.amber, p.neutral), labels = GH_TICKS, legend = listOf("完成", "新开", "未完成"))
        }
        DataCard("message-square", "评论", "43", unit = "条", meta = "14 天 · 条", delta = "评审 5", caption = "新开的 Issue / PR 收到 12 条评论", accent = p.amber) {
            TrendChart(GH_COMMENTS, it, avg = 3.1f, lo = 0f)
        }
        Head("今天", "HengXin666")
        Card { Readouts(listOf(Readout("推送", "4"), Readout("提交", "11"), Readout("PR", "2"), Readout("Issue", "1"), Readout("仓库", "2"))) }
        KitRowGroup {
            GhRowShot("git-pull-request", "feat(android): 资源页换新 kit", "HX-AIOA", status = "12 分钟前")
            GhRowShot("git-commit-horizontal", "推送 3 个提交到 main", "HX-AIOA", status = "1 小时前")
        }
        Head("仓库", "6 个") { Chip("选择仓库", false) {} }
        KitRowGroup {
            GhRowShot("github", "HX-AIOA", "自建 · ★ 128 · 3 PR · 5 Issue · 2 未合入", value = "CI 成功", status = "推送 12 分钟前", valueColor = c.success)
            GhRowShot("github", "hxoa", "CI 失败 · build · main", value = "CI 失败", status = "推送 3 小时前", tint = c.danger, valueColor = c.danger)
            GhRowShot("git-branch", "HX-UI", "fork · ★ 9 · 1 PR", value = "CI 运行中", status = "推送 2 天前", valueColor = c.warning)
            GhRowShot("github", "HX-ktui", "自建 · ★ 4", status = "推送 9 天前")
        }
    }
}

/** 单仓库页: 仓库头读数, CI 成功率, 走势, 分段芯片, CI 运行 KitRowGroup。 */
@Composable
fun GithubRepoPageShot() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("HX-AIOA", {}, action = PageAction("在 GitHub 打开", "external-link") {}) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GlassGlyph("github")
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("HengXin666/HX-AIOA", c.text, ROW_SP, weight = FontWeight.Medium)
                    Text("自建", c.textSecondary, META_SP)
                }
            }
            Paragraph("一个人的全能办公台: 群聊, Agent, 资源与插件", c.text, 14)
            Readouts(listOf(Readout("星", "128"), Readout("PR", "3"), Readout("Issue", "5"), Readout("未合入", "2")), Modifier.padding(top = 8.dp))
            Text("HengXin666 推送到 main · 12 分钟前", c.textSecondary, META_SP)
        }
        CiCard(12, 2, "最近 14 次", "最新 安卓构建 · hxoa/oa3-and-inner-res · 3 分钟前")
        Head("走势") { Chip("14 天", true) {}; Chip("12 周", false) {}; Chip("详细", false) {} }
        DataCard("git-commit-horizontal", "提交", "61", unit = "次", meta = "14 天 · 次", delta = "日均 4.4", caption = "最多 11-25 · 12 次", accent = p.primary) {
            FocusBars(GH_COMMITS, it, labels = GH_TICKS, target = 4.4f)
        }
        Row(Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("动态", "历史", "未合入 2", "PR 3", "Issue 5", "CI 14").forEachIndexed { i, s -> Chip(s, i == 5) {} }
        }
        KitRowGroup {
            GhRowShot("circle-play", "安卓构建", "hxoa/oa3-and-inner-res", value = "成功", status = "3 分钟前", tint = c.success, valueColor = c.success)
            GhRowShot("circle-play", "服务端测试", "main", value = "失败", status = "1 小时前", tint = c.danger, valueColor = c.danger)
            GhRowShot("circle-play", "commit-lint", "main", value = "成功", status = "1 小时前", tint = c.success, valueColor = c.success)
        }
    }
}
