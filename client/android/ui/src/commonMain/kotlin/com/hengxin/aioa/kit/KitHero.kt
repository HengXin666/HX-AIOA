package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlin.math.roundToInt

// 媒体富件 (#2351, 与 Web kit 同名同义, 目录 protocol/src/v1/ui-kit.ts): 条目头 KitHero, 只读评分 KitRating 与星级 KitStars, 底部弹层 KitSheet, 行首缩略图 KitThumb;
// 对齐 HX-UI: KitHero 是 Card + Image, KitSheet 是 Button + Sheet (KitOverlay), 只用令牌; 不认哪种媒体
private const val HERO_ASPECT = 2f / 3f
private val HERO_COVER = 96.dp
private val HERO_PAD = 14.dp
private val HERO_BLUR = 28.dp
// 模糊背景只露一层底色: 压暗 / 提亮让字读得清 (安卓 12 以下没有模糊, 只剩这层垫底)
private const val HERO_BACK_ALPHA = 0.5f
private const val HERO_VEIL = 0.72f
private const val HERO_TITLE_SP = 19
private const val HERO_LINES = 2
private const val SUB_SP = 13
private const val SMALL_SP = 12
private const val SCORE_SP = 28
private const val STAR_SP = 15
private const val STARS_SHOWN = 5
private const val FACT_SEP = " · "
private val SHEET_MAX = 560.dp
private val SHEET_SIDE = 20.dp
private val THUMB = 40.dp
private val THUMB_POSTER_W = 32.dp
private val THUMB_POSTER_H = 48.dp
private val THUMB_RADIUS = 8.dp

/** 星级 (只读): value 是 0 到 max 的数, 折成 5 颗, 不满一颗按比例描 (同 Web)。 */
@Composable
fun KitStars(value: Float, max: Int = 10, modifier: Modifier = Modifier, sizeSp: Int = STAR_SP) {
    val c = Aioa.colors
    val filled = (value / max.coerceAtLeast(1) * STARS_SHOWN).coerceIn(0f, STARS_SHOWN.toFloat())
    Row(modifier.semantics(mergeDescendants = true) { contentDescription = "$value / $max" }) {
        for (i in 0 until STARS_SHOWN) {
            val f = (filled - i).coerceIn(0f, 1f)
            Box {
                Text("★", c.border, sizeSp)
                if (f > 0f) Text("★", c.accent, sizeSp, Modifier.drawWithContent { clipRect(right = size.width * f) { this@drawWithContent.drawContent() } })
            }
        }
    }
}

/** 评分人数, 排名一行: "1796 人评分 · #617"。 */
fun kitRatingMeta(count: Int?, rank: Int?): String = listOfNotNull(count?.let { "$it 人评分" }, rank?.let { "#$it" }).joinToString(FACT_SEP)

/** 只读评分 (#2351): 大号分数 + 星级 + 人数与排名 + 我的评分 (0 是没打不画); [onOpen] 给了整块可点 (如打开打分弹层)。 */
@Composable
fun KitRating(score: Float, modifier: Modifier = Modifier, max: Int = 10, count: Int? = null, rank: Int? = null, mine: Int = 0, label: String? = null, onOpen: (() -> Unit)? = null) {
    val c = Aioa.colors
    val meta = kitRatingMeta(count, rank)
    Row(
        modifier.then(if (onOpen != null) Modifier.pressable(onClick = onOpen) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(kitScoreText(score), c.text, SCORE_SP, weight = FontWeight.SemiBold)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                KitStars(score, max)
                label?.let { Text(it, c.textSecondary, SMALL_SP) }
            }
            if (meta.isNotEmpty()) Text(meta, c.textSecondary, SMALL_SP)
        }
        if (mine > 0) Text("我的评分 $mine", c.accent, SMALL_SP, weight = FontWeight.Medium)
        if (onOpen != null) Icon("chevron-right", c.textSecondary, 16.dp)
    }
}

/** 分数文字: 整数不带小数点, 否则一位小数。 */
fun kitScoreText(score: Float): String {
    val tenth = (score * 10).roundToInt()
    return if (tenth % 10 == 0) "${tenth / 10}" else "${tenth / 10}.${tenth % 10}"
}

