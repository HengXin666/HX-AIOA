package com.hengxin.aioa.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.lerp
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** 可选强调色 (#780, 色表由 design/theme.json 生成, 与 Web 外观同一组), null 表示用默认主题自己的。 */
val ACCENT_CHOICES: List<Color?> = listOf(null) + APPEARANCE_ACCENTS
val RADIUS_CHOICES = APPEARANCE_RADIUS

private val PILL = RoundedCornerShape(50)
private val CHIP_H = 32.dp

/** 一组带小标题的横排控件, 放不下时换行。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Group(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, Aioa.colors.textSecondary, 12)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
    }
}

@Composable
fun Chip(label: String, selected: Boolean, onClick: () -> Unit) = Chip(label, selected, null, onClick = onClick)

/** 带图标的筛选 / 选择 (图标在字前, 与字同色); icon 为 null 时同上; lead 是字前自带颜色的小件 (如品牌头像), 给了就不画 icon。 */
@Composable
fun Chip(label: String, selected: Boolean, icon: String?, modifier: Modifier = Modifier, lead: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val c = Aioa.colors
    // 选中 (motion.md 2 芯片): 底色与字色走 color 补间; 停稳时与静态画法一致
    val k by animateFloatAsState(if (selected) 1f else 0f, hxSpec(HxMotion.color()), label = "chip")
    // 选中是文字色实心 (深色白底黑字, 浅色黑底白字), 强调色留给主动作与数据
    val skin = when {
        k >= 1f -> Modifier.clip(PILL).background(c.text)
        Aioa.tokens.dark -> Modifier.aioaSurface(AioaSurface.glass, PILL).clip(PILL).background(c.text.copy(alpha = k))
        else -> Modifier.clip(PILL).background(hxMix(c.surfaceAlt, c.text, k))
    }
    val fg = hxMix(c.text, c.background, k)
    Row(
        modifier.pressable(onClick).height(CHIP_H).then(skin).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (lead != null) lead() else icon?.let { Icon(it, fg, 14.dp) }
        Text(label, fg, 13, weight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
    }
}

/** 两色之间按 k 取色; 两端原样返回 (停稳时与静态画法逐像素一致)。 */
internal fun hxMix(a: Color, b: Color, k: Float): Color = when {
    k <= 0f -> a
    k >= 1f -> b
    else -> lerp(a, b, k)
}

/** 设置页里的一行: 图标, 标题, 右侧说明, 可点。 */
@Composable
fun SettingRow(icon: String, title: String, hint: String = "", onClick: (() -> Unit)? = null) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().pressable(onClick).padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, c.textSecondary)
        Box(Modifier.weight(1f)) { Text(title, c.text, 15) }
        if (hint.isNotEmpty()) Text(hint, c.textSecondary, 13)
    }
}

/** 聊天样式, 强调色, 圆角, 密度的编辑器; 明暗由调用方决定 (应用里还有 "跟随系统")。 */
@Composable
fun AppearanceEditor(a: Appearance, set: (Appearance) -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        // 消息行排法 (#797, 同 Web 外观 → 聊天样式): QQ 琉璃气泡是默认 (#803), Multica 时间线可选
        Group("聊天样式") { KitSegment(ChatLook.entries, a.chat, { it.label }, { set(a.copy(chat = it)) }) }
        Group("强调色") {
            ACCENT_CHOICES.forEach { color ->
                Box(
                    Modifier.size(28.dp).clip(CircleShape).background(color ?: c.text)
                        .border(if (a.accent == color) 3.dp else 0.dp, c.textSecondary, CircleShape)
                        .pressable { set(a.copy(accent = color)) },
                )
            }
        }
        Group("圆角") { RADIUS_CHOICES.forEach { r -> Chip("$r", a.radius == r.dp) { set(a.copy(radius = r.dp)) } } }
        Group("密度") {
            Chip("标准", !a.compact) { set(a.copy(compact = false)) }
            Chip("紧凑", a.compact) { set(a.copy(compact = true)) }
        }
        Chip("恢复默认", false) { set(Appearance(dark = a.dark)) }
    }
}
