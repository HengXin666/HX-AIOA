// HX-UI: 材质 / 质感页。material.md 第 3~4 节每档表面一块: 页面底, 卡, 井, 凸起, 亮起, 选中导航, 浮层玻璃, 焦点环, 分段表, 点阵数字, 状态标签。只有深色, 颜色只取 Material.kt 的令牌。
package com.hengxin.aioa.gallery

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.AioaSurface
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.CAPSULE
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.MatColor
import com.hengxin.aioa.kit.MatInk
import com.hengxin.aioa.kit.SquircleShape
import com.hengxin.aioa.kit.StatusTag
import com.hengxin.aioa.kit.SurfaceTier
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.aioaOverlay
import com.hengxin.aioa.kit.aioaSurface
import com.hengxin.aioa.kit.focusRing
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.rememberGlassState

private val CARD = SquircleShape(20.dp)
private val TILE = SquircleShape(14.dp)
private val PILL = SquircleShape(CAPSULE)
private const val CORNER_GLOW = 0.04f   // T0 一角色光: 强调色 4%, 半径 60% 屏宽
private const val CORNER_REACH = 0.6f
private const val MONO_TRACK = 0.04f
private const val METER_BARS = 24
private const val METER_VALUE = 0.62f

/** 质感页: 一屏里 T0 ~ T4 + F 各一处。 */
@Composable
fun MaterialDemo() {
    Column(
        Modifier.fillMaxWidth().drawBehind {
            drawRect(Brush.radialGradient(listOf(MatColor.accent.copy(alpha = CORNER_GLOW), MatColor.accent.copy(alpha = 0f)), center = Offset(size.width, 0f), radius = size.width * CORNER_REACH))
        }.padding(horizontal = 16.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Mono("00 MATERIAL", MatInk.secondary)
            Text("质感", MatInk.primary, AppleType.TITLE1, weight = FontWeight.SemiBold)
            Text("T0 页面 · T1 卡 · T1w 井 · T2 凸起 · T3 亮起 · T4 浮层 · F 焦点", MatInk.tertiary, AppleType.FOOTNOTE)
        }
        AgentCard()
        Surfaces()
        NavAndLit()
        FloatingBar()
    }
}

/** T1 卡: 编号头, 点阵大数字, 分段表, 井, 状态标签, 底部动作 (T2 + T3)。 */
@Composable
private fun AgentCard() {
    Column(Modifier.fillMaxWidth().aioaSurface(AioaSurface.slab, CARD).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Mono("01 AGENT STATUS", MatInk.secondary, Modifier.weight(1f))
            StatusTag("运行中", MatColor.warning)
        }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            DotNumber("12.4K", MatInk.primary, dot = 3.2.dp, pitch = 4.dp)
            Column(Modifier.padding(bottom = 2.dp)) {
                Mono("TOKENS", MatInk.tertiary)
                Text("今日 · 3 个 Agent", MatInk.tertiary, AppleType.CAPTION1)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("上下文", MatInk.secondary, AppleType.FOOTNOTE, Modifier.weight(1f))
            SegmentMeter(METER_VALUE, MatColor.accent)
            Mono("${(METER_VALUE * 100).toInt()}%", MatInk.tertiary)
        }
        Row(Modifier.fillMaxWidth().aioaSurface(AioaSurface.well, TILE).padding(horizontal = 12.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon("search", MatInk.tertiary, 16.dp)
            Spacer(Modifier.width(8.dp))
            Text("搜索会话, 文件, Agent", MatInk.tertiary, AppleType.SUBHEAD)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            StatusTag("就绪", MatColor.successText, glow = false)
            StatusTag("待审批", MatColor.warning)
            StatusTag("出错", MatColor.danger)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton("稍后", AioaSurface.raised, MatInk.primary, Modifier.weight(1f))
            PillButton("发送", AioaSurface.lit, MatColor.onAccent, Modifier.weight(1f), icon = "send")
        }
    }
}

/** 凸起件三态: T2 默认, T2h 选中 / 悬停, T2p 按下; 都放在 T1 板上 (档位只升一级)。 */
@Composable
private fun Surfaces() {
    Column(Modifier.fillMaxWidth().aioaSurface(AioaSurface.slab, CARD).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Mono("02 RAISED", MatInk.secondary)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Swatch("T2 默认", AioaSurface.raised, Modifier.weight(1f))
            Swatch("T2h 选中", AioaSurface.raisedHi, Modifier.weight(1f))
            Swatch("T2p 按下", AioaSurface.pressed, Modifier.weight(1f))
        }
    }
}

