package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable

// 详情页的展示部分 (#203, 对照 Web Showcase.tsx): 分类与标签, 截图 (横滑, 点开全屏), 分面与适用范围
private val SHOT_H = 220.dp
private val SHOT_W = 124.dp
private val SHOT_SHAPE = RoundedCornerShape(AioaShape.control)
private const val CAPTION_SP = 12

/** 分类 (实心) 与自由标签 (#前缀), 一行横滑。 */
@Composable
fun ShowTags(e: PluginEntry) {
    if (e.category.isEmpty() && e.tags.isEmpty()) return
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        e.category.forEach { SoftTag(it, c.accent) }
        e.tags.forEach { SoftTag("#$it", c.textSecondary) }
    }
}

/** 截图: 横向滑动, 点一张全屏看, 全屏里点左半边上一张, 右半边下一张, 底部说明。 */
@Composable
fun PluginGallery(shots: List<GalleryShot>) {
    if (shots.isEmpty()) return
    val c = Aioa.colors
    var open by remember { mutableStateOf<Int?>(null) }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        shots.forEachIndexed { i, s ->
            Column(Modifier.width(SHOT_W).pressable { open = i }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val img = rememberAsset(s.url)
                Box(Modifier.width(SHOT_W).height(SHOT_H).clip(SHOT_SHAPE).background(c.surfaceAlt)) {
                    if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
                s.caption?.let { Text(it, c.textSecondary, CAPTION_SP) }
            }
        }
    }
    val i = open ?: return
    val shot = shots[i]
    Dialog({ open = null }, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            val img = rememberAsset(shot.url)
            if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxSize().pressable { open = (i - 1 + shots.size) % shots.size })
                Box(Modifier.weight(1f).fillMaxSize().pressable { open = (i + 1) % shots.size })
            }
            Text("${shot.caption ?: "截图"}  ${i + 1} / ${shots.size}", Color.White, CAPTION_SP + 1, Modifier.align(Alignment.BottomCenter).padding(24.dp))
        }
    }
}

/** 适用范围与特性: 服务端从清单推的分面, 再加适用范围一句。 */
@Composable
fun FacetsGroup(e: PluginEntry) {
    val f = e.facets
    if (f == null && !e.tenancy) return
    SettingsGroup("适用范围与特性", if (e.tenancy) "适用范围: $TENANCY_LABEL" else null) {
        if (f != null) {
            InfoRow("平台", f.platforms.joinToString(", ") { platformLabel(it) })
            RowDivider(false)
            InfoRow("需要 Agent", if (f.agent) "是" else "否")
            RowDivider(false)
            InfoRow("带服务端代码", if (f.server) "是" else "否")
            RowDivider(false)
            InfoRow("连接外部服务", f.external.joinToString(", ").ifEmpty { "不连" })
        }
    }
}
