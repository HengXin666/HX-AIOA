package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

// 媒体海报 (#909 #915, 与 Web kit/poster.tsx 同名同义): 番剧, 书籍, 游戏, 搜索结果通用, 不认哪种媒体;
// 2:3 封面 (取不到画占位, 高度不变), 左上角标, 标题两行 (固定两行高, 一排对齐), 次行, "看到 9/13" + 细进度条 (没有总数只写数, 不画条), 点整张
private const val POSTER_ASPECT = 2f / 3f
private const val TITLE_SP = 14
private const val TITLE_LINES = 2
// 同 Text 多行行高 (sizeSp * 1.45)
private const val LINE_H = 1.45f
private const val SMALL_SP = 12
private const val DIM_ALPHA = 0.6f
private const val BADGE_SCRIM = 0.85f
private const val PERCENT_ONE = 1f
private val PLACEHOLDER_ICON = 24.dp
private val BADGE_DOT = 6.dp
private val BADGE_INSET = 6.dp
private val QUICK_GAP = 8.dp
// 网格: 宽屏每张约 128dp (同 Web 8rem), 窄屏至少 3 列; 列间 8, 行间 16 (同 Web gap-x-2 gap-y-4)
private val CELL_MIN = 128.dp
private val GAP_X = 8.dp
private val GAP_Y = 16.dp
private const val MIN_COLS = 3

/** 卡片底部常显的全宽快捷按钮 (#1069, 同 Web KitPosterQuick): 点它只跑 [onQuick], 不触发 onOpen; busy 时转圈禁用。 */
data class KitPosterQuick(val label: String, val tone: KitTone = KitTone.Primary, val busy: Boolean = false, val enabled: Boolean = true, val onQuick: () -> Unit)

/** 进度: 已到第 i, 共 n (null 或 0 是不知道总数), label 是前缀 ("看到" "读到"); atCover (#2204) 只在封面底边画 2px 主色细条, 卡下不写进度字。 */
data class KitPosterProgress(val i: Int, val n: Int? = null, val label: String? = null, val atCover: Boolean = false)

/** 左上状态标签 (#2204, 同 Web KitPosterTag): 深灰底白字, on 时字用主色。 */
data class KitPosterTag(val text: String, val on: Boolean = false)

// 第二版 (#2204) 封面上的深色垫底与细条
private const val SCRIM = 0.7f
private const val BAR_TRACK = 0.4f
private val COVER_BAR = 2.dp
private const val TAG_SP = 11

/** 进度文字: "看到 9/13"; 不知道总数时 "读到 42" (同 Web posterProgressText)。 */
fun posterProgressText(p: KitPosterProgress): String = (p.label?.let { "$it " } ?: "") + p.i + (p.n?.takeIf { it > 0 }?.let { "/$it" } ?: "")

/** 网格列数: 至少 3 列, 宽了按每张约 128dp 加列 (同 Web minmax(min(8rem, (100% - 1rem) / 3), 1fr))。 */
fun kitPosterCols(widthDp: Float): Int = maxOf(MIN_COLS, ((widthDp + GAP_X.value) / (CELL_MIN.value + GAP_X.value)).toInt())

/** 第二版字段 (#2204): 左上状态标签 (有它时不画 badge), 右上等宽角标, 卡下 #标签, 卡下带色点的一行提示。 */
data class KitPosterExtra(val tag: KitPosterTag? = null, val corner: String? = null, val tags: List<String> = emptyList(), val hint: KitTag? = null)

/** 一张海报; [onOpen] 给了整张可点 (写了确认的由调用方先弹 KitConfirm); [quick] 给了最下面常显一个全宽快捷按钮; [extra] 是第二版的标签, 角标与提示; [onMenu] 给了长按整张调它 (调用方弹 KitMenu)。 */
@Composable
fun KitPoster(
    title: String,
    modifier: Modifier = Modifier,
    cover: String? = null,
    sub: String? = null,
    badge: KitTag? = null,
    progress: KitPosterProgress? = null,
    dim: Boolean = false,
    onOpen: (() -> Unit)? = null,
    quick: KitPosterQuick? = null,
    extra: KitPosterExtra = KitPosterExtra(),
    onMenu: (() -> Unit)? = null,
) {
    if (quick == null) return PosterCard(title, modifier, cover, sub, badge, progress, dim, onOpen, extra, onMenu)
    // 快捷按钮放在整张可点的区域外面: 点它不触发 onOpen, 变淡也不作用在它身上
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(QUICK_GAP)) {
        PosterCard(title, Modifier, cover, sub, badge, progress, dim, onOpen, extra, onMenu)
        HxButton(
            quick.label,
            quick.onQuick,
            Modifier.fillMaxWidth(),
            variant = if (quick.tone == KitTone.Danger) HxButtonVariant.Destructive else HxButtonVariant.Default,
            size = HxButtonSize.Sm,
            enabled = quick.enabled,
            loading = quick.busy,
        )
    }
}

