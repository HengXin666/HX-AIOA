package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ShellLookPick
import com.hengxin.aioa.proto.ThemeColor
import com.hengxin.aioa.proto.ThemeColors3
import com.hengxin.aioa.proto.ThemeLook
import com.hengxin.aioa.proto.ThemePreset
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.Card
import com.hengxin.hxui.Field
import com.hengxin.hxui.HxSeed
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.SoftTag
import com.hengxin.hxui.Text

/** 外观页主题这几块要画的东西 (由 App 用 ThemeInput 与 ThemeLook 算好)。 */
data class LookThemeState(
    val presets: List<ThemePreset>,
    val picked: String,
    val colors: ThemeColors3,
    val customized: Boolean,
    val contrast: Int,
    val look: ShellLookPick,
    val size: Int,
    val contrastFails: Int,
    val ignored: List<String> = emptyList(),
)

/** 外观页主题这几块的动作, 都落到外观的 theme / tweak (Web 同名), 经切点 ui.theme.resolve 生效。 */
class LookThemeHandler(
    val pick: (String) -> Unit = {},
    val colors: (ThemeColors3?) -> Unit = {},
    val contrast: (Int) -> Unit = {},
    val look: (ShellLookPick) -> Unit = {},
    val size: (Int) -> Unit = {},
)

private val MINI_RADIUS = 6.dp
private val SWATCH = 18.dp
private const val CARD_RATIO = 1.6f
private const val COLS = 2
private const val SIDEBAR_W = 0.28f
private const val FIELDS_HINT = "#RRGGBB, 三个都合法且对比度不比主题差时生效"

/** 外观 → 主题, 自定义, 材质, 字号 (同 Web ui/me/look 的 Themes / Custom / Material / Type), 整块是切点 ui.settings.appearance。 */
@Composable
fun LookThemeView(s: LookThemeState, on: LookThemeHandler) = Point(ThemeLook.UI_SETTINGS_APPEARANCE) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ThemesBlock(s, on)
        CustomBlock(s, on)
        MaterialBlock(s, on)
        SizeBlock(s, on)
    }
}

@Composable
private fun ThemesBlock(s: LookThemeState, on: LookThemeHandler) {
    KitBlock("主题", icon = "palette", count = s.presets.size) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            s.presets.chunked(COLS).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { p -> PresetCard(p, p.id == s.picked, Modifier.weight(1f)) { on.pick(p.id) } }
                    repeat(COLS - row.size) { Box(Modifier.weight(1f)) }
                }
            }
            Text("内置主题与已启用的主题插件, 改的是当前明暗那一套; 去插件市场启用更多主题。", Aioa.colors.textSecondary, 12, maxLines = 3)
        }
    }
}

@Composable
private fun PresetCard(p: ThemePreset, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    val edge = if (selected) c.accent else c.border
    Card(modifier.border(if (selected) 2.dp else 1.dp, edge, RoundedCornerShape(AioaShape.container)), onClick = onClick) {
        MiniWindow(p.seeds[ThemeColor.DARK] ?: p.seeds.values.first())
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(p.name, c.text, 13, Modifier.weight(1f), weight = FontWeight.SemiBold)
            if (p.darkOnly) SoftTag(ThemeLook.DARK_ONLY, c.textSecondary)
        }
        Text(p.author ?: ThemeLook.BUILTIN_NOTE, c.textSecondary, 11)
        if (p.fails > 0) Text("${p.fails} 处对比度不达标", c.warning, 11)
    }
}

/** 迷你窗口: 外壳底, 侧栏, 内容面上一张卡与一个强调色点, 颜色直接取这套主题的 seed。 */
@Composable
private fun MiniWindow(seeds: Map<String, String>) {
    fun col(k: String) = HxSeed.color(seeds.getValue(k))
    val shape = RoundedCornerShape(MINI_RADIUS)
    Row(Modifier.fillMaxWidth().aspectRatio(CARD_RATIO).clip(shape).background(col("canvas")).border(1.dp, col("border"), shape)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(SIDEBAR_W).background(col("sidebar")))
        Column(Modifier.weight(1f).fillMaxHeight().padding(4.dp).clip(shape).background(col("sheet")).padding(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.fillMaxWidth(0.7f).height(4.dp).clip(CircleShape).background(col("text")))
            Box(Modifier.fillMaxWidth(0.5f).height(4.dp).clip(CircleShape).background(col("textMuted")))
            Box(Modifier.fillMaxWidth().weight(1f).clip(shape).background(col("card")), contentAlignment = Alignment.BottomEnd) {
                Box(Modifier.padding(4.dp).size(10.dp).clip(CircleShape).background(col("accent")))
            }
        }
    }
}

@Composable
private fun CustomBlock(s: LookThemeState, on: LookThemeHandler) {
    var bg by remember(s.colors) { mutableStateOf(s.colors.bg) }
    var fg by remember(s.colors) { mutableStateOf(s.colors.fg) }
    var ac by remember(s.colors) { mutableStateOf(s.colors.accent) }
    fun push(next: ThemeColors3) { if (ThemeLook.colorsOk(next)) on.colors(next) }
    KitBlock("自定义", icon = "pipette", action = if (s.customized) "恢复主题颜色" else "", onAction = { on.colors(null) }) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ColorField("背景", bg) { bg = it; push(ThemeColors3(it, fg, ac)) }
            ColorField("前景", fg) { fg = it; push(ThemeColors3(bg, it, ac)) }
            ColorField("强调色", ac) { ac = it; push(ThemeColors3(bg, fg, it)) }
            Text("对比度", Aioa.colors.textSecondary, 12)
            KitSegment(ThemeLook.CONTRAST_CHOICES, ThemeLook.CONTRAST_CHOICES.minByOrNull { kotlin.math.abs(it - s.contrast) }, { "$it" }, on.contrast, fill = true)
            if (s.contrastFails > 0) KitNotice("当前配色有 ${s.contrastFails} 处文字对比度不达标, 读起来可能吃力。", KitTone.Warning)
            s.ignored.firstOrNull { it.startsWith("tweak.colors") }?.let { KitNotice("三色没采用: $it", KitTone.Muted) }
        }
    }
}

@Composable
private fun ColorField(label: String, value: String, onChange: (String) -> Unit) {
    val ok = ThemeColor.isHex6(value)
    Field(
        value, { onChange(it.trim()) }, Modifier.fillMaxWidth(), label = label, hint = if (ok) "" else FIELDS_HINT,
        lead = { Box(Modifier.size(SWATCH).clip(CircleShape).background(if (ok) HxSeed.color(value) else Aioa.colors.border)) },
    )
}

@Composable
private fun MaterialBlock(s: LookThemeState, on: LookThemeHandler) {
    KitBlock("材质", icon = "layers") {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KitSegment(ShellLookPick.entries, s.look, { it.label }, on.look, fill = true)
            Text(s.look.desc, Aioa.colors.textSecondary, 12)
        }
    }
}

@Composable
private fun SizeBlock(s: LookThemeState, on: LookThemeHandler) {
    KitBlock("字号", icon = "type") {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KitSegment(ThemeLook.SIZES, s.size.takeIf { it in ThemeLook.SIZES }, { "$it" }, on.size, fill = true)
            Text("界面基准字号, 默认 14。", Aioa.colors.textSecondary, 12)
        }
    }
}
