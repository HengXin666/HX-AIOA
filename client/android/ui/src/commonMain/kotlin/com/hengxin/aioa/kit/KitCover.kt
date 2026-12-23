package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 封面卡与封面 (对齐 HX-UI CoverCard / TextCover / TrendCover, v2.27.0, #874): 封面墙上的一张卡 = 封面 + 至多两行标题 + 一行灰色元信息,
// 整卡一个点按 (长按给调用方出菜单); 不放标签, 徽章, 按钮。没图的条目用大字封面或走势封面 (大字 + 说明 + 底部无轴面积走势), 图形画终态不做入场动画。
// 只用令牌色: 卡底同容器 (slab), 封面底 surfaceAlt, 走势取图表主色
private const val META_SEP = " · "
private const val DIM_ALPHA = 0.6f
private const val TREND_H = 0.52f
private const val FILL_ALPHA = 0.18f
private const val TREND_PAD = 0.12f
private const val LONG_TITLE = 14

/** 封面卡 (HX-UI CoverCard): [aspect] 给了时封面按比例裁切, 否则按封面自己的高; [dim] 失效的条目淡显。 */
@Composable
fun KitCoverCard(
    title: String,
    modifier: Modifier = Modifier,
    meta: List<String> = emptyList(),
    aspect: Float? = null,
    titleLines: Int = 2,
    dim: Boolean = false,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    cover: (@Composable BoxScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(Aioa.metrics.radius)
    Column(modifier.fillMaxWidth().pressable(onClick, onLongClick).slab(shape).clip(shape).alpha(if (dim) DIM_ALPHA else 1f).semantics(mergeDescendants = true) {}) {
        if (cover != null) Box(Modifier.fillMaxWidth().then(if (aspect != null) Modifier.aspectRatio(aspect) else Modifier).background(c.surfaceAlt).clipToBounds(), content = cover)
        Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, c.text, 15, weight = FontWeight.Medium, maxLines = titleLines)
            if (meta.isNotEmpty()) Text(meta.joinToString(META_SEP), c.textSecondary, 12)
        }
    }
}

/** 大字封面 (HX-UI TextCover): 没图的快讯用标题当封面, 长标题换小一档, 至多 3 行; 底部小字是来源。[aspect] 为 null 时铺满外框。 */
@Composable
fun KitTextCover(title: String, modifier: Modifier = Modifier, caption: String? = null, aspect: Float? = 5f / 4f) {
    val c = Aioa.colors
    Box(modifier.fillMaxWidth().then(if (aspect != null) Modifier.aspectRatio(aspect) else Modifier.fillMaxSize()).background(c.surfaceAlt).padding(14.dp)) {
        Text(title, c.text, if (title.length > LONG_TITLE) 17 else 22, Modifier.align(Alignment.TopStart), weight = FontWeight.SemiBold, maxLines = 3, tight = true)
        caption?.let { Text(it, c.textSecondary, 12, Modifier.align(Alignment.BottomStart)) }
    }
}

/** 走势封面 (HX-UI TrendCover): 左上大字 (已格式化的现值) + 至多两行说明, 下半是无轴面积走势; 少于两个点只有字。 */
@Composable
fun KitTrendCover(value: String, values: List<Float>, modifier: Modifier = Modifier, caption: String? = null, aspect: Float = 4f / 3f) {
    val c = Aioa.colors
    val tone = chartPalette().primary
    Box(modifier.fillMaxWidth().aspectRatio(aspect).background(c.surfaceAlt)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(value, c.text, 22, weight = FontWeight.SemiBold)
            caption?.let { Text(it, c.textSecondary, 12, maxLines = 2, tight = true) }
        }
        if (values.size > 1) Canvas(Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(TREND_H)) {
            val lo = values.min()
            val hi = values.max()
            val span = (hi - lo).takeIf { it > 0f } ?: 1f
            // 下限留一截空 (同 HX-UI domain auto): 小幅涨跌也看得出, 线不贴底
            val floor = lo - span * TREND_PAD
            val range = hi - floor
            val pts = values.mapIndexed { i, v -> i * size.width / (values.size - 1) to size.height - (v - floor) / range * size.height }
            val line = Path().apply { pts.forEachIndexed { i, (x, y) -> if (i == 0) moveTo(x, y) else lineTo(x, y) } }
            val area = Path().apply { addPath(line); lineTo(size.width, size.height); lineTo(0f, size.height); close() }
            drawPath(area, tone.copy(alpha = FILL_ALPHA))
            drawPath(line, tone, style = Stroke(1.5.dp.toPx(), cap = StrokeCap.Round))
        }
    }
}

/**
 * 封面图: 经 [LocalKitImages] 加载 https 图, 铺满外框裁切; 加载中留空底 (外框是 surfaceAlt), 没有加载器, 不是 https 或取不到时画 [fallback]
 * (同 HX-UI: 卡片不出错图, 调用方换成大字封面)。
 */
@Composable
fun KitCoverImage(url: String, alt: String?, modifier: Modifier = Modifier, fallback: @Composable () -> Unit) {
    val loader = LocalKitImages.current
    if (loader == null || !url.startsWith("https://")) return fallback()
    val state by produceState<CoverLoad>(CoverLoad.Loading, url, loader) {
        value = runCatching { loader.load(url) }.getOrNull()?.let { CoverLoad.Ready(it) } ?: CoverLoad.Failed
    }
    when (val s = state) {
        CoverLoad.Loading -> Box(modifier.fillMaxSize())
        CoverLoad.Failed -> fallback()
        is CoverLoad.Ready -> Image(s.img, alt, modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

private sealed interface CoverLoad {
    data object Loading : CoverLoad
    data object Failed : CoverLoad
    data class Ready(val img: ImageBitmap) : CoverLoad
}