@Composable
private fun PosterCard(title: String, modifier: Modifier, cover: String?, sub: String?, badge: KitTag?, progress: KitPosterProgress?, dim: Boolean, onOpen: (() -> Unit)?, extra: KitPosterExtra, onMenu: (() -> Unit)?) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.control)
    val titleH = with(LocalDensity.current) { (TITLE_SP * LINE_H * TITLE_LINES).sp.toDp() }
    Column(
        modifier.fillMaxWidth().then(if (onOpen != null || onMenu != null) Modifier.pressable(onClick = onOpen, onLongClick = onMenu) else Modifier).alpha(if (dim) DIM_ALPHA else 1f).semantics(mergeDescendants = true) { contentDescription = title },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(POSTER_ASPECT).clip(shape).background(c.surfaceAlt).border(1.dp, c.border, shape)) {
            val placeholder: @Composable () -> Unit = { Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) { Icon("image", c.textSecondary, PLACEHOLDER_ICON) } }
            if (cover != null) KitCoverImage(cover, title, Modifier.matchParentSize(), placeholder) else placeholder()
            extra.tag?.let { CoverTag(it.text, if (it.on) c.accent else Color.White, Modifier.align(Alignment.TopStart).padding(BADGE_INSET)) }
            extra.corner?.let { CoverTag(it, Color.White, Modifier.align(Alignment.TopEnd).padding(BADGE_INSET), mono = true) }
            if (extra.tag == null) badge?.let { PosterBadge(it, Modifier.align(Alignment.TopStart).padding(BADGE_INSET)) }
            val bar = progress?.takeIf { it.atCover && (it.n ?: 0) > 0 }
            if (bar != null) {
                val f = minOf(PERCENT_ONE, bar.i.toFloat() / (bar.n ?: 1))
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(COVER_BAR).background(Color.Black.copy(alpha = BAR_TRACK))) {
                    Box(Modifier.fillMaxWidth(f).height(COVER_BAR).background(c.accent))
                }
            }
        }
        Box(Modifier.height(titleH)) { Text(title, c.text, TITLE_SP, weight = FontWeight.Medium, maxLines = TITLE_LINES) }
        sub?.let { Text(it, c.textSecondary, SMALL_SP) }
        if (extra.tags.isNotEmpty()) Text(extra.tags.joinToString(" ") { "#$it" }, c.textSecondary, SMALL_SP, maxLines = 1)
        extra.hint?.let { PosterBadge(it, Modifier) }
        progress?.takeIf { !it.atCover }?.let { p ->
            Text(posterProgressText(p), c.textSecondary, SMALL_SP)
            p.n?.takeIf { it > 0 }?.let { n -> ProgressBar(minOf(PERCENT_ONE, p.i.toFloat() / n)) }
        }
    }
}

/** 封面上的状态标签与右上角标 (#2204): 深色垫底 (压得住任何封面), 4dp 圆角小字; mono 用等宽字 (评分)。 */
@Composable
private fun CoverTag(text: String, color: Color, modifier: Modifier, mono: Boolean = false) {
    Box(modifier.widthIn(max = 120.dp).clip(RoundedCornerShape(4.dp)).background(Color.Black.copy(alpha = SCRIM)).padding(horizontal = 6.dp, vertical = 2.dp)) {
        BasicText(text, maxLines = 1, style = TextStyle(color = color, fontSize = TAG_SP.sp, fontWeight = FontWeight.Medium, fontFamily = if (mono) FontFamily.Monospace else null))
    }
}

/** 封面上的角标: 同 KitTagChip (描边胶囊 + 语义色圆点, live 跳动), 垫一层半透明底才压得住封面。 */
@Composable
private fun PosterBadge(t: KitTag, modifier: Modifier) {
    val c = Aioa.colors
    val dot = t.tone.color(c.textSecondary)
    Row(
        modifier.widthIn(max = 160.dp).clip(CircleShape).background(c.page.copy(alpha = BADGE_SCRIM)).border(1.dp, c.border, CircleShape).padding(horizontal = 7.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (t.live) LiveDot(dot, BADGE_DOT) else Box(Modifier.size(BADGE_DOT).clip(CircleShape).background(dot))
        Text(t.text, c.text, SMALL_SP, weight = FontWeight.Medium)
    }
}

/** 海报网格: 列数随宽度 (kitPosterCols), 最后一排不满时空位留白; 没有海报时画 [empty] 一句空态 (KitQuiet), 不给就不画。 */
@Composable
fun <T> KitPosterGrid(items: List<T>, modifier: Modifier = Modifier, empty: String? = null, item: @Composable (T) -> Unit) {
    if (items.isEmpty()) {
        empty?.let { KitQuiet(it, modifier, icon = "image") }
        return
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val cols = kitPosterCols(maxWidth.value)
        Column(verticalArrangement = Arrangement.spacedBy(GAP_Y)) {
            items.chunked(cols).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP_X), verticalAlignment = Alignment.Top) {
                    for (k in 0 until cols) Box(Modifier.weight(1f)) { row.getOrNull(k)?.let { item(it) } }
                }
            }
        }
    }
}

