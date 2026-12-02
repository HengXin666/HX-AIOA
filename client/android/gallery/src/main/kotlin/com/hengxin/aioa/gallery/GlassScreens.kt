package com.hengxin.aioa.gallery

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.CAPSULE
import com.hengxin.aioa.kit.GlassWeight
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Label
import com.hengxin.aioa.kit.SquircleShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.concentric
import com.hengxin.aioa.kit.glass
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.rememberGlassState
import dev.chrisbanes.haze.HazeState

// 液态玻璃整屏试样: 总览 (参考 iOS 26 控制中心 + 锁屏大数字), 任务 (参考 Apple Music 列表 + 悬浮标签栏)。
// 壁纸是内容的一部分: 玻璃只有在丰富的底上才 "活", 纯黑底上的玻璃等于灰块。

private val PHONE_W = 393.dp
private val PHONE_H = 852.dp
private val EDGE = 16.dp
private val GAP = 12.dp
private val TILE_R = 28.dp
private val WHITE = Color.White
private val ON = Color(0xFF0A84FF)
private val GREEN = Color(0xFF30D158)
private val ORANGE = Color(0xFFFF9F0A)

@Composable
private fun wallpaper(name: String): ImageBitmap = remember(name) {
    val bytes = Thread.currentThread().contextClassLoader.getResourceAsStream("wall/$name.jpg")!!.readBytes()
    org.jetbrains.skia.Image.makeFromEncoded(bytes).toComposeImageBitmap()
}

@Composable
fun GlassScreensDemo() {
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        Phone("wall-night") { g -> OverviewScreen(g) }
        Phone("wall-ember") { g -> TasksScreen(g) }
    }
}

@Composable
private fun Phone(wall: String, content: @Composable BoxScope.(HazeState) -> Unit) {
    val g = rememberGlassState()
    Box(Modifier.size(PHONE_W, PHONE_H).clip(SquircleShape(54.dp)).background(Color.Black)) {
        Image(wallpaper(wall), null, Modifier.fillMaxSize().glassBackdrop(g), contentScale = ContentScale.Crop)
        content(g)
    }
}

@Composable
private fun StatusBar() = Row(Modifier.fillMaxWidth().padding(horizontal = 30.dp, vertical = 16.dp)) {
    Text("21:38", WHITE, AppleType.HEADLINE, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f)); Text("5G  86%", WHITE, AppleType.SUBHEAD, weight = FontWeight.SemiBold)
}

// ---------- 总览 ----------

