package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/res/GhQuotaPage (#766) 的排法: 入口行 (切换岛弹层顶部, 资源站), 整页 (本月, 按天, 分仓库); 数字同 Web overview-mock
private const val TICKS = 40
private val METER = 14.dp
private val DAYS = List(19) { i -> Point("12-%02d".format(i + 1), (52f + 120f + 38f) * (0.6f + ((i * 7) % 9) / 10f) * 0.55f) }

private class RepoShot(val name: String, val sub: String, val value: String, val share: Float?)
private val REPOS = listOf(
    RepoShot("HengXin666/HX-AIOA", "公开 · 不计费 · 运行 1284 次 · 失败 9/100 · 平均 7.1 分", "2,232 分", null),
    RepoShot("HengXin666/hx-private-notes", "私有 · 运行 211 次 · 失败 3/100 · 平均 3.9 分", "967 分", 0.60f),
    RepoShot("HengXin666/HX-CF-Drive", "私有 · 运行 96 次 · 失败 12/96 · 平均 4.2 分", "409 分", 0.25f),
    RepoShot("HengXin666/hx-mac-build", "私有", "230 分", 0.14f),
    RepoShot("lolioa/HX-UI", "公开 · 不计费 · 运行 64 次 · 失败 1/64 · 平均 3.3 分 · 不计入你的额度", "0 分", null),
)

@Composable
private fun QuotaGroup(title: String?, footer: String? = null, content: @Composable () -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        title?.let { Box(Modifier.padding(start = 16.dp)) { Text(it, c.textSecondary, 13, weight = FontWeight.Medium) } }
        ListGroup { content() }
        footer?.let { Box(Modifier.padding(horizontal = 16.dp)) { Paragraph(it, c.textSecondary, 12) } }
    }
}

/** 同 App GhQuotaRow: 图标与百分比按等级上色, 下面一条刻度条。 */
@Composable
fun GhQuotaRowShot(pct: Float? = 0.803f, tone: Color = Aioa.colors.warning, sub: String = "本月 1,606 / 2,000 分钟", open: Boolean = true) {
    val c = Aioa.colors
    KitRow(
        "GitHub 额度", sub, value = pct?.let { "${(it * 100).toInt()}%" } ?: "?", valueColor = if (pct == null) c.textSecondary else tone,
        lead = { GlassGlyph("gauge", if (pct == null) c.text else tone) }, end = if (open) ({ MetaChevron() }) else null, onClick = if (open) ({}) else null,
        below = { pct?.let { TickMeter(listOf(TickPart(it, tone)), ticks = TICKS, height = METER) } },
    )
}

/** 切换岛弹层顶部的那张行卡。 */
@Composable
fun GhQuotaEntryShot(modifier: Modifier = Modifier) = KitRowGroup(modifier) { GhQuotaRowShot() }

/** 整页; scope 时是令牌缺 user 权限的样子。 */
@Composable
fun GhQuotaPageShot(scope: Boolean = false) {
    val c = Aioa.colors
    val tone = if (scope) c.textSecondary else c.warning
    PageFrame("GitHub 额度", {}) {
        if (scope) QuotaGroup("读不到账单分钟") {
            Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                Paragraph("令牌缺 user 权限: 经典令牌勾上 user, 细粒度令牌在 账号权限 给 Plan 只读, 在 我的 → GitHub 重新绑定。补上之前分钟显示 -, 运行次数与时长照常。", c.warning, 13)
            }
        }
        QuotaGroup("本月 Actions 分钟 · 2026-12", "数据 16:07 · 服务端缓存 1 小时; 只有私有仓库计入额度, Windows 2 倍, macOS 10 倍。") {
            if (scope) GhQuotaRowShot(null, sub = "令牌缺 user 权限, 读不到账单", open = false) else GhQuotaRowShot(open = false)
            KitRow("剩余", status = if (scope) "-" else "394 分钟", statusColor = tone)
            KitRow("距重置 (每月 1 日 UTC)", status = "12 天 15 小时")
            KitRow("计划 · HengXin666", status = "free")
            KitRow("公开仓库 (不计费)", status = if (scope) "-" else "2,232 分钟")
            KitRow("存储 / 0.5 GB", status = "-")
            KitRow("本月已付", status = if (scope) "-" else "$0.00")
        }
        if (!scope) QuotaGroup("按天 · 计入额度的分钟") {
            Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) { LineChart(DAYS, "分钟", nice = true, color = tone) }
        }
        QuotaGroup("分仓库 · ${REPOS.size}", "分钟来自账单; 次数准, 失败与平均时长按最近 100 次运行抽样。") {
            REPOS.forEach { r ->
                KitRow(r.name, r.sub, value = if (scope) "-" else r.value, subLines = 2,
                    below = { if (!scope) r.share?.let { TickMeter(listOf(TickPart(it, c.text)), ticks = TICKS, height = METER) } })
            }
        }
    }
}
