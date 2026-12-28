package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面的通用能力 (#2204, 协议 plugin-view-ext.ts), 与 Web pview/ctx.tsx ViewForm.tsx 同规则:
// 动作下拉 (menu), 确认框的确认键文字 (yes) 与第二选项 (alt), 星级字段 (stars), 插件主色 (accent)
private const val STARS_DEFAULT = 10
private const val STAR_SP = 22
private const val WORD_SP = 14
private const val ON_ACCENT = 0xFF121212
private const val HEX_LEN = 7
private const val RGB_RADIX = 16
private const val OPAQUE = 0xFF000000

/** #RRGGBB -> 颜色; 不合法给 null (照旧用全局强调色)。 */
internal fun accentOf(hex: String?): Color? {
    if (hex == null || hex.length != HEX_LEN || hex[0] != '#') return null
    return hex.substring(1).toLongOrNull(RGB_RADIX)?.let { Color(OPAQUE or it) }
}

/** 插件主色: 只在这棵界面里换掉强调色 (状态标签, 进度条, 星级, 格子)。 */
@Composable
internal fun PvAccent(hex: String?, content: @Composable () -> Unit) {
    val color = accentOf(hex) ?: return content()
    val t = LocalTokens.current
    CompositionLocalProvider(LocalTokens provides t.copy(colors = t.colors.copy(accent = color, onAccent = Color(ON_ACCENT))), content = content)
}

/** 一排动作: 有 menu 的画成下拉按钮, 别的照旧 KitButton。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PvActions(items: List<PvAction>, host: PvHost) {
    if (items.none { it.menu.isNotEmpty() || it.alt != null || it.yes != null }) return KitActions(items.map { pvButton(it, host) })
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { a -> if (a.menu.isNotEmpty() || a.alt != null || a.yes != null) PvMenuButton(a, host) else KitButtonView(pvButton(a, host)) }
    }
}

/** 下拉按钮 (如 "● 在看 ▾"): 点开列 menu, 选一项执行那一项, 写了 confirm 先问 (PvAsk)。 */
@Composable
internal fun PvMenuButton(a: PvAction, host: PvHost) {
    var ask by remember { mutableStateOf<PvAction?>(null) }
    val run = { x: PvAction -> if (x.confirm != null) ask = x else host.act(x, null) {} }
    val variant = if (a.tone == "primary") HxButtonVariant.Default else HxButtonVariant.Secondary
    if (a.menu.isEmpty()) HxButton(a.label, { run(a) }, variant = variant, icon = a.icon)
    else KitMenuBox({ a.menu.map { m -> KitMenuItem(m.label, danger = m.tone == "danger", onClick = { run(m) }) } }) { open ->
        HxButton(a.label, open, Modifier.semantics { contentDescription = a.label }, variant = variant, icon = a.icon)
    }
    ask?.let { PvAsk(it, host) { ask = null } }
}

/** 确认: 问句是标题, 其余是后果; 有 alt 时弹窗多一个选项 (如 "只改状态"), 确认键写 yes (不给是 label)。 */
@Composable
internal fun PvAsk(a: PvAction, host: PvHost, close: () -> Unit) {
    val (title, desc) = PvFmt.confirmParts(a.confirm ?: return close(), a.label)
    val alt = a.alt
    if (alt == null) {
        KitConfirm(true, title, onConfirm = { host.act(a, null) {} }, onDismiss = close, action = a.yes ?: a.label, description = desc, danger = a.tone == "danger")
        return
    }
    KitOverlay(close) {
        Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title, Aioa.colors.text, 17, weight = FontWeight.SemiBold, maxLines = 2)
            if (desc.isNotEmpty()) Text(desc, Aioa.colors.textSecondary, 14, maxLines = 4)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                HxButton("取消", close, variant = HxButtonVariant.Ghost)
                HxButton(alt.label, { close(); host.act(alt, null) {} }, variant = HxButtonVariant.Secondary)
                HxButton(a.yes ?: a.label, { close(); host.act(a, null) {} })
            }
        }
    }
}

/** 星级: 一排星, 点第 n 颗打 n 分, 再点当前那颗清回 0; 旁边写这一分的说法 (如 "8 力荐"), 0 写 "未评分"。 */
@Composable
internal fun PvStars(f: PvField, v: Any?, set: (Int) -> Unit) {
    val c = Aioa.colors
    val max = f.max ?: STARS_DEFAULT
    val cur = (v as? Number)?.toInt() ?: v?.toString()?.toIntOrNull() ?: 0
    val word = f.options.firstOrNull { it.value == cur.toString() }?.label
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(f.label, c.textSecondary, 13)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row {
                for (n in 1..max) {
                    Box(Modifier.pressable({ set(if (n == cur) 0 else n) }).padding(horizontal = 1.dp).semantics { contentDescription = "$n 分" }) {
                        Text(if (n <= cur) "★" else "☆", if (n <= cur) c.accent else c.textSecondary, STAR_SP)
                    }
                }
            }
            Text(if (cur > 0) listOfNotNull("$cur", word).joinToString(" ") else "未评分", c.textSecondary, WORD_SP)
        }
    }
}