@Composable
private fun BoxScope.OverviewScreen(g: HazeState) {
    Column(Modifier.fillMaxSize()) {
        StatusBar()
        Column(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("本月 API 花费", WHITE.copy(alpha = 0.8f), AppleType.SUBHEAD, weight = FontWeight.Medium)
            Row(verticalAlignment = Alignment.Bottom) {
                Text("¥", WHITE.copy(alpha = 0.7f), AppleType.TITLE1, weight = FontWeight.Light, modifier = Modifier.padding(bottom = 18.dp, end = 4.dp))
                Text("2,017", WHITE.copy(alpha = 0.92f), 84, weight = FontWeight.Light)
            }
            Text("比上月少 12%", GREEN, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
        }
        Column(Modifier.padding(horizontal = EDGE).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(GAP)) {
            Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                // 服务状态: 每格写明是什么、现在怎样; 颜色只表示健康, 不表示开关
                Column(Modifier.weight(1f).aspectRatio(1f).glass(g, TILE_R).padding(14.dp), verticalArrangement = Arrangement.SpaceBetween) {
                    Text("服务", WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
                    StatusCell("bot", "代理", "3 在线", GREEN)
                    StatusCell("server", "nas-01", "正常", GREEN)
                    StatusCell("shield-check", "备份", "6 小时前", ORANGE)
                }
                // 正在运行: 进度环
                Column(Modifier.weight(1f).aspectRatio(1f).glass(g, TILE_R).padding(16.dp), verticalArrangement = Arrangement.SpaceBetween) {
                    Ring(0.62f, ORANGE, 58.dp) { Text("62%", WHITE, AppleType.SUBHEAD, weight = FontWeight.SemiBold) }
                    Column { Text("PR 审查 #231", WHITE, AppleType.HEADLINE, weight = FontWeight.SemiBold); Text("codex · 剩 3 分钟", WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE) }
                }
            }
            Row(Modifier.height(168.dp), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                Meter(g, 0.38f, "CPU", Modifier.weight(1f))
                Meter(g, 0.71f, "内存", Modifier.weight(1f))
                // 今日: 三个数, 右对齐等宽数字
                Column(Modifier.weight(2f).fillMaxHeight().glass(g, TILE_R).padding(16.dp), verticalArrangement = Arrangement.SpaceBetween) {
                    Text("今日", WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
                    StatLine("任务完成", "14", GREEN); StatLine("收件箱", "32", ON); StatLine("告警", "1", ORANGE)
                }
            }
        }
    }
    // 运行中配件 (类似 "正在播放"), 浮在标签栏上方
    Row(Modifier.align(Alignment.BottomCenter).padding(start = EDGE, end = EDGE, bottom = 100.dp).fillMaxWidth().height(58.dp).glass(g, CAPSULE).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.size(42.dp).clip(CircleShape).background(Brush.linearGradient(listOf(Color(0xFF5E5CE6), Color(0xFF0A84FF)))), contentAlignment = Alignment.Center) { Icon("terminal", WHITE, 20.dp) }
        Column(Modifier.weight(1f)) { Text("重建 gallery 镜像", WHITE, AppleType.SUBHEAD, weight = FontWeight.SemiBold); Text("nas-01 · 第 4/7 步", WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE) }
        PauseGlyph(); Spacer(Modifier.width(10.dp))
    }
    TabBar(g, 0)
}

@Composable
private fun StatusCell(icon: String, name: String, state: String, health: Color) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Icon(icon, WHITE.copy(alpha = 0.85f), 17.dp)
    Text(name, WHITE, AppleType.SUBHEAD, weight = FontWeight.Medium, modifier = Modifier.weight(1f))
    Text(state, health, AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
}

// 只读的量: 数字为主, 细条为辅; 不做成可拖的滑块, 免得看着能调
@Composable
private fun Meter(g: HazeState, value: Float, label: String, modifier: Modifier) =
    Column(modifier.fillMaxHeight().glass(g, TILE_R).padding(14.dp), verticalArrangement = Arrangement.SpaceBetween) {
        Text(label, WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE, weight = FontWeight.SemiBold)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text("${(value * 100).toInt()}", WHITE, AppleType.TITLE1, weight = FontWeight.SemiBold)
                Text("%", WHITE.copy(alpha = Label.SECONDARY), AppleType.SUBHEAD, weight = FontWeight.SemiBold, modifier = Modifier.padding(bottom = 3.dp))
            }
            Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(CAPSULE)).background(WHITE.copy(alpha = 0.18f))) {
                Box(Modifier.fillMaxWidth(value).fillMaxHeight().clip(RoundedCornerShape(CAPSULE)).background(if (value > 0.8f) ORANGE else WHITE))
            }
        }
    }

@Composable
private fun StatLine(name: String, v: String, dot: Color) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.size(8.dp).clip(CircleShape).background(dot)); Spacer(Modifier.width(8.dp))
    Text(name, WHITE.copy(alpha = 0.85f), AppleType.SUBHEAD); Spacer(Modifier.weight(1f)); Text(v, WHITE, AppleType.TITLE3, weight = FontWeight.SemiBold)
}

@Composable
private fun Ring(p: Float, color: Color, size: Dp, stroke: Dp = 6.dp, center: @Composable () -> Unit) = Box(Modifier.size(size), contentAlignment = Alignment.Center) {
    Canvas(Modifier.fillMaxSize()) {
        val w = stroke.toPx(); val s = Stroke(w, cap = StrokeCap.Round)
        val inset = Offset(w / 2, w / 2); val sz = androidx.compose.ui.geometry.Size(size.toPx() - w, size.toPx() - w)
        drawArc(WHITE.copy(alpha = 0.18f), 0f, 360f, false, inset, sz, style = s)
        drawArc(color, -90f, 360f * p, false, inset, sz, style = s)
    }
    center()
}

@Composable
private fun PauseGlyph() = Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
    repeat(2) { Box(Modifier.size(5.dp, 18.dp).clip(RoundedCornerShape(2.dp)).background(WHITE)) }
}

// ---------- 标签栏: 玻璃胶囊 + 独立搜索圆钮 (iOS 26) ----------

