package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import com.hengxin.aioa.kit.SquircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text

// 参考件试样 (Pinterest 看板 MadmanCHR 手机界面设计): RedotPay 首页 (余额, 圆形动作, 色光横幅, 交易列表, 悬浮标签栏)
// 与习惯小组件 (色光渐变卡, 实条加刻度余量)。共同点: 底不是平涂, 是 "暗底 + 一角色光 + 顶部细高光边"; 只有一个实心强调件。

private const val GLOW = 0.42f
private const val GLASS = 0.07f
private const val EDGE = 0.10f
private const val DIMMED = 0.35f

/** 暗底 + 左上角色光 + 细高光边。 */
private fun Modifier.glow(accent: Color, shape: Shape, base: Color, strength: Float = GLOW) = this
    .clip(shape)
    .background(base)
    .drawBehind {
        drawRect(Brush.radialGradient(listOf(accent.copy(alpha = strength), accent.copy(alpha = strength * 0.25f), Color.Transparent), center = Offset(size.width * 0.1f, 0f), radius = size.maxDimension * 0.9f))
    }
    .border(0.5.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = EDGE * 1.6f), Color.White.copy(alpha = EDGE * 0.3f))), shape)

private fun Modifier.glass(shape: Shape) = this.clip(shape).background(Color.White.copy(alpha = GLASS)).border(0.5.dp, Color.White.copy(alpha = EDGE), shape)

@Composable
fun RefKitDemo() {
    val c = Aioa.colors
    val hx = if (Aioa.tokens.dark) HxUi.dark else HxUi.light
    val red = c.danger
    Column(Modifier.fillMaxWidth().glow(red, SquircleShape(28.dp), c.background, 0.30f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).glass(CircleShape), contentAlignment = Alignment.Center) { Icon("user", c.text, 18.dp) }
            Spacer(Modifier.weight(1f)); Text("AIOA", c.text, 18, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
            Row(Modifier.glass(SquircleShape(20.dp)).padding(horizontal = 12.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) { Icon("scan-line", c.text, 18.dp); Icon("bell", c.text, 18.dp) }
        }
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("本月 API 花费", c.textSecondary, 13)
            Row(verticalAlignment = Alignment.Bottom) {
                Text("¥ 2,017", c.text, 34, weight = FontWeight.SemiBold); Text(".09", c.textSecondary.copy(alpha = 0.5f), 34, weight = FontWeight.SemiBold)
                Text("  CNY", c.text, 14, Modifier.padding(bottom = 7.dp))
            }
        }
        Row(Modifier.fillMaxWidth().glass(SquircleShape(22.dp)).padding(vertical = 14.dp)) {
            listOf("plus" to "新任务", "refresh-cw" to "同步", "scan-line" to "扫码", "layout-dashboard" to "更多").forEachIndexed { i, (ic, t) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val m = if (i == 0) Modifier.size(52.dp).clip(CircleShape).background(Brush.verticalGradient(listOf(red.copy(alpha = 0.95f), red.copy(alpha = 0.75f)))) else Modifier.size(52.dp).glass(CircleShape)
                    Box(m, contentAlignment = Alignment.Center) { Icon(ic, Color.White, 20.dp) }
                    Text(t, if (i == 0) c.text else c.textSecondary, 12)
                }
            }
        }
        Row(Modifier.fillMaxWidth().glow(red, SquircleShape(20.dp), c.surface, 0.35f).padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(40.dp).glass(SquircleShape(12.dp)), contentAlignment = Alignment.Center) { Icon("sparkles", red, 18.dp) }
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) { Text("夜间任务省 30% 额度", c.text, 15, weight = FontWeight.Medium); Text("00:00 - 06:00 自动排队, 每天生效", c.textSecondary, 12) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            Box(Modifier.width(16.dp).height(4.dp).clip(CircleShape).background(c.text)); Spacer(Modifier.width(5.dp))
            repeat(2) { Box(Modifier.size(4.dp).clip(CircleShape).background(c.textSecondary.copy(alpha = DIMMED))); Spacer(Modifier.width(5.dp)) }
        }
        Column(Modifier.fillMaxWidth().clip(SquircleShape(22.dp)).background(c.surface).border(0.5.dp, Color.White.copy(alpha = EDGE * 0.6f), SquircleShape(22.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row { Text("最近任务", c.text, 16, weight = FontWeight.Medium); Spacer(Modifier.weight(1f)); Text("全部", red, 14) }
            TxRow("bot", hx.chart4, "PR 审查 #231", "12-02 · 20:32  ·· codex", "-0.42 元", "完成", c.text)
            TxRow("download", c.success, "备份 nas-01", "12-02 · 03:00", "+18.6 GB", "成功", c.success)
            TxRow("container", c.textSecondary, "重建 gallery 镜像", "12-01 · 11:12  ·· nas-01", "4m 12s", "已缓存 · 完成", c.text)
        }
        Row(Modifier.fillMaxWidth().glass(SquircleShape(32.dp)).padding(6.dp)) {
            listOf("layout-dashboard" to "总览", "list-checks" to "任务", "inbox" to "消息", "user" to "我的").forEachIndexed { i, (ic, t) ->
                val sel = i == 0
                Column(Modifier.weight(1f).clip(SquircleShape(26.dp)).background(if (sel) Color.White.copy(alpha = GLASS * 1.4f) else Color.Transparent).padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Icon(ic, if (sel) red else c.textSecondary, 20.dp); Text(t, if (sel) c.text else c.textSecondary, 11, weight = if (sel) FontWeight.Medium else FontWeight.Normal)
                }
            }
        }
    }
    Spacer(Modifier.height(16.dp))
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Widget(Modifier.weight(1f), "server", "nas-01 在线", hx.info, "运行", "19:46", 0.66f, "30", 2)
            Widget(Modifier.weight(1f), "flame", "今日任务", hx.chart3, "完成", "4", 0.4f, "10", 4, segmented = true)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Widget(Modifier.weight(1f), "shield-check", "备份", c.success, "本周", "6/7", 0.86f, "7", 1)
            Widget(Modifier.weight(1f), "activity", "失败重试", c.danger, "今天", "12:21", 0.55f, "", 3)
        }
    }
}