@Composable
private fun Swatch(label: String, tier: SurfaceTier, modifier: Modifier) {
    Box(modifier.height(56.dp).aioaSurface(tier, TILE), contentAlignment = Alignment.Center) {
        Text(label, if (tier == AioaSurface.pressed) MatInk.secondary else MatInk.primary, AppleType.FOOTNOTE)
    }
}

/** 导航组: 选中项 T3s (强调深填充 + 柔光), 其余是无底 ghost 行; 右侧一个亮起方钮 (T3, R5 的 + 键)。 */
@Composable
private fun NavAndLit() {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).aioaSurface(AioaSurface.slab, CARD).padding(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            NavRow("gauge", "总览", selected = true)
            NavRow("message-circle", "消息", selected = false)
            NavRow("bot", "Agent", selected = false)
            NavRow("settings", "设置", selected = false)
        }
        Column(Modifier.width(108.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(56.dp).aioaSurface(AioaSurface.lit, SquircleShape(16.dp)), contentAlignment = Alignment.Center) {
                Icon("plus", MatColor.onAccent, 24.dp)
            }
            Text("亮起 T3", MatInk.tertiary, AppleType.CAPTION1)
        }
    }
}

@Composable
private fun NavRow(icon: String, label: String, selected: Boolean) {
    val m = if (selected) Modifier.aioaSurface(AioaSurface.litSoft, TILE, glowColor = MatColor.accent) else Modifier
    Row(Modifier.fillMaxWidth().then(m).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, if (selected) MatColor.accent else MatInk.secondary, 18.dp)
        Spacer(Modifier.width(10.dp))
        Text(label, if (selected) MatInk.primary else MatInk.secondary, AppleType.SUBHEAD, weight = if (selected) FontWeight.Medium else FontWeight.Normal)
    }
}

/** T4 悬浮标签栏 (玻璃, 只给浮层) 压在内容上; 旁边是带虹彩焦点环的圆钮 (F, R6)。 */
@Composable
private fun FloatingBar() {
    val glass = rememberGlassState()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Mono("03 OVERLAY · FOCUS", MatInk.secondary)
        Box(Modifier.fillMaxWidth().height(160.dp)) {
            Column(Modifier.fillMaxWidth().glassBackdrop(glass).aioaSurface(AioaSurface.slab, CARD).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("构建 #214", MatInk.primary, AppleType.SUBHEAD)
                        Text("android · 2 分钟前", MatInk.tertiary, AppleType.CAPTION1)
                    }
                    DotNumber("98%", MatColor.accent, dot = 2.4.dp, pitch = 3.dp)
                }
                DotBars(Modifier.fillMaxWidth().height(64.dp))
            }
            Row(Modifier.align(Alignment.BottomStart).padding(horizontal = 12.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).aioaOverlay(PILL, glass, CAPSULE).padding(6.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    TabIcon("gauge", selected = true)
                    TabIcon("message-circle", selected = false)
                    TabIcon("search", selected = false)
                    TabIcon("user", selected = false)
                }
                Box(Modifier.size(56.dp).focusRing(CircleShape).aioaSurface(AioaSurface.raisedHi, CircleShape), contentAlignment = Alignment.Center) {
                    Icon("gauge", MatInk.primary, 22.dp)
                }
            }
        }
    }
}

@Composable
private fun TabIcon(icon: String, selected: Boolean) {
    val m = if (selected) Modifier.aioaSurface(AioaSurface.raisedHi, PILL) else Modifier
    Box(Modifier.then(m).size(width = 52.dp, height = 40.dp), contentAlignment = Alignment.Center) {
        Icon(icon, if (selected) MatColor.accent else MatInk.secondary, 20.dp)
    }
}

/** 胶囊按钮: 档位决定表面, 字色由调用方按件上字规则给 (T3 上近黑)。 */
@Composable
private fun PillButton(label: String, tier: SurfaceTier, ink: Color, modifier: Modifier, icon: String? = null) {
    Row(modifier.height(48.dp).aioaSurface(tier, PILL), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) { Icon(icon, ink, 18.dp); Spacer(Modifier.width(6.dp)) }
        Text(label, ink, AppleType.HEADLINE, weight = FontWeight.SemiBold)
    }
}