@Composable
private fun BoxScope.TabBar(g: HazeState, selected: Int) {
    val barR = 32.dp; val pad = 4.dp
    Row(Modifier.align(Alignment.BottomCenter).padding(start = EDGE, end = EDGE, bottom = 26.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).height(64.dp).glass(g, CAPSULE).padding(pad)) {
            listOf("layout-dashboard" to "总览", "list-checks" to "任务", "inbox" to "消息", "user" to "我的").forEachIndexed { i, (ic, label) ->
                val sel = i == selected
                val m = Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(concentric(barR, pad)))
                Column((if (sel) m.background(WHITE.copy(alpha = 0.16f)) else m), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Icon(ic, if (sel) ON else WHITE, 22.dp)
                    Text(label, if (sel) ON else WHITE, AppleType.CAPTION2, weight = FontWeight.SemiBold)
                }
            }
        }
        Box(Modifier.size(64.dp).glass(g, CAPSULE), contentAlignment = Alignment.Center) { Icon("search", WHITE, 24.dp) }
    }
}

// ---------- 任务 ----------

private data class Job(val icon: String, val tile: Color, val name: String, val sub: String, val state: String, val p: Float?)

private val JOBS = listOf(
    Job("bot", Color(0xFFBF5AF2), "PR 审查 #231", "codex · 20:32 开始", "62%", 0.62f),
    Job("container", Color(0xFF0A84FF), "重建 gallery 镜像", "nas-01 · 第 4/7 步", "57%", 0.57f),
    Job("download", Color(0xFF30D158), "备份 nas-01", "03:00 · 18.6 GB", "完成", null),
    Job("inbox", Color(0xFFFF9F0A), "同步收件箱", "邮件 · 09:40", "32 封", null),
    Job("tag", Color(0xFFFF453A), "降价提醒 AirPods", "比价 · 08:00", "1,299 元", null),
)

@Composable
private fun BoxScope.TasksScreen(g: HazeState) {
    Column(Modifier.fillMaxSize()) {
        StatusBar()
        Row(Modifier.fillMaxWidth().padding(horizontal = EDGE).padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("任务", WHITE, AppleType.LARGE_TITLE, weight = FontWeight.Bold); Spacer(Modifier.weight(1f))
            Row(Modifier.height(44.dp).glass(g, CAPSULE).padding(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) { Icon("search", WHITE, 20.dp); Icon("plus", WHITE, 22.dp) }
        }
        // 分段控件: 玻璃槽 + 同心浅玻璃选中块
        Row(Modifier.padding(EDGE).fillMaxWidth().height(40.dp).glass(g, CAPSULE).padding(3.dp)) {
            listOf("全部 5", "运行中 2", "已完成 3").forEachIndexed { i, s ->
                val m = Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(CAPSULE))
                Box(if (i == 1) m.background(WHITE.copy(alpha = 0.22f)) else m, contentAlignment = Alignment.Center) { Text(s, WHITE.copy(alpha = if (i == 1) 1f else 0.75f), AppleType.SUBHEAD, weight = FontWeight.SemiBold) }
            }
        }
        Spacer(Modifier.height(150.dp))
        // 分组列表: 厚玻璃保证可读, 分隔线从文字起始处开始
        Column(Modifier.padding(horizontal = EDGE).fillMaxWidth().glass(g, TILE_R, GlassWeight.Thick)) {
            JOBS.forEachIndexed { i, j ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(40.dp).clip(SquircleShape(11.dp)).background(j.tile), contentAlignment = Alignment.Center) { Icon(j.icon, WHITE, 20.dp) }
                    Column(Modifier.weight(1f)) { Text(j.name, WHITE, AppleType.BODY, weight = FontWeight.Medium); Text(j.sub, WHITE.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE) }
                    Text(j.state, WHITE.copy(alpha = if (j.p != null) Label.PRIMARY else Label.SECONDARY), AppleType.SUBHEAD, weight = if (j.p != null) FontWeight.SemiBold else FontWeight.Normal)
                    if (j.p != null) Ring(j.p, j.tile, 22.dp, 3.dp) {}
                }
                if (i < JOBS.lastIndex) Box(Modifier.padding(start = 66.dp).fillMaxWidth().height(0.5.dp).background(WHITE.copy(alpha = 0.14f)))
            }
        }
    }
    TabBar(g, 1)
}