@Composable
private fun TxRow(icon: String, tint: Color, title: String, meta: String, value: String, status: String, valueColor: Color) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(40.dp).glass(SquircleShape(12.dp)), contentAlignment = Alignment.Center) { Icon(icon, tint, 18.dp) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) { Text(title, c.text, 15); Text(meta, c.textSecondary.copy(alpha = 0.7f), 12) }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) { Text(value, valueColor, 15); Text(status, c.textSecondary.copy(alpha = 0.7f), 12) }
    }
}

/** 习惯小组件: 色光渐变底, 角标计数, 灰标签 + 大数字, 实条后接刻度余量, 目标在右。 */
@Composable
private fun Widget(modifier: Modifier, icon: String, title: String, accent: Color, label: String, value: String, progress: Float, goal: String, streak: Int, segmented: Boolean = false) {
    val c = Aioa.colors
    Column(modifier.glow(accent, SquircleShape(22.dp), c.background, 0.55f).padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(icon, accent, 16.dp); Text(title, c.text, 15, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
            Icon("flame", c.textSecondary, 12.dp); Text("$streak", c.textSecondary, 12)
        }
        Spacer(Modifier.height(10.dp))
        Text(label, c.textSecondary, 13)
        Row(verticalAlignment = Alignment.Bottom) {
            Text(value, c.text, 30, weight = FontWeight.Medium); Spacer(Modifier.weight(1f))
            if (goal.isNotEmpty()) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) { Icon("circle-check", c.textSecondary, 11.dp); Text(goal, c.textSecondary, 12) }
        }
        Spacer(Modifier.height(6.dp))
        if (segmented) Segments(progress, accent) else TickBar(progress, accent)
    }
}

/** 实条 (圆头, 6 高) + 余量用细刻度, 读得出 "还剩多少"。 */
@Composable
private fun TickBar(progress: Float, accent: Color, ticks: Int = 26) {
    Row(Modifier.fillMaxWidth().height(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(progress).height(6.dp).clip(CircleShape).background(accent))
        Spacer(Modifier.width(4.dp))
        Row(Modifier.weight(1f - progress), horizontalArrangement = Arrangement.SpaceBetween) { repeat((ticks * (1 - progress)).toInt().coerceAtLeast(2)) { Box(Modifier.width(1.dp).height(6.dp).background(Color.White.copy(alpha = 0.22f))) } }
    }
}

@Composable
private fun Segments(progress: Float, accent: Color, count: Int = 10, gap: Dp = 4.dp) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
        repeat(count) { i -> Box(Modifier.weight(1f).height(6.dp).clip(SquircleShape(2.dp)).background(if (i < (progress * count).toInt()) accent else accent.copy(alpha = 0.22f))) }
    }
}