/** 元信息一行: "连载至 28 · 预定全 28 话"。 */
fun kitHeroFacts(facts: List<KitFact>): String = facts.joinToString(FACT_SEP) { "${it.label} ${it.value}".trim() }

/**
 * 条目头 (#2351, Animeko 条目页): 封面压在模糊背景上 (backdrop, 不给用封面), 标题两行, 次行, 元信息一行, 标签, 评分与按钮;
 * 只放在界面最前。模糊在安卓 12 及以上才有, 以下只剩一层底色垫底, 版面不变。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitHero(
    title: String,
    modifier: Modifier = Modifier,
    cover: String? = null,
    backdrop: String? = null,
    sub: String? = null,
    facts: List<KitFact> = emptyList(),
    tags: List<KitTag> = emptyList(),
    rating: (@Composable () -> Unit)? = null,
    actions: (@Composable () -> Unit)? = null,
) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.container)
    Box(modifier.fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.border, shape)) {
        (backdrop ?: cover)?.let { url ->
            KitCoverImage(url, null, Modifier.matchParentSize().blur(HERO_BLUR).alpha(HERO_BACK_ALPHA)) {}
            Box(Modifier.matchParentSize().background(c.surface.copy(alpha = HERO_VEIL)))
        }
        Column(Modifier.fillMaxWidth().padding(HERO_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val cs = RoundedCornerShape(AioaShape.control)
                Box(Modifier.width(HERO_COVER).aspectRatio(HERO_ASPECT).clip(cs).background(c.surfaceAlt).border(1.dp, c.border, cs), contentAlignment = Alignment.Center) {
                    val none: @Composable () -> Unit = { Icon("image", c.textSecondary, 24.dp) }
                    if (cover != null) KitCoverImage(cover, title, Modifier.matchParentSize(), none) else none()
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(title, c.text, HERO_TITLE_SP, weight = FontWeight.SemiBold, maxLines = HERO_LINES)
                    sub?.let { Text(it, c.textSecondary, SUB_SP) }
                    if (facts.isNotEmpty()) Text(kitHeroFacts(facts), c.textSecondary, SUB_SP, maxLines = HERO_LINES)
                    if (tags.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        tags.forEach { KitTagChip(it, it.tone.color(c.textSecondary)) }
                    }
                }
            }
            rating?.invoke()
            actions?.invoke()
        }
    }
}

/**
 * 底部弹层 (#2351): 页上只画一个按钮 (label, icon; primary 用主按钮), 点开从底部弹出 (KitOverlay Sheet), 标题 title (不给用 label), 里面任意内容可滚;
 * 关掉 (返回键, 点遮罩, 下滑) 回到原处, 页面滚动不动。弹层里不再开弹层。
 */
@Composable
fun KitSheet(label: String, modifier: Modifier = Modifier, icon: String? = null, title: String? = null, primary: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    var open by remember { mutableStateOf(false) }
    HxButton(label, { open = true }, modifier, variant = if (primary) HxButtonVariant.Default else HxButtonVariant.Secondary, icon = icon)
    if (!open) return
    KitOverlay({ open = false }, KitOverlayKind.Sheet) {
        SheetHeader(title ?: label)
        Column(
            Modifier.fillMaxWidth().heightIn(max = SHEET_MAX).verticalScroll(rememberScrollState()).padding(start = SHEET_SIDE, end = SHEET_SIDE, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) { content() }
    }
}

/** 行首缩略图 (#2351): thumb 方角 (默认), round 圆形 (人, 评价), poster 2:3 小封面; 取不到留底色。 */
@Composable
fun KitThumb(url: String, shape: String = PV_COVER_THUMB, modifier: Modifier = Modifier) {
    val (w, h, s) = when (shape) {
        PV_COVER_ROUND -> Triple(THUMB, THUMB, CircleShape as Shape)
        PV_COVER_POSTER -> Triple(THUMB_POSTER_W, THUMB_POSTER_H, RoundedCornerShape(AioaShape.tag))
        else -> Triple(THUMB, THUMB, RoundedCornerShape(THUMB_RADIUS))
    }
    Box(modifier.size(w, h).clip(s).background(Aioa.colors.surfaceAlt)) { KitCoverImage(url, null, Modifier.matchParentSize()) {} }
}
