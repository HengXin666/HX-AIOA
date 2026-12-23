package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

// 三态 (#537 加载不留白, docs/design/ui-spec/patterns/states.md): 空 KitQuiet, 加载 KitLoading, 出错 KitError; 与 Web kit/states.tsx 同名同参
private const val STALE_ALPHA = 0.55f
private val STATE_DROP = 8.dp
private const val HINT_SP = 13
private const val LOADING_ROWS = 3
private const val ROW_FADE = 0.18f
// motion.md §1.3 breathe: 一个来回 1200ms
private const val PULSE_MS = 600
private const val INLINE_W = 64
private const val INLINE_H = 12
// 胶囊骨架 (同 Web CHIP_WIDTHS 的意思): 与一排两到四字的标签相近
private val CHIP_WIDTHS = listOf(64, 80, 72, 88)
private const val CHIP_H = 32
private val ROW_WIDTHS = listOf(140, 110, 80)
// Paragraph 的行高 (字号 + 6), 图标框同高才与首行居中
private val LINE_H = (HINT_SP + 6).dp

/** 没内容: 图标 + 一句话说清为什么空, 可带一个动作。 */
@Composable
fun KitQuiet(text: String, modifier: Modifier = Modifier, icon: String = "inbox", tone: KitTone = KitTone.Muted, action: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Column(modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        StateLine(icon, text, c.textSecondary, tone.color(c.textSecondary))
        action?.invoke()
    }
}

/**
 * 加载: 与列表行同形的骨架 (圆点 + 两行), 透明度呼吸 (减少动画时不动), 依次变淡, 不留白也不跳版。
 * height: 与内容同形的一整块 (图表, 预览); inline: 行内一小段, 替一个还没到的值 (计数, 状态, 路径); chips: 一排胶囊, 替还没到的一排标签。与 Web 同参。
 */
@Composable
@OptIn(ExperimentalLayoutApi::class)
fun KitLoading(modifier: Modifier = Modifier, rows: Int = LOADING_ROWS, height: Int? = null, inline: Boolean = false, chips: Int = 0) {
    val c = Aioa.colors
    // 快的加载不闪骨架: 晚 200ms 才出现 (motion.md 2 骨架), 之前留同尺寸的空位; 减少动画时直接出现
    val still = LocalReduceMotion.current
    var late by remember { mutableStateOf(still) }
    LaunchedEffect(Unit) { if (!late) { delay(HxMotion.SPINNER_DELAY_MS); late = true } }
    val enter by animateFloatAsState(if (late) 1f else 0f, HxMotion.fadeIn(), label = "skeleton")
    // 减少动画时不呼吸 (截图测试也靠它: 无限动画等不到空闲)
    val a = enter * if (still) 1f else rememberInfiniteTransition().animateFloat(0.4f, 1f, infiniteRepeatable(tween(PULSE_MS, easing = androidx.compose.animation.core.EaseInOutSine), RepeatMode.Reverse)).value
    val shape = RoundedCornerShape(AioaShape.tag)
    if (inline) return Box(modifier.alpha(a).width(INLINE_W.dp).height(INLINE_H.dp).clip(shape).background(c.surfaceAlt))
    if (height != null) return Box(modifier.alpha(a).fillMaxWidth().height(height.dp).clip(shape).background(c.surfaceAlt))
    if (chips > 0) return FlowRow(modifier.alpha(a), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(chips) { i -> Box(Modifier.width(CHIP_WIDTHS[i % CHIP_WIDTHS.size].dp).height(CHIP_H.dp).clip(RoundedCornerShape(50)).background(c.surfaceAlt)) }
    }
    Column(modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        repeat(rows) { i ->
            Row(Modifier.alpha(a * (1f - i * ROW_FADE)), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.width(16.dp).height(16.dp).clip(RoundedCornerShape(50)).background(c.surfaceAlt))
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.width(ROW_WIDTHS[i % ROW_WIDTHS.size].dp).height(14.dp).clip(shape).background(c.surfaceAlt))
                    Box(Modifier.width(64.dp).height(10.dp).clip(shape).background(c.surfaceAlt))
                }
            }
        }
    }
}

/** 出错: 红色图标 + 原因原样 (有标题时标题在上), 给了 onRetry 就有 "重试"。 */
@Composable
fun KitError(reason: String, modifier: Modifier = Modifier, title: String? = null, onRetry: (() -> Unit)? = null) {
    val c = Aioa.colors
    Column(modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        StateLine("alert-triangle", title ?: reason, c.danger, c.text)
        if (title != null) Paragraph(reason, c.textSecondary, HINT_SP, modifier = Modifier.padding(start = 24.dp))
        onRetry?.let { HxButton("重试", it, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "rotate-cw") }
    }
}

/**
 * 按 [CardState] 选三态之一的外壳 (README 第 5 节): 加载 [KitLoading], 空 [KitQuiet], 错误 [KitError],
 * 过期是内容变淡并标出最后更新时间, 正常直接显示内容。
 */
@Composable
fun StateBody(
    state: CardState,
    emptyText: String = "暂无数据",
    onRetry: (() -> Unit)? = null,
    emptyIcon: String = "inbox",
    content: @Composable ColumnScope.() -> Unit,
) {
    // 换态 (骨架 -> 内容 / 错误): crossfade, 尺寸 smooth (motion.md 2 骨架 -> 内容); 同一态里的数据变化不换场
    val still = LocalReduceMotion.current
    AnimatedContent(
        state,
        transitionSpec = {
            (if (still) EnterTransition.None togetherWith ExitTransition.None else kitSwap()) using
                SizeTransform(clip = false) { _, _ -> HxMotion.smooth(IntSize.VisibilityThreshold) }
        },
        contentKey = { it::class },
        label = "stateBody",
    ) { s ->
        when (s) {
            CardState.Loading -> KitLoading(rows = 1)
            CardState.Empty -> KitQuiet(emptyText, icon = emptyIcon)
            is CardState.Error -> KitError(s.reason, onRetry = onRetry)
            is CardState.Stale -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.alpha(STALE_ALPHA), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
                Text("已过期 · 最后更新 ${s.lastUpdate}", Aioa.colors.warning, 12)
            }
            CardState.Ready -> Column(verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
        }
    }
}

/** 状态行: 16 的图标 + 一句话 (可换行), 图标与首行文字居中对齐。 */
@Composable
private fun StateLine(icon: String, text: String, tint: Color, ink: Color) {
    // 出现 (motion.md 2 空状态): 图标淡入 + 从下 8dp smooth 升起, 文字晚一拍 (错峰一格); 只播一次
    Row(verticalAlignment = Alignment.Top) {
        Box(Modifier.height(LINE_H).hxAppear(0, STATE_DROP), contentAlignment = Alignment.Center) { Icon(icon, tint, 16.dp) }
        Spacer(Modifier.width(8.dp))
        Paragraph(text, ink, HINT_SP, modifier = Modifier.hxAppear(1, STATE_DROP))
    }
}

/** 多行文字: 摘要, 公告条目等需要换行的地方用它, 单行标题仍用 [Text]。 */
@Composable
fun Paragraph(text: String, color: Color, sizeSp: Int, maxLines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier) {
    BasicText(
        text,
        modifier,
        style = TextStyle(color = color, fontSize = sizeSp.sp, fontFamily = LocalFonts.current.of(sizeSp), letterSpacing = AppleType.tracking(sizeSp).em, lineHeight = (sizeSp + 6).sp),
        overflow = TextOverflow.Ellipsis,
        maxLines = maxLines,
    )
}
