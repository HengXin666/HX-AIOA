package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// AIOA Kit 第二批件 (#214): 按钮排, 表单, 文字, 表格, 图片, 链接; 名字与 protocol/src/v1/ui-kit.ts 一致
private val FIELD_SHAPE = RoundedCornerShape(HxUi.Radius.sm)
private val FIELD_MAX = 260.dp
private val AREA_MAX = 520.dp
private val LINK_MAX = 520.dp
private val TABLE_CELL = 96.dp
private val TABLE_KEY_W = 76.dp
private val TABLE_ROW_GAP = 12.dp
private const val AREA_LINES = 5
private const val INPUT_SP = 14
private const val SMALL_SP = 12
private val NUMERIC = setOf(KitFieldType.Number, KitFieldType.Phone, KitFieldType.Code)

/** 一个按钮 (HxButton): danger -> Destructive, primary -> Default, 其余 Secondary; confirm 先原地确认, 执行中禁用。 */
@Composable
internal fun KitButtonView(b: KitButton, small: Boolean = false) {
    var busy by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    val variant = when (b.tone) {
        KitTone.Danger -> HxButtonVariant.Destructive
        KitTone.Primary -> HxButtonVariant.Default
        else -> HxButtonVariant.Secondary
    }
    val size = if (small) HxButtonSize.Sm else HxButtonSize.Default
    val run = {
        busy = true
        asking = false
        b.run { busy = false }
    }
    if (asking && b.confirm != null) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(b.confirm, Aioa.colors.text, 13, maxLines = 3)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("取消", { asking = false }, variant = HxButtonVariant.Secondary, size = size)
                HxButton(b.label, { run() }, variant = variant, size = size, enabled = !busy)
            }
        }
    } else HxButton(b.label, { if (b.confirm != null) asking = true else run() }, variant = variant, size = size, icon = b.icon, enabled = !busy)
}

/** 一排按钮, 换行排开; small 给行内用。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitActions(items: List<KitButton>, modifier: Modifier = Modifier, small: Boolean = false) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { KitButtonView(it, small) }
    }
}

@Composable
private fun KitInput(f: KitField, v: Any, set: (Any) -> Unit) {
    val c = Aioa.colors
    val area = f.type == KitFieldType.TextArea
    when (f.type) {
        KitFieldType.Switch -> FlatSwitch(v == true) { set(it) }
        KitFieldType.Select -> Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            f.options.forEach { (value, label) -> Chip(label, v.toString() == value) { set(value) } }
        }
        else -> BasicTextField(
            v.toString(),
            { set(it) },
            (if (area) Modifier.fillMaxWidth() else Modifier).widthIn(min = 120.dp, max = if (area) AREA_MAX else FIELD_MAX).liuli(FIELD_SHAPE, OverlayTier.input).padding(horizontal = 12.dp, vertical = 8.dp),
            textStyle = TextStyle(color = c.text, fontSize = INPUT_SP.sp),
            cursorBrush = SolidColor(c.accent),
            singleLine = !area,
            minLines = if (area) AREA_LINES else 1,
            maxLines = if (area) AREA_LINES * 2 else 1,
            keyboardOptions = KeyboardOptions(keyboardType = if (f.type in NUMERIC) KeyboardType.Number else KeyboardType.Text),
            decorationBox = { inner -> if (v.toString().isEmpty()) Text(f.placeholder ?: f.label, c.textSecondary, INPUT_SP) else Unit; inner() },
        )
    }
}

/** 表单: 每个字段一格 (标签, 控件, 提示), 换行排开, actions 接在最后。值由调用方持有。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitForm(fields: List<KitField>, values: Map<String, Any>, onChange: (String, Any) -> Unit, modifier: Modifier = Modifier, actions: @Composable () -> Unit = {}) {
    val c = Aioa.colors
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        fields.forEach { f ->
            // 多行框占满一行, 按钮换到下面 (#1069 令牌粘贴框要大而显眼), 同 Web
            Column(if (f.type == KitFieldType.TextArea) Modifier.fillMaxWidth() else Modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(f.label, c.textSecondary, SMALL_SP)
                KitInput(f, values[f.name] ?: "") { onChange(f.name, it) }
                f.hint?.let { Text(it, c.textSecondary, 11, maxLines = 2) }
            }
        }
        actions()
    }
}

/** 一段说明文字, 三档字号。 */
@Composable
fun KitText(text: String, modifier: Modifier = Modifier, size: KitTextSize = KitTextSize.M, color: Color = Aioa.colors.text) =
    Paragraph(text, color, size.sp, modifier = modifier)

/**
 * 二维表格: 放得下时表头次要色一行一行排; 手机宽度放不下 (列数 x 格宽超过可用宽度) 时每行改成一块:
 * 首列作标题, 其余 "列名 值" 逐行写全不截断 (同飞书 / Telegram 窄屏表格的 "一行一卡"), 不用横滑。
 */
@Composable
fun KitTable(cols: List<String>, rows: List<List<String>>, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    BoxWithConstraints(modifier.fillMaxWidth()) {
        if (cols.size * TABLE_CELL.value <= maxWidth.value) {
            Column {
                Row { cols.forEach { Text(it, c.textSecondary, SMALL_SP, Modifier.width(TABLE_CELL), FontWeight.Medium) } }
                rows.forEach { r -> Row(Modifier.padding(top = 4.dp)) { r.forEach { Text(it, c.text, 13, Modifier.width(TABLE_CELL)) } } }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(TABLE_ROW_GAP)) {
                rows.forEach { r ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(r.firstOrNull().orEmpty(), c.text, 14, weight = FontWeight.SemiBold)
                        cols.drop(1).forEachIndexed { j, col ->
                            Row {
                                Text(col, c.textSecondary, SMALL_SP, Modifier.width(TABLE_KEY_W))
                                Paragraph(r.getOrNull(j + 1).orEmpty(), c.text, 13, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 外部链接: 强调色文字 + 外链图标。 */
@Composable
fun KitLink(label: String, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier.widthIn(max = LINK_MAX).pressable(onOpen).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, c.accent, 13, Modifier.weight(1f, fill = false))
        Spacer(Modifier.width(4.dp))
        Icon("external-link", c.textSecondary, 13.dp)
    }
}

/** Git 仓库胶囊 (#845, 对齐 HX-UI Badge outline, 同 Web RepoChip): 中性描边胶囊, 仓库图标 + owner/name; 点了打开仓库。会话头副行, 群资料头, 项目页用。 */
@Composable
fun KitRepoChip(label: String, onOpen: (() -> Unit)?, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(
        modifier.widthIn(max = REPO_CHIP_MAX).clip(androidx.compose.foundation.shape.CircleShape)
            .border(1.dp, c.border, androidx.compose.foundation.shape.CircleShape)
            .then(if (onOpen != null) Modifier.pressable(onOpen) else Modifier)
            .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Icon(REPO_ICON, c.textSecondary, 11.dp)
        Text(label, c.textSecondary, 11, Modifier.weight(1f, fill = false))
    }
}

/** 仓库图标 (#846 功能图标表 FN_ICON.repo): book-marked; github 标志留给 GitHub 功能。 */
const val REPO_ICON = "book-marked"
private val REPO_CHIP_MAX = 180.dp
