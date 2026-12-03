package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.LiuliSeg
import com.hengxin.aioa.kit.LiuliWeight
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Meter
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow

// 参考件试样 (Pinterest 看板 MadmanCHR 手机界面设计): 余额首页 (大数字, 圆形动作, 横幅, 交易列表, 底部分段) 与习惯小组件。
// 原稿是 "暗底 + 一角色光"; 琉璃里底是壁纸, 件全用 Kit: 圆钮是 Pill 档胶囊, 卡与分组是薄涂, 一屏只有一个实心主色件。

private val ACTION = 52.dp

@Composable
fun RefKitDemo() {
    val c = Aioa.colors
    var tab by remember { mutableStateOf("总览") }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Round("user")
            Spacer(Modifier.weight(1f)); Text("AIOA", c.text, AppleType.HEADLINE, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
            Row(Modifier.liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill).padding(horizontal = 14.dp, vertical = 11.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) { Icon("scan-line", c.text, 18.dp); Icon("bell", c.text, 18.dp) }
        }
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("本月 API 花费", c.textSecondary, AppleType.FOOTNOTE)
            Row(verticalAlignment = Alignment.Bottom) {
                Text("¥ 2,017", c.text, AppleType.LARGE_TITLE, weight = FontWeight.SemiBold); Text(".09", c.textSecondary, AppleType.LARGE_TITLE, weight = FontWeight.SemiBold)
                Text("  CNY", c.text, AppleType.SUBHEAD, Modifier.padding(bottom = 7.dp))
            }
        }
        Card {
            Row(Modifier.fillMaxWidth()) {
                listOf("plus" to "新任务", "refresh-cw" to "同步", "scan-line" to "扫码", "layout-dashboard" to "更多").forEachIndexed { i, (ic, t) ->
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        // 唯一的实心件: 主色圆钮
                        if (i == 0) Box(Modifier.size(ACTION).clip(CircleShape).background(c.accent), contentAlignment = Alignment.Center) { Icon(ic, c.onAccent, 20.dp) }
                        else Round(ic, ACTION)
                        Text(t, if (i == 0) c.text else c.textSecondary, AppleType.CAPTION1)
                    }
                }
            }
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GlassGlyph("sparkles", c.accent)
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) { Text("夜间任务省 30% 额度", c.text, AppleType.SUBHEAD, weight = FontWeight.Medium); Text("00:00 - 06:00 自动排队, 每天生效", c.textSecondary, AppleType.CAPTION1) }
            }
        }
        Column {
            SectionTitle("最近任务", action = "全部")
            MetaGroup {
                MetaRow("PR 审查 #231", "12-02 · 20:32 · codex", value = "-0.42 元", status = "完成", lead = { GlassGlyph("bot", hxPalette().chart4) })
                MetaRow("备份 nas-01", "12-02 · 03:00", value = "+18.6 GB", status = "成功", valueColor = c.success, lead = { GlassGlyph("download", c.success) })
                MetaRow("重建 gallery 镜像", "12-01 · 11:12 · nas-01", value = "4m 12s", status = "已缓存 · 完成", lead = { GlassGlyph("container") })
            }
        }
        LiuliSeg(listOf("总览", "任务", "消息", "我的"), tab, { it }, { tab = it }, Modifier.align(Alignment.CenterHorizontally))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Widget(Modifier.weight(1f), "server", "nas-01 在线", hxPalette().info, "运行", "19:46", 0.66f, "30", 2)
            Widget(Modifier.weight(1f), "flame", "今日任务", hxPalette().chart3, "完成", "4", 0.4f, "10", 4, segments = 10)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Widget(Modifier.weight(1f), "shield-check", "备份", c.success, "本周", "6/7", 0.86f, "7", 1)
            Widget(Modifier.weight(1f), "activity", "失败重试", c.danger, "今天", "12:21", 0.55f, "", 3)
        }
    }
}

/** 圆钮: 顶部胶囊的材质 (layout.css 220-235, Pill 档 + --ll-shadow, 不带主色微光)。 */
@Composable
private fun Round(icon: String, size: androidx.compose.ui.unit.Dp = 40.dp) =
    Box(Modifier.size(size).liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill), contentAlignment = Alignment.Center) { Icon(icon, Aioa.colors.text, 18.dp) }

/** 习惯小组件: Kit Card, 角标计数, 灰标签 + 大数字, Kit 分段表 (余量是未亮的段), 目标在右。 */
@Composable
private fun Widget(modifier: Modifier, icon: String, title: String, accent: Color, label: String, value: String, progress: Float, goal: String, streak: Int, segments: Int = 26) {
    val c = Aioa.colors
    Box(modifier) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(icon, accent, 16.dp); Text(title, c.text, AppleType.SUBHEAD, weight = FontWeight.SemiBold); Spacer(Modifier.weight(1f))
                Icon("flame", c.textSecondary, 12.dp); Text("$streak", c.textSecondary, AppleType.CAPTION1)
            }
            Spacer(Modifier.height(6.dp))
            Text(label, c.textSecondary, AppleType.FOOTNOTE)
            Row(verticalAlignment = Alignment.Bottom) {
                Text(value, c.text, AppleType.TITLE1, weight = FontWeight.Medium); Spacer(Modifier.weight(1f))
                if (goal.isNotEmpty()) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) { Icon("circle-check", c.textSecondary, 11.dp); Text(goal, c.textSecondary, AppleType.CAPTION1) }
            }
            Meter(progress, accent, Modifier.fillMaxWidth().height(10.dp), segments = segments)
        }
    }
}