// #2351 两种新排法: rail 一行横滑 (继续观看), 每张定宽; rows 左封面右文字, 一张一行, 右下 aux 与 quick 两个按钮
private val RAIL_W = 112.dp
private val ROW_COVER = 72.dp
private const val ROW_TITLE_SP = 15

/** 一行横滑的海报 (#2351 rail): 每张定宽 RAIL_W, 左右滑; 没有海报时画 [empty]。 */
@Composable
fun <T> KitPosterRail(list: List<T>, modifier: Modifier = Modifier, empty: String? = null, key: ((T) -> Any)? = null, card: @Composable (T) -> Unit) {
    if (list.isEmpty()) {
        empty?.let { KitQuiet(it, modifier, icon = "image") }
        return
    }
    LazyRow(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP_X)) {
        items(list, key = key) { Box(Modifier.width(RAIL_W)) { card(it) } }
    }
}

/**
 * 横卡海报 (#2351 rows): 左 2:3 小封面 (左上状态标签, 底边进度细条), 右边标题两行, 次行, #标签, 提示, 进度; 右下 [aux] (次按钮, 如 "选集") 与 [quick] (主按钮) 并排;
 * [onOpen] 整张可点, [onMenu] 长按; 按钮不触发 onOpen。
 */
@Composable
fun KitPosterRow(
    title: String,
    modifier: Modifier = Modifier,
    cover: String? = null,
    sub: String? = null,
    progress: KitPosterProgress? = null,
    dim: Boolean = false,
    extra: KitPosterExtra = KitPosterExtra(),
    onOpen: (() -> Unit)? = null,
    onMenu: (() -> Unit)? = null,
    aux: KitPosterQuick? = null,
    quick: KitPosterQuick? = null,
) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.control)
    Row(
        modifier.fillMaxWidth().then(if (onOpen != null || onMenu != null) Modifier.pressable(onClick = onOpen, onLongClick = onMenu) else Modifier).semantics(mergeDescendants = true) { contentDescription = title },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.width(ROW_COVER).aspectRatio(POSTER_ASPECT).alpha(if (dim) DIM_ALPHA else 1f).clip(shape).background(c.surfaceAlt).border(1.dp, c.border, shape)) {
            val placeholder: @Composable () -> Unit = { Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) { Icon("image", c.textSecondary, PLACEHOLDER_ICON) } }
            if (cover != null) KitCoverImage(cover, title, Modifier.matchParentSize(), placeholder) else placeholder()
            extra.tag?.let { CoverTag(it.text, if (it.on) c.accent else Color.White, Modifier.align(Alignment.TopStart).padding(4.dp)) }
            val bar = progress?.takeIf { it.atCover && (it.n ?: 0) > 0 }
            if (bar != null) {
                val f = minOf(PERCENT_ONE, bar.i.toFloat() / (bar.n ?: 1))
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(COVER_BAR).background(Color.Black.copy(alpha = BAR_TRACK))) {
                    Box(Modifier.fillMaxWidth(f).height(COVER_BAR).background(c.accent))
                }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, c.text, ROW_TITLE_SP, weight = FontWeight.Medium, maxLines = TITLE_LINES)
            sub?.let { Text(it, c.textSecondary, SMALL_SP) }
            if (extra.tags.isNotEmpty()) Text(extra.tags.joinToString(" ") { "#$it" }, c.textSecondary, SMALL_SP, maxLines = 1)
            extra.hint?.let { PosterBadge(it, Modifier) }
            progress?.takeIf { !it.atCover }?.let { p ->
                Text(posterProgressText(p), c.textSecondary, SMALL_SP)
                p.n?.takeIf { it > 0 }?.let { n -> ProgressBar(minOf(PERCENT_ONE, p.i.toFloat() / n)) }
            }
            if (aux != null || quick != null) Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(QUICK_GAP, Alignment.End)) {
                aux?.let { RowButton(it, HxButtonVariant.Secondary) }
                quick?.let { RowButton(it, if (it.tone == KitTone.Danger) HxButtonVariant.Destructive else HxButtonVariant.Default) }
            }
        }
    }
}

@Composable
private fun RowButton(b: KitPosterQuick, variant: HxButtonVariant) =
    HxButton(b.label, b.onQuick, variant = variant, size = HxButtonSize.Sm, enabled = b.enabled, loading = b.busy)
