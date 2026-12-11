package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.CONTENT_LAYER
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.GlassBackdrop
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSize
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.LiuliWeight
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.Meter
import com.hengxin.aioa.kit.Ring
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow

// 琉璃整屏试样: 总览 (大数字 + 卡片格) 与任务 (分段 + 分组列表), 各铺一张照片壁纸, 主色从壁纸取。
// 全用 Kit 件: 卡与分组是薄涂, 胶囊是 Pill 档, 底部是三岛 dock; 内容登记在手机的取样源上, 岛看得见壁纸 + 列表。

private val PHONE_W = 393.dp
private val PHONE_H = 852.dp
private val EDGE = 16.dp
private val GAP = 12.dp
private val CELL_H = 168.dp
private const val HUGE_SP = 64

@Composable
fun GlassScreensDemo() {
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        LiuliPhone(Modifier.size(PHONE_W, PHONE_H), Wall.NIGHT) { g -> OverviewScreen(g) }
        LiuliPhone(Modifier.size(PHONE_W, PHONE_H), Wall.EMBER) { g -> TasksScreen(g) }
    }
}

@Composable
private fun StatusBar() = Row(Modifier.fillMaxWidth().padding(horizontal = 30.dp, vertical = 16.dp)) {
    val c = Aioa.colors
    Text("21:38", c.text, AppleType.HEADLINE, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f)); Text("5G  86%", c.text, AppleType.SUBHEAD, weight = FontWeight.SemiBold)
}

@Composable
private fun BoxScope.Dock(g: GlassBackdrop) {
    var open by remember { mutableStateOf<Island?>(null) }
    IslandDock(
        IslandSpec("circle-plus", "新建"), IslandSpec("menu", "切换项目", text = "HX-AIOA"), IslandSpec("bell", "需要我知道的事", 1),
        open, { open = if (open == it) null else it }, Modifier.align(Alignment.BottomCenter), g,
    )
}

// ---------- 总览 ----------

