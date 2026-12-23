package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private const val DISABLED_ALPHA = 0.45f
private const val SOFT_ALPHA = 0.12f

private class ButtonLook(val bg: Color, val fg: Color, val border: Color?)
private class ButtonBox(val height: Dp, val padH: Dp, val text: Int, val icon: Dp, val square: Boolean)

/**
 * HX-UI Button (同名同变体, variant / size 来自生成的 HxButtonVariant / HxButtonSize)。
 * 规范 (#230): 胶囊, 高 32 / 40 / 48, 按下微缩, 加载时保留文字并转圈, 每屏只放一个 Default。
 * 深色: Default 是白色实心胶囊 (近黑字), Secondary / Outline 是凸起的石墨玻璃 (T2), 有壁纸时走液态玻璃。
 * 两个 when 必须穷尽: HX-UI 加了变体, 这里编译不过, 提醒补上。
 */
@Composable
fun HxButton(
    text: String = "",
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: HxButtonVariant = HxButtonVariant.Default,
    size: HxButtonSize = HxButtonSize.Default,
    icon: String? = null,
    enabled: Boolean = true,
    loading: Boolean = false,
) {
    val c = Aioa.colors
    val dark = Aioa.tokens.dark
    val look = when (variant) {
        HxButtonVariant.Default -> if (dark) ButtonLook(c.text, c.background, null) else ButtonLook(c.accent, c.onAccent, null)
        HxButtonVariant.Destructive -> ButtonLook(c.danger.copy(alpha = SOFT_ALPHA), c.danger, null)
        HxButtonVariant.Outline -> ButtonLook(Color.Transparent, c.text, c.border)
        HxButtonVariant.Secondary -> ButtonLook(c.surfaceAlt, c.text, null)
        HxButtonVariant.Ghost -> ButtonLook(Color.Transparent, c.text, null)
        HxButtonVariant.Link -> ButtonLook(Color.Transparent, c.accent, null)
        // 网页上是品牌色加扫光; 手机端不做扫光, 只留实底
        HxButtonVariant.Shimmer -> ButtonLook(c.accent, c.onAccent, null)
    }
    val box = when (size) {
        HxButtonSize.Default -> ButtonBox(40.dp, 16.dp, 15, 16.dp, false)
        HxButtonSize.Xs -> ButtonBox(28.dp, 10.dp, 12, 14.dp, false)
        HxButtonSize.Sm -> ButtonBox(32.dp, 12.dp, 13, 16.dp, false)
        HxButtonSize.Lg -> ButtonBox(48.dp, 20.dp, 15, 18.dp, false)
        HxButtonSize.Icon -> ButtonBox(40.dp, 0.dp, 15, 18.dp, true)
        HxButtonSize.IconXs -> ButtonBox(28.dp, 0.dp, 12, 14.dp, true)
        HxButtonSize.IconSm -> ButtonBox(32.dp, 0.dp, 13, 16.dp, true)
        HxButtonSize.IconLg -> ButtonBox(48.dp, 0.dp, 15, 20.dp, true)
    }
    val liuli = LocalLiuli.current
    val shape = if (liuli) RoundedCornerShape(Liuli.radiusSm) else RoundedCornerShape(percent = 50)
    val live = enabled && !loading
    if (liuli) {
        LiuliButtonBox(text, onClick, modifier, variant, box, shape, icon, enabled, loading)
        return
    }
    val backdrop = LocalBackdrop.current
    val raised = dark && (variant == HxButtonVariant.Secondary || variant == HxButtonVariant.Outline)
    var m = modifier.alpha(if (enabled) 1f else DISABLED_ALPHA).pressable(if (live) onClick else null)
    m = when {
        raised && backdrop != null -> m.glass(backdrop, CAPSULE, GlassWeight.Clear)
        raised -> m.aioaSurface(if (variant == HxButtonVariant.Outline) AioaSurface.ghostRim else AioaSurface.raised, shape).clip(shape)
        else -> m.clip(shape).background(look.bg).let { b -> look.border?.let { b.border(1.dp, it, shape) } ?: b }
    }
    // 链接同 Web link: 主色字, 不留左右内边距, 常规字重
    m = if (box.square) m.size(box.height) else m.heightIn(min = box.height).padding(horizontal = if (variant == HxButtonVariant.Link) 0.dp else box.padH)
    Box(m, contentAlignment = Alignment.Center) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (loading) Spinner(box.icon - 2.dp, look.fg) else icon?.let { Icon(it, look.fg, box.icon) }
            if (text.isNotEmpty() && !box.square) Text(text, look.fg, box.text, weight = if (variant == HxButtonVariant.Link) FontWeight.Normal else FontWeight.SemiBold)
        }
    }
}

// dsh style-guide 6.1: 主按钮品牌底 + onBrand + 品牌微光 (6.1.5), 危险红 16% 底红字 (6.1.6), 工具 / 描边按钮 acrylic 45% + 1px 玻璃边 + 次要字 (6.1.3), 图标 / 幽灵按钮透明 + 次要字 (6.1.1); 圆角 10, 按压 0.9 (motion.css §3)
private const val LIULI_DANGER_ALPHA = 0.16f

@Composable
private fun LiuliButtonBox(
    text: String, onClick: () -> Unit, modifier: Modifier, variant: HxButtonVariant, box: ButtonBox,
    shape: androidx.compose.ui.graphics.Shape, icon: String?, enabled: Boolean, loading: Boolean,
) {
    val c = Aioa.colors
    val live = enabled && !loading
    val look = when (variant) {
        HxButtonVariant.Default, HxButtonVariant.Shimmer -> ButtonLook(c.accent, c.onAccent, null)
        HxButtonVariant.Destructive -> ButtonLook(c.danger.copy(alpha = LIULI_DANGER_ALPHA), c.danger, null)
        HxButtonVariant.Secondary, HxButtonVariant.Outline -> ButtonLook(c.acrylic.copy(alpha = Liuli.TOOL_WASH), c.textSecondary, Liuli.edge)
        HxButtonVariant.Ghost -> ButtonLook(Color.Transparent, c.textSecondary, null)
        HxButtonVariant.Link -> ButtonLook(Color.Transparent, c.accent, null)
    }
    var m = modifier.alpha(if (enabled) 1f else DISABLED_ALPHA)
    if (live) m = m.liuliPress(onClick)
    if ((variant == HxButtonVariant.Default || variant == HxButtonVariant.Shimmer) && c.glow > 0f) {
        m = m.dropShadow(shape, androidx.compose.ui.graphics.shadow.Shadow(Liuli.GLOW_RADIUS, c.accent.copy(alpha = c.glow)))
    }
    m = m.clip(shape).background(look.bg).let { b -> look.border?.let { b.border(1.dp, it, shape) } ?: b }
    // 链接同 Web link: 主色字, 不留左右内边距, 常规字重
    m = if (box.square) m.size(box.height) else m.heightIn(min = box.height).padding(horizontal = if (variant == HxButtonVariant.Link) 0.dp else box.padH)
    Box(m, contentAlignment = Alignment.Center) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (loading) Spinner(box.icon - 2.dp, look.fg) else icon?.let { Icon(it, look.fg, box.icon) }
            if (text.isNotEmpty() && !box.square) Text(text, look.fg, box.text, weight = if (variant == HxButtonVariant.Link) FontWeight.Normal else FontWeight.SemiBold)
        }
    }
}
