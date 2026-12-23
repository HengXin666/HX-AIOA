// HX-UI: 无对应件 (几何沿用首页顶栏 HomeTopBar)。二级页的顶栏与整页骨架, 让首页, 聊天, 设置, 子页换页时标题不跳。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** 页边距: 内容左右与顶栏无返回时的标题同一条线。 */
val PAGE_MARGIN = 16.dp
private val PAGE_BOTTOM = 24.dp
// 顶栏几何: 左右各 4, 左按钮 48 (触区不小于 48); 有返回时标题紧跟按钮落在 x=52 (与聊天页 ChatHeader 同一条竖线), 没有返回时落在页边距 16 上
internal val BAR_EDGE = 4.dp
internal val BAR_BUTTON = 48.dp
private val TITLE_AFTER_BUTTON = 0.dp
private val TITLE_NO_BUTTON = PAGE_MARGIN - BAR_EDGE
private const val TITLE_SP = 17
private const val SUB_SP = 12
// 滚动后顶栏底边的细线
private val EDGE_W = 0.5.dp
// 内容限宽: 平板上一列设置不拉满整屏
val PAGE_MAX = 680.dp

/** 顶栏右侧的一个动作: 给了图标是圆钮 ([TopBarRound]); 没图标是次要胶囊, 给要带数字的 "保存 (3)" 这类。 */
@Immutable
data class PageAction(
    val label: String,
    val icon: String? = null,
    val active: Boolean = false,
    val loading: Boolean = false,
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

/** 顶栏左边的方块按钮 (开侧栏, 返回): 48dp 触区, 控件圆角; dot 为有未读。 */
@Composable
fun TopBarSquare(icon: String, onClick: () -> Unit, modifier: Modifier = Modifier, dot: Boolean = false, label: String = iconLabel(icon)) {
    val c = Aioa.colors
    Box(modifier.size(BAR_BUTTON).clip(RoundedCornerShape(AioaShape.control)).iconButton(if (dot) "$label, 有未读" else label, onClick).pressable(onClick), contentAlignment = Alignment.Center) {
        Icon(icon, c.text, 22.dp)
        // 未读点弹出 / 收起同角标 (motion.md 3.9)
        AnimatedVisibility(dot, Modifier.align(Alignment.TopEnd), enter = hxPopIn(HxMotion.BADGE_SCALE), exit = hxPopOut(HxMotion.BADGE_SCALE)) {
            Box(
                Modifier.padding(top = 9.dp, end = 8.dp).size(9.dp).clip(CircleShape)
                    .background(c.background).padding(1.5.dp).clip(CircleShape).background(c.danger),
            )
        }
    }
}

/**
 * 二级页顶栏, 与首页顶栏 / 聊天页标题栏同一套: 56dp 高, 左 48dp 圆角方块返回, 标题 17 半粗左对齐 (副标题 12 次要色),
 * 右上至多一颗圆钮; actions 给要放别的件的页 (插件页面的按钮组)。
 * scrolled: 内容滚离顶部时为真, 底边一道细线按 color 补间淡入 (motion.md 4 材质渐入), 回到顶部淡出; 标题与副标题换字时 crossfade。
 */
@Composable
fun PageBar(
    title: String,
    onBack: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    sub: String = "",
    action: PageAction? = null,
    actions: @Composable RowScope.() -> Unit = {},
    scrolled: Boolean = false,
) {
    val c = Aioa.colors
    val edge by animateColorAsState(if (scrolled) c.border else c.border.copy(alpha = 0f), hxSpec(HxMotion.color()), label = "bar-edge")
    Row(
        modifier.fillMaxWidth().height(BAR_HEIGHT).drawBehind {
            if (edge.alpha > 0f) drawLine(edge, Offset(0f, size.height - EDGE_W.toPx() / 2), Offset(size.width, size.height - EDGE_W.toPx() / 2), EDGE_W.toPx())
        }.padding(horizontal = BAR_EDGE),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) TopBarSquare("chevron-left", onBack)
        AnimatedContent(
            title to sub,
            Modifier.weight(1f).padding(start = if (onBack != null) TITLE_AFTER_BUTTON else TITLE_NO_BUTTON, end = 8.dp),
            transitionSpec = { hxCrossfade() using SizeTransform(clip = false) { _, _ -> HxMotion.smooth() } },
            label = "page-title",
        ) { (t, s) ->
            Column(Modifier.fillMaxWidth()) {
                Text(t, c.text, TITLE_SP, weight = FontWeight.SemiBold)
                if (s.isNotEmpty()) Text(s, c.textSecondary, SUB_SP)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp), content = actions)
        action?.let { a ->
            if (a.icon != null) TopBarRound(a.icon, a.active, a.label) { if (a.enabled) a.onClick() }
            // 胶囊右缘与圆钮的圆对齐 (圆在 48 触区里各缩 6)
            else HxButton(a.label, a.onClick, Modifier.padding(end = 6.dp), HxButtonVariant.Secondary, HxButtonSize.Sm, enabled = a.enabled, loading = a.loading)
        }
    }
}

/**
 * 整页骨架: [PageBar] + 一列内容 (左右页边距 16, 平板限宽居中, 底部留 24)。
 * gap 是区块间距: 设置类分组页用 24, 卡片列用 Aioa.metrics.gap; scroll 为假时内容自己滚动。
 */
@Composable
fun PageFrame(
    title: String,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    sub: String = "",
    action: PageAction? = null,
    gap: Dp = Aioa.metrics.gap,
    scroll: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scrollState = rememberScrollState()
    val moved by remember { derivedStateOf { scrollState.value > 0 } }
    Column(modifier.fillMaxSize().background(Aioa.colors.page)) {
        PageBar(title, onBack, sub = sub, action = action, scrolled = scroll && moved)
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            val body = if (scroll) Modifier.verticalScroll(scrollState) else Modifier
            Column(
                Modifier.widthIn(max = PAGE_MAX).fillMaxWidth().then(body).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 4.dp, bottom = PAGE_BOTTOM),
                verticalArrangement = Arrangement.spacedBy(gap),
                content = content,
            )
        }
    }
}