@Composable
private fun BoxScope.OverviewScreen(g: GlassBackdrop) {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().glassBackdrop(g, CONTENT_LAYER)) {
        StatusBar()
        Column(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("本月 API 花费", c.textSecondary, AppleType.SUBHEAD, weight = FontWeight.Medium)
            Text("¥2,017", c.text, HUGE_SP, weight = FontWeight.Light)
            Text("比上月少 12%", c.success, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
        }
        Column(Modifier.padding(horizontal = EDGE).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(GAP)) {
            Row(Modifier.height(CELL_H), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                // 服务状态: 每格写明是什么, 现在怎样; 颜色只表示健康
                Card(Modifier.weight(1f).fillMaxHeight()) {
                    Text("服务", c.textSecondary, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
                    StatusCell("bot", "代理", "3 在线", c.success)
                    StatusCell("server", "nas-01", "正常", c.success)
                    StatusCell("shield-check", "备份", "6 小时前", c.warning)
                }
                Card(Modifier.weight(1f).fillMaxHeight()) {
                    Ring(0.62f, c.warning, Modifier.size(58.dp)) { Text("62%", c.text, AppleType.SUBHEAD, weight = FontWeight.SemiBold) }
                    Spacer(Modifier.weight(1f))
                    Text("PR 审查 #231", c.text, AppleType.HEADLINE, weight = FontWeight.SemiBold)
                    Text("codex · 剩 3 分钟", c.textSecondary, AppleType.FOOTNOTE)
                }
            }
            Row(Modifier.height(CELL_H), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                Gauge(0.38f, "CPU", Modifier.weight(1f))
                Gauge(0.71f, "内存", Modifier.weight(1f))
                Card(Modifier.weight(2f).fillMaxHeight()) {
                    Text("今日", c.textSecondary, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
                    StatLine("任务完成", "14", c.success); StatLine("收件箱", "32", c.accent); StatLine("告警", "1", c.warning)
                }
            }
        }
    }
    // 运行中配件 (类似 "正在播放"): 胶囊 Pill 档, 浮在 dock 上方
    Row(
        Modifier.align(Alignment.BottomCenter).padding(start = EDGE, end = EDGE, bottom = IslandSize.reserve).fillMaxWidth()
            .liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g).padding(8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        GlassGlyph("terminal", c.accent)
        Column(Modifier.weight(1f)) { Text("重建 gallery 镜像", c.text, AppleType.SUBHEAD, weight = FontWeight.SemiBold); Text("nas-01 · 第 4/7 步", c.textSecondary, AppleType.FOOTNOTE) }
        Icon("square", c.text, 18.dp); Spacer(Modifier.size(6.dp))
    }
    Dock(g)
}

@Composable
private fun StatusCell(icon: String, name: String, state: String, health: Color) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    val c = Aioa.colors
    Icon(icon, c.textSecondary, 17.dp)
    Text(name, c.text, AppleType.SUBHEAD, weight = FontWeight.Medium, modifier = Modifier.weight(1f))
    Text(state, health, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
}

// 只读的量: 数字为主, Kit 分段表为辅; 不做成可拖的滑块
@Composable
private fun Gauge(value: Float, label: String, modifier: Modifier) {
    val c = Aioa.colors
    Card(modifier.fillMaxHeight()) {
        Text(label, c.textSecondary, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
        Spacer(Modifier.weight(1f))
        Text("${(value * 100).toInt()}%", c.text, AppleType.TITLE3, weight = FontWeight.SemiBold)
        Meter(value, if (value > 0.8f) c.warning else c.accent, Modifier.fillMaxWidth().height(14.dp), segments = 10)
    }
}

@Composable
private fun StatLine(name: String, v: String, dot: Color) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    val c = Aioa.colors
    Dot(dot)
    Text(name, c.textSecondary, AppleType.SUBHEAD, modifier = Modifier.weight(1f)); Text(v, c.text, AppleType.TITLE3, weight = FontWeight.SemiBold)
}

// ---------- 任务 ----------

private data class Job(val icon: String, val tone: @Composable () -> Color, val name: String, val sub: String, val state: String, val p: Float?)

private val JOBS = listOf(
    Job("", { hxPalette().chart4 }, "PR 审查 #231", "codex · 20:32 开始", "62%", 0.62f),
    Job("container", { Aioa.colors.accent }, "重建 gallery 镜像", "nas-01 · 第 4/7 步", "57%", 0.57f),
    Job("download", { Aioa.colors.success }, "备份 nas-01", "03:00 · 18.6 GB", "完成", null),
    Job("inbox", { Aioa.colors.warning }, "同步收件箱", "邮件 · 09:40", "32 封", null),
    Job("tag", { Aioa.colors.danger }, "降价提醒 AirPods", "比价 · 08:00", "1,299 元", null),
)

@Composable
private fun BoxScope.TasksScreen(g: GlassBackdrop) {
    val c = Aioa.colors
    var seg by remember { mutableStateOf("运行中 2") }
    Column(Modifier.fillMaxSize().glassBackdrop(g, CONTENT_LAYER)) {
        StatusBar()
        Row(Modifier.fillMaxWidth().padding(horizontal = EDGE).padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("任务", c.text, AppleType.LARGE_TITLE, weight = FontWeight.Bold); Spacer(Modifier.weight(1f))
            Row(
                Modifier.liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g).padding(horizontal = 14.dp, vertical = 11.dp),
                horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically,
            ) { Icon("search", c.text, 20.dp); Icon("plus", c.text, 22.dp) }
        }
        KitSegment(listOf("全部 5", "运行中 2", "已完成 3"), seg, { it }, { seg = it }, Modifier.padding(EDGE))
        Spacer(Modifier.height(120.dp))
        KitRowGroup(Modifier.padding(horizontal = EDGE)) {
            JOBS.forEach { j ->
                val tone = j.tone()
                KitRow(
                    j.name, j.sub, value = j.state, valueColor = if (j.p != null) c.text else c.textSecondary,
                    lead = { if (j.icon.isEmpty()) AgentFace(j.sub) else GlassGlyph(j.icon, tone) },
                    end = j.p?.let { p -> { Ring(p, tone, Modifier.size(22.dp), stroke = 3.dp) } },
                )
            }
        }
    }
    Dock(g)
}
