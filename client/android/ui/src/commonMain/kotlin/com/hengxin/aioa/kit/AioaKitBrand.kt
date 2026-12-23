package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// 品牌外框 (#214): KitBrandMark (单色字标 |X|), KitBackdrop (单色点阵, 只在页头), KitPage (页头 + 内容); 对齐 Web ui/kit 的同名件
private const val VIEWPORT = 24f
private const val STROKE = 2f
private const val DOT_ALPHA = 0.07f
private const val DOT_ALPHA_DARK = 0.09f
private const val MARK_ALPHA = 0.04f
private val DOT_GAP = 16.dp
private val DOT_R = 1.dp
private val MARK_BIG = 120.dp
private val MARK_SHIFT = 16.dp
private const val TITLE_SP = 22

// 字标的线段 (24 单位视口): 左竖线, 右竖线, 中间 X 两笔
private val MARK_LINES = listOf(
    floatArrayOf(5f, 4f, 5f, 20f),
    floatArrayOf(19f, 4f, 19f, 20f),
    floatArrayOf(8f, 6f, 16f, 18f),
    floatArrayOf(16f, 6f, 8f, 18f),
)

/** 品牌徽章: 单色线条字标 "|X|", 圆头描边, 颜色取当前文字色。 */
@Composable
fun KitBrandMark(modifier: Modifier = Modifier, size: Dp = 24.dp, tint: Color = Aioa.colors.text) {
    Canvas(modifier.size(size)) {
        val k = this.size.minDimension / VIEWPORT
        MARK_LINES.forEach { (x1, y1, x2, y2) ->
            drawLine(tint, Offset(x1 * k, y1 * k), Offset(x2 * k, y2 * k), STROKE * k, StrokeCap.Round)
        }
    }
}

/** 页头背景: 前景色低透明度的点阵, 自上而下只淡出 alpha (不出彩色渐变); mark 为真时右上角一个大号字标水印。 */
@Composable
fun KitBackdrop(modifier: Modifier = Modifier, mark: Boolean = true, content: @Composable BoxScope.() -> Unit = {}) {
    val base = Aioa.colors.text
    val top = if (Aioa.tokens.dark) DOT_ALPHA_DARK else DOT_ALPHA
    Box(modifier.clipToBounds()) {
        Box(
            Modifier.matchParentSize().drawBehind {
                val gap = DOT_GAP.toPx()
                val r = DOT_R.toPx()
                var y = gap / 2
                while (y < size.height) {
                    val a = top * (1f - y / size.height)
                    var x = gap / 2
                    while (x < size.width) {
                        drawCircle(base.copy(alpha = a), r, Offset(x, y))
                        x += gap
                    }
                    y += gap
                }
            },
        )
        // 水印不参与量高: 页头多高由内容定, 不被 120 的字标撑开
        if (mark) Box(Modifier.matchParentSize()) {
            KitBrandMark(Modifier.align(Alignment.TopEnd).offset(x = MARK_SHIFT, y = -MARK_SHIFT), MARK_BIG, base.copy(alpha = MARK_ALPHA))
        }
        content()
    }
}

/**
 * 整页: 页头叠在 KitBackdrop 上, 下面是内容; scroll 为假时由内容自己滚动。
 * 有返回 (二级页) 时页头就是统一顶栏 [PageBar]: 56dp, 返回方块, 标题 17 左对齐, 说明在标题下, actions 在右;
 * 没有返回 (栏根页, 插槽卡片里) 时是大页头: 图标 (没给是品牌字标), 标题 22, 说明, 右侧动作。
 */
@Composable
fun KitPage(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: String? = null,
    onBack: (() -> Unit)? = null,
    scroll: Boolean = true,
    actions: @Composable RowScope.() -> Unit = {},
    // 页面要自己滚到某处时给 (接入进度出现时滚到眼前); 不给用内部的
    scrollState: ScrollState? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Aioa.colors
    val state = scrollState ?: rememberScrollState()
    val body = if (scroll) Modifier.verticalScroll(state) else Modifier
    Column(modifier.fillMaxWidth().then(body)) {
        // 二级页的顶栏只有 56 高, 右上是动作钮, 不放字标水印
        KitBackdrop(Modifier.fillMaxWidth(), mark = onBack == null) {
            if (onBack != null) PageBar(title, onBack, Modifier.padding(bottom = 4.dp), sub = subtitle.orEmpty(), actions = actions)
            else Row(
                Modifier.fillMaxWidth().padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 24.dp, bottom = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // 没给图标时放品牌字标 (与 Web KitPage 一致)
                if (icon != null) Glyph(icon) else GlyphBox { KitBrandMark(size = 18.dp) }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title, c.text, TITLE_SP, weight = FontWeight.SemiBold)
                    subtitle?.let { Text(it, c.textSecondary, 13, maxLines = 2) }
                }
                actions()
            }
        }
        Column(
            Modifier.fillMaxWidth().padding(start = PAGE_MARGIN, end = PAGE_MARGIN, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
            content = content,
        )
    }
}
