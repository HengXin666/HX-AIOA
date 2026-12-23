package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AppleType
import com.hengxin.hxui.CONTENT_LAYER
import com.hengxin.hxui.Card
import com.hengxin.hxui.CardHeader
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HomeRow
import com.hengxin.hxui.HomeSection
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.hxui.Liuli
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.LiuliWeight
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.StatTile
import com.hengxin.hxui.Text
import com.hengxin.hxui.glassBackdrop
import com.hengxin.hxui.liuli
import com.hengxin.hxui.liuliShadow
import com.hengxin.hxui.liuliWash

// 质感页 (琉璃, #281): 材质只有一种, α / 模糊 / 饱和只写在 Liuli.kt; 这里按档摆出材质, 再摆 Kit 的玻璃件。都画在 LiuliStage 的壁纸上。

private val SWATCH_H = 64.dp
private val DOCK_PHONE_H = 380.dp

/** 质感页: 材质五档, 薄涂与投影, Kit 玻璃件, 浮在列表上的胶囊与岛。 */
@Composable
fun MaterialDemo() {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("琉璃材质", c.text, AppleType.TITLE1, weight = FontWeight.SemiBold)
            Paragraph("一种材质按用途选档, 数字只在 Liuli.kt; 页面只用 Kit 件或 Modifier.liuli / liuliWash", c.textSecondary, AppleType.FOOTNOTE)
        }
        Weights()
        Parts()
        Floating()
    }
}

/** Modifier.liuli 的五档 (模糊壁纸) 与 liuliWash (玻璃上的内嵌件, 不模糊); 停靠卡带主色微光, 浮层用浮起投影。 */
@Composable
private fun Weights() {
    val shape = RoundedCornerShape(Liuli.radiusSm)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LiuliWeight.entries.forEach { w -> Swatch(w.name, Modifier.weight(1f).liuli(shape, w)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Swatch("停靠卡", Modifier.weight(1f).liuliShadow(shape).liuli(shape))
            Swatch("浮层", Modifier.weight(1f).liuliShadow(shape, float = true).liuli(shape, LiuliWeight.Dialog))
            Swatch("薄涂", Modifier.weight(1f).liuliWash(shape))
        }
    }
}

@Composable
private fun Swatch(label: String, modifier: Modifier) {
    Box(modifier.height(SWATCH_H), contentAlignment = Alignment.Center) { Text(label, Aioa.colors.text, AppleType.CAPTION1) }
}

/** LocalLiuli 下的 Kit 件: Card, HomeSection (ListGroup + HomeRow, 行间 Hairline), KitRowGroup + KitRow, StatTile, KitSegment。 */
@Composable
private fun Parts() {
    val c = Aioa.colors
    var seg by remember { mutableStateOf("运行中") }
    Card {
        CardHeader("cpu", "Card", "liuliWash")
        Text("琉璃首页与岛弹层里的卡是薄涂, 圆角 10", c.textSecondary, AppleType.FOOTNOTE)
    }
    KitSegment(listOf("全部", "运行中", "已完成"), seg, { it }, { seg = it })
    Column {
        HomeSection("HomeSection", action = "全部") {
            HomeRow("nas-01", "在线 · 18 天", "12:41", lead = { GlassGlyph("server", c.success) })
            HomeRow("备份", "6 小时前", "成功", divider = true, lead = { GlassGlyph("shield-check", c.warning) })
        }
    }
    KitRowGroup {
        KitRow("PR 审查 #231", "codex · 20:32 开始", value = "62%", status = "运行中", lead = { GlassGlyph("git-pull-request", c.accent) })
        KitRow("同步收件箱", "邮件 · 09:40", value = "32 封", lead = { GlassGlyph("inbox") }, end = { MetaChevron() })
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        StatTile("check", "14", "任务完成", Modifier.weight(1f), dot = c.success)
        StatTile("inbox", "32", "收件箱", Modifier.weight(1f))
        StatTile("alert-triangle", "1", "告警", Modifier.weight(1f), dot = c.warning)
    }
}

/** 浮在内容上的件: 列表登记在手机的取样源上 (CONTENT_LAYER), 顶部胶囊 (Pill 档) 与三岛 dock 透过它看到壁纸 + 列表。 */
@Composable
private fun Floating() {
    val c = Aioa.colors
    var open by remember { mutableStateOf<Island?>(null) }
    LiuliPhone(Modifier.fillMaxWidth().height(DOCK_PHONE_H)) { g ->
        Column(Modifier.fillMaxSize().glassBackdrop(g, CONTENT_LAYER).padding(top = 64.dp, start = 12.dp, end = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KitRowGroup {
                listOf("container" to "重建 gallery 镜像", "download" to "备份 nas-01", "tag" to "降价提醒").forEach { (ic, t) -> KitRow(t, "nas-01", lead = { GlassGlyph(ic) }) }
            }
        }
        Row(
            Modifier.align(Alignment.TopEnd).padding(12.dp).liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g).padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) { Icon("scan-line", c.text, 20.dp); Icon("bell", c.text, 20.dp) }
        Box(Modifier.align(Alignment.TopStart).padding(12.dp).size(44.dp).liuliShadow(CircleShape, glow = false).liuli(CircleShape, LiuliWeight.Pill, g), contentAlignment = Alignment.Center) {
            com.hengxin.aioa.kit.KitAvatar("恒心", 40.dp, com.hengxin.aioa.kit.Face.Person(null))
        }
        IslandDock(
            IslandSpec("circle-plus", "新建"), IslandSpec("menu", "切换项目", text = "HX-AIOA"), IslandSpec("bell", "需要我知道的事", 2),
            open, { open = if (open == it) null else it }, Modifier.align(Alignment.BottomCenter), g,
        )
    }
}
