package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.CAPSULE
import com.hengxin.aioa.kit.GlassWeight
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Label
import com.hengxin.aioa.kit.SquircleShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.concentric
import com.hengxin.aioa.kit.glass
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.rememberGlassState

// 苹果底层试样: 连续曲率圆角, 同心圆角, 苹果字号档, 透明度文字色, 玻璃材质浮在真实内容上。

private val PHONE_H = 780.dp
private val CARD_R = 26.dp
private val PAD = 16.dp

@Composable
fun LiquidDemo() {
    val c = Aioa.colors
    val hx = if (Aioa.tokens.dark) HxUi.dark else HxUi.light
    val glassState = rememberGlassState()
    val t = c.text
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        CornerCompare()
        Box(Modifier.fillMaxWidth().height(PHONE_H).clip(SquircleShape(44.dp)).background(Color.Black)) {
            // 底层: 会被玻璃 "看见" 的内容
            Column(Modifier.fillMaxSize().glassBackdrop(glassState).drawBehind {
                drawRect(Brush.radialGradient(listOf(c.danger.copy(alpha = 0.55f), Color.Transparent), center = Offset(size.width * 0.2f, 0f), radius = size.width * 1.1f))
                drawRect(Brush.radialGradient(listOf(hx.chart4.copy(alpha = 0.35f), Color.Transparent), center = Offset(size.width, size.height * 0.55f), radius = size.width * 0.9f))
            }.padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Spacer(Modifier.height(76.dp))
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("本月 API 花费", t.copy(alpha = Label.SECONDARY), AppleType.SUBHEAD)
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text("¥2,017", t, AppleType.LARGE_TITLE + 6, weight = FontWeight.SemiBold)
                        Text(".09", t.copy(alpha = Label.TERTIARY), AppleType.LARGE_TITLE + 6, weight = FontWeight.SemiBold)
                    }
                }
                Spacer(Modifier.height(96.dp))
                listOf(Triple("PR 审查 #231", "codex · 20:32", "-0.42 元"), Triple("备份 nas-01", "03:00 · 18.6 GB", "成功"), Triple("重建 gallery 镜像", "nas-01 · 11:12", "4m 12s"), Triple("同步收件箱", "邮件 · 09:40", "32 封"), Triple("降价提醒 AirPods", "比价 · 08:00", "1,299 元")).forEachIndexed { i, (a, b, v) ->
                    Row(Modifier.fillMaxWidth().clip(SquircleShape(CARD_R)).background(Color.White.copy(alpha = 0.06f)).padding(PAD), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        val tile = listOf(hx.chart4, c.success, hx.info, hx.chart3, c.danger)[i]
                        Box(Modifier.size(40.dp).clip(SquircleShape(concentric(CARD_R, PAD - 4.dp))).background(tile.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) { Icon(listOf("bot", "download", "container", "inbox", "tag")[i], tile, 20.dp) }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) { Text(a, t, AppleType.BODY); Text(b, t.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE) }
                        Text(v, t.copy(alpha = Label.SECONDARY), AppleType.SUBHEAD)
                    }
                }
            }
            // 顶栏: 玻璃圆钮
            Row(Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).glass(glassState, CAPSULE), contentAlignment = Alignment.Center) { Icon("user", t, 20.dp) }
                Spacer(Modifier.weight(1f)); Text("AIOA", t, AppleType.HEADLINE, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
                Row(Modifier.glass(glassState, CAPSULE).padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) { Icon("scan-line", t, 20.dp); Icon("bell", t, 20.dp) }
            }
            // 动作条: 玻璃托盘 + 着色玻璃主钮 (一屏唯一实色件)
            Row(Modifier.align(Alignment.TopCenter).padding(top = 196.dp, start = PAD, end = PAD).fillMaxWidth().glass(glassState, CARD_R).padding(vertical = 14.dp)) {
                listOf("plus" to "新任务", "refresh-cw" to "同步", "scan-line" to "扫码", "layout-dashboard" to "更多").forEachIndexed { i, (ic, label) ->
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(52.dp).glass(glassState, CAPSULE, GlassWeight.Clear, tint = if (i == 0) c.danger else null), contentAlignment = Alignment.Center) { Icon(ic, Color.White, 22.dp) }
                        Text(label, t.copy(alpha = if (i == 0) Label.PRIMARY else Label.SECONDARY), AppleType.CAPTION1)
                    }
                }
            }
            // 悬浮标签栏: 玻璃胶囊, 选中项为同心的浅玻璃胶囊
            val barR = 32.dp; val barPad = 5.dp
            Row(Modifier.align(Alignment.BottomCenter).padding(horizontal = 20.dp, vertical = 22.dp).fillMaxWidth().glass(glassState, CAPSULE).padding(barPad)) {
                listOf("layout-dashboard" to "总览", "list-checks" to "任务", "inbox" to "消息", "user" to "我的").forEachIndexed { i, (ic, label) ->
                    val sel = i == 0
                    val m = Modifier.weight(1f).clip(RoundedCornerShape(concentric(barR, barPad)))
                    Column((if (sel) m.background(Color.White.copy(alpha = 0.12f)) else m).padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Icon(ic, if (sel) c.danger else t.copy(alpha = Label.SECONDARY), 22.dp)
                        Text(label, if (sel) c.danger else t.copy(alpha = Label.SECONDARY), AppleType.CAPTION2, weight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}

/** 圆弧圆角 vs 连续曲率圆角, 同尺寸叠放对比, 拐角处的 "硬拐" 一眼可见。 */
@Composable
private fun CornerCompare() {
    val t = Aioa.colors.text
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        listOf("圆弧 (现在)" to RoundedCornerShape(30.dp), "连续曲率" to SquircleShape(30.dp)).forEach { (name, shape) ->
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(104.dp).clip(shape).background(Color.White.copy(alpha = 0.10f)).border(1.5.dp, t.copy(alpha = 0.7f), shape))
                Text(name, t.copy(alpha = Label.SECONDARY), AppleType.FOOTNOTE)
            }
        }
        Box(Modifier.size(104.dp)) {
            Box(Modifier.size(104.dp).border(1.5.dp, Color(0xFFFF453A), RoundedCornerShape(30.dp)))
            Box(Modifier.size(104.dp).border(1.5.dp, Color(0xFF30D158), SquircleShape(30.dp)))
        }
    }
    Spacer(Modifier.width(0.dp))
}
