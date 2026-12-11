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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.CONTENT_LAYER
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.LiuliWeight
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.SquircleShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow
import com.hengxin.aioa.kit.liuliWash

// 苹果底层试样: 连续曲率圆角, 苹果字号档, 玻璃浮在真实内容上。玻璃是琉璃 (Kit 件), 内容登记在手机的取样源上。

private val PHONE_H = 780.dp
private val PAD = 16.dp
private val CORNER = 30.dp
private val SAMPLE = 104.dp
private val ACTION = 52.dp

@Composable
fun LiquidDemo() {
    val c = Aioa.colors
    val hx = hxPalette()
    var open by remember { mutableStateOf<Island?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        CornerCompare()
        LiuliPhone(Modifier.fillMaxWidth().height(PHONE_H)) { g ->
            // 底层: 会被玻璃 "看见" 的内容
            Column(Modifier.fillMaxSize().glassBackdrop(g, CONTENT_LAYER).padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Spacer(Modifier.height(76.dp))
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("本月 API 花费", c.textSecondary, AppleType.SUBHEAD)
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text("¥2,017", c.text, AppleType.LARGE_TITLE, weight = FontWeight.SemiBold)
                        Text(".09", c.textSecondary, AppleType.LARGE_TITLE, weight = FontWeight.SemiBold)
                    }
                }
                // 列表从动作卡下面开始: 卡是薄涂 (不模糊), 不压在字上
                Spacer(Modifier.height(160.dp))
                KitRowGroup {
                    listOf(
                        Triple("PR 审查 #231", "codex · 20:32", "-0.42 元"), Triple("备份 nas-01", "03:00 · 18.6 GB", "成功"), Triple("重建 gallery 镜像", "nas-01 · 11:12", "4m 12s"),
                        Triple("同步收件箱", "邮件 · 09:40", "32 封"), Triple("降价提醒 AirPods", "比价 · 08:00", "1,299 元"),
                    ).forEachIndexed { i, (a, b, v) ->
                        val tone = listOf(hx.chart4, c.success, hx.info, hx.chart3, c.danger)[i]
                        KitRow(a, b, value = v, valueColor = c.textSecondary, lead = { if (i == 0) AgentFace("codex") else GlassGlyph(listOf("", "download", "container", "inbox", "tag")[i], tone) })
                    }
                }
            }
            // 顶栏: 胶囊圆钮 (Pill 档)
            Row(Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g), contentAlignment = Alignment.Center) { com.hengxin.aioa.kit.KitAvatar("恒心", 40.dp, com.hengxin.aioa.kit.Face.Person(null)) }
                Spacer(Modifier.weight(1f)); Text("AIOA", c.text, AppleType.HEADLINE, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
                Row(Modifier.liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g).padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    Icon("scan-line", c.text, 20.dp); Icon("bell", c.text, 20.dp)
                }
            }
            // 动作条: 停靠卡 + 一个实心主色钮 (一屏唯一实色件)
            Box(Modifier.align(Alignment.TopCenter).padding(top = 196.dp, start = PAD, end = PAD)) {
                Card {
                    Row(Modifier.fillMaxWidth()) {
                        listOf("plus" to "新任务", "refresh-cw" to "同步", "scan-line" to "扫码", "layout-dashboard" to "更多").forEachIndexed { i, (ic, label) ->
                            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                val skin = if (i == 0) Modifier.clip(CircleShape).background(c.accent) else Modifier.liuli(CircleShape, LiuliWeight.Pill, g)
                                Box(Modifier.size(ACTION).then(skin), contentAlignment = Alignment.Center) { Icon(ic, if (i == 0) c.onAccent else c.text, 22.dp) }
                                Text(label, if (i == 0) c.text else c.textSecondary, AppleType.CAPTION1)
                            }
                        }
                    }
                }
            }
            IslandDock(
                IslandSpec("circle-plus", "新建"), IslandSpec("menu", "切换项目", text = "HX-AIOA"), IslandSpec("bell", "需要我知道的事"),
                open, { open = if (open == it) null else it }, Modifier.align(Alignment.BottomCenter), g,
            )
        }
    }
}

/** 圆弧圆角 vs 连续曲率圆角, 同尺寸叠放对比, 拐角处的 "硬拐" 一眼可见。 */
@Composable
private fun CornerCompare() {
    val c = Aioa.colors
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        listOf("圆弧 (现在)" to RoundedCornerShape(CORNER), "连续曲率" to SquircleShape(CORNER)).forEach { (name, shape) ->
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(SAMPLE).liuliWash(shape).border(1.5.dp, c.text, shape))
                Text(name, c.textSecondary, AppleType.FOOTNOTE)
            }
        }
        Box(Modifier.size(SAMPLE)) {
            Box(Modifier.size(SAMPLE).border(1.5.dp, c.danger, RoundedCornerShape(CORNER)))
            Box(Modifier.size(SAMPLE).border(1.5.dp, c.success, SquircleShape(CORNER)))
        }
    }
}
