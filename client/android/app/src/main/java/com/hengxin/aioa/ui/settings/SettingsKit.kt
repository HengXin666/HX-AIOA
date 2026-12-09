package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.LiuliPage
import com.hengxin.aioa.kit.ListGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaSize
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text

private const val ROW_SP = 15
private const val VALUE_SP = 13
private const val HINT_SP = 12
private const val GROUP_SP = 13
// 行内边距, 同 kit KitRow
private val EDGE = 16.dp
private val GROUP_GAP = 24.dp
private const val HINT_LINES = 3

/** 子页骨架: 统一顶栏 (返回方块 + 左对齐标题, 同首页顶栏), 下面一列分组卡片 (组距 24), 内容限宽居中。 */
@Composable
fun SettingsPageFrame(title: String, onBack: (() -> Unit)?, action: PageAction? = null, content: @Composable ColumnScope.() -> Unit) {
    LiuliPage { PageFrame(title, onBack, Modifier.imePadding(), action = action, gap = GROUP_GAP, content = content) }
}

/** 一组设置: 可选小标题 (与行首图标块左缘对齐), 琉璃停靠卡里若干行, 卡片下方可选说明小字。 */
@Composable
fun SettingsGroup(title: String? = null, footer: String? = null, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(if (action != null) 0.dp else 8.dp)) {
        // 标题右边可放一个 48 触区的图标钮 (如成员的 +)
        title?.let { Row(Modifier.padding(start = EDGE), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.weight(1f)) { Text(it, c.textSecondary, GROUP_SP, weight = FontWeight.Medium) }; action?.invoke() } }
        ListGroup(content = content)
        footer?.let { Box(Modifier.padding(horizontal = EDGE)) { Paragraph(it, c.textSecondary, HINT_SP) } }
    }
}

/** 布局 v2 (S14): 行间不画线, 靠行高与留白分开; 保留这个调用点只为旧页面逐页迁走时不用一次改完。 */
@Composable
@Suppress("UNUSED_PARAMETER")
fun RowDivider(indent: Boolean = true) = Unit

/** 导航行: 40 玻璃图标块 + 标题 + 右侧当前值 (灰) + 箭头; 平板两栏时 selected 铺浅底。迁移中 #535: 设置页的便捷写法, 只转给 KitRow。 */
@Composable
fun NavRow(icon: String, title: String, value: String = "", selected: Boolean = false, onClick: () -> Unit) {
    KitRow(title, status = value, selected = selected, lead = { GlassGlyph(icon) }, end = { MetaChevron() }, onClick = onClick)
}

/** 动作行: 点一下执行; danger 时标题与图标红色; 可带右侧状态小字。迁移中 #535: 只转给 KitRow。 */
@Composable
fun ActionRow(title: String, icon: String? = null, value: String = "", danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val tint = if (danger) Aioa.colors.danger else Aioa.colors.text
    KitRow(title, status = value, titleColor = tint, dim = !enabled, lead = if (icon != null) ({ GlassGlyph(icon, tint) }) else null, onClick = if (enabled) onClick else null)
}

/** 开关行: 标题 + 可选说明 + 开关 (FlatSwitch), 整行可点。迁移中 #535: 只转给 KitRow。 */
@Composable
fun SwitchRow(title: String, checked: Boolean, hint: String? = null, onChange: (Boolean) -> Unit) {
    KitRow(title, hint.orEmpty(), subLines = HINT_LINES, end = { FlatSwitch(checked, onChange = onChange) }, onClick = { onChange(!checked) })
}

/** 信息行: 左标题右值, 不可点。迁移中 #535: 只转给 KitRow。 */
@Composable
fun InfoRow(title: String, value: String, valueColor: Color? = null) {
    KitRow(title, status = value, statusColor = valueColor)
}

/** 多行说明行: 放在卡片内部的状态文字, 例如代理摘要, 报错。 */
@Composable
fun NoteRow(text: String, color: Color? = null, mono: Boolean = false) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().padding(horizontal = EDGE, vertical = 10.dp)) {
        if (mono) {
            androidx.compose.foundation.text.BasicText(
                text,
                style = TextStyle(color = color ?: c.text, fontSize = HINT_SP.sp, fontFamily = FontFamily.Monospace, lineHeight = 17.sp),
            )
        } else Paragraph(text, color ?: c.text, VALUE_SP)
    }
}

/** 输入行: 上方小标签, 下方单行输入; secret 时默认遮住, 右侧可切换显示; lines > 1 为多行等宽输入 (如 JSON)。 */
@Composable
fun InputRow(label: String, value: String, placeholder: String = "", secret: Boolean = false, lines: Int = 1, onChange: (String) -> Unit) {
    val c = Aioa.colors
    var reveal by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(horizontal = EDGE, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Text(label, c.textSecondary, HINT_SP) }
            if (secret) {
                Box(Modifier.clip(CircleShape).clickable { reveal = !reveal }.padding(horizontal = 8.dp, vertical = 2.dp)) {
                    Text(if (reveal) TEXT_HIDE else TEXT_SHOW, c.textSecondary, HINT_SP)
                }
            }
        }
        val multi = lines > 1
        val box = if (multi) Modifier.fillMaxWidth().heightIn(min = 28.dp) else Modifier.fillMaxWidth().height(28.dp)
        Box(box, contentAlignment = if (multi) Alignment.TopStart else Alignment.CenterStart) {
            if (value.isEmpty()) Text(placeholder, c.textSecondary.copy(alpha = 0.6f), ROW_SP)
            BasicTextField(
                value = value,
                onValueChange = onChange,
                singleLine = !multi,
                minLines = lines,
                textStyle = if (multi) TextStyle(color = c.text, fontSize = HINT_SP.sp, fontFamily = FontFamily.Monospace, lineHeight = 17.sp) else TextStyle(color = c.text, fontSize = ROW_SP.sp),
                cursorBrush = SolidColor(c.text),
                visualTransformation = if (secret && !reveal) PasswordVisualTransformation() else VisualTransformation.None,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/** 主按钮: 卡片外的整宽胶囊 (HxButton Default, 每屏一个), 用于 "保存并连接" 之类。 */
@Composable
fun PrimaryAction(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    HxButton(label, onClick, Modifier.fillMaxWidth(), size = HxButtonSize.Lg, enabled = enabled)
}

/** 在线状态点。 */
@Composable
fun StatusDot(on: Boolean) {
    val c = Aioa.colors
    Box(Modifier.size(8.dp).clip(CircleShape).background(if (on) c.success else c.warning))
}