/** 等宽大写编号头 (3.5): 字距 +4%。 */
@Composable
private fun Mono(text: String, color: Color, modifier: Modifier = Modifier) {
    BasicText(text, modifier, style = TextStyle(color = color, fontSize = AppleType.CAPTION1.sp, fontFamily = FontFamily.Monospace, letterSpacing = MONO_TRACK.em, fontWeight = FontWeight.Medium))
}

/** 分段条形表 (3.6): 竖直圆头小条 3 x 16dp, 间距 3dp; 已达 = 强调色, 未达 = 白 22%。 */
@Composable
private fun SegmentMeter(value: Float, tone: Color) {
    Canvas(Modifier.size(width = 6.dp * METER_BARS - 3.dp, height = 16.dp)) {
        val w = 3.dp.toPx(); val gap = 3.dp.toPx()
        val n = METER_BARS
        val lit = (n * value).toInt()
        for (i in 0 until n) {
            val x = i * (w + gap) + w / 2
            drawLine(if (i < lit) tone else MatInk.unlit, Offset(x, w / 2), Offset(x, size.height - w / 2), strokeWidth = w, cap = StrokeCap.Round)
        }
    }
}

/** 点阵柱图 (3.6): 每柱一列 3dp 圆点, 点距 5dp, 只画到数值高度; 往期列白 30% / 60% 交替, 最新 3 列强调色。 */
@Composable
private fun DotBars(modifier: Modifier) {
    Canvas(modifier) {
        val p = 5.dp.toPx(); val cols = (size.width / p).toInt(); val rows = (size.height / p).toInt()
        val past = ArrayList<Offset>(); val dim = ArrayList<Offset>(); val now = ArrayList<Offset>()
        for (c in 0 until cols) {
            val h = (rows * (0.35f + 0.5f * BAR_SHAPE[c % BAR_SHAPE.size])).toInt()
            val bucket = when { c >= cols - LIVE_COLS -> now; c % 2 == 0 -> past; else -> dim }
            for (r in 0 until h) bucket += Offset((c + .5f) * p, size.height - (r + .5f) * p)
        }
        val d = 3.dp.toPx()
        drawPoints(dim, PointMode.Points, MatInk.off, strokeWidth = d, cap = StrokeCap.Round)
        drawPoints(past, PointMode.Points, MatInk.secondary, strokeWidth = d, cap = StrokeCap.Round)
        drawPoints(now, PointMode.Points, MatColor.accent, strokeWidth = d, cap = StrokeCap.Round)
    }
}

private const val LIVE_COLS = 3
private val BAR_SHAPE = floatArrayOf(.2f, .5f, .3f, .8f, .4f, .6f, .1f, .7f, .9f, .3f, .5f, .2f, .6f, 1f, .4f)

/** 点阵数字 (3.6): 5 x 7 点格, 只画亮点, 不画熄灭点 (R3)。 */
@Composable
private fun DotNumber(text: String, color: Color, dot: Dp, pitch: Dp) {
    val cols = text.sumOf { (DOT_FONT[it]?.first()?.length ?: 3) + 1 } - 1
    Canvas(Modifier.size(width = pitch * cols, height = pitch * 7)) {
        val p = pitch.toPx(); val pts = ArrayList<Offset>()
        var x0 = 0
        for (ch in text) {
            val g = DOT_FONT[ch] ?: continue
            g.forEachIndexed { r, row -> row.forEachIndexed { c, b -> if (b == '#') pts += Offset((x0 + c + .5f) * p, (r + .5f) * p) } }
            x0 += g.first().length + 1
        }
        drawPoints(pts, PointMode.Points, color, strokeWidth = dot.toPx(), cap = StrokeCap.Round)
    }
}

private val DOT_FONT: Map<Char, List<String>> = mapOf(
    '0' to listOf(".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."),
    '1' to listOf("..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."),
    '2' to listOf(".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"),
    '3' to listOf("####.", "....#", "....#", ".###.", "....#", "....#", "####."),
    '4' to listOf("...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."),
    '5' to listOf("#####", "#....", "####.", "....#", "....#", "#...#", ".###."),
    '6' to listOf("..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."),
    '7' to listOf("#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."),
    '8' to listOf(".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."),
    '9' to listOf(".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."),
    '.' to listOf(".", ".", ".", ".", ".", ".", "#"),
    'K' to listOf("#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"),
    '%' to listOf("##...", "##..#", "...#.", "..#..", ".#...", "#..##", "...##"),
)
