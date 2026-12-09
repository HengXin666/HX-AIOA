package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.CheckBox
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.DropMenu
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.MenuEntry
import com.hengxin.aioa.kit.Meter
import com.hengxin.aioa.kit.PillButton
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.ProgressBar
import com.hengxin.aioa.kit.ProgressLine
import com.hengxin.aioa.kit.SettingRow
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text

// 次数是 app/src/main 里的调用处数 (2026-12 盘点), 只用来看哪些该收敛
private const val CAPTION_SP = 11
private const val TITLE_SP = 15
private const val NOTE_SP = 12
const val OPEN_LABEL = "打开"

/** 一类组件: 标题, 说明, 下面横排各个现用写法。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Shelf(title: String, note: String, content: @Composable () -> Unit) {
    val c = Aioa.colors
    Spacer(Modifier.height(12.dp))
    Text(title, c.text, TITLE_SP)
    Paragraph(note, c.textSecondary, NOTE_SP)
    Spacer(Modifier.height(8.dp))
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) { content() }
}

/** 一个现用写法: 组件本身, 下面一行 "名字 · 次数", 来自 Material 的标 M3。 */
@Composable
fun Sample(name: String, uses: Int?, m3: Boolean = false, content: @Composable () -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        content()
        val label = if (uses == null) name else "$name · $uses"
        Text(if (m3) "M3 $label" else label, if (m3) c.warning else c.textSecondary, CAPTION_SP)
    }
}

/** 画廊 "现用组件": App 里实际用到的每种基础件, 组件库的与 Material3 的并排, 不拼页面。 */
@Composable
fun InventoryDemo() {
    val c = Aioa.colors
    Text("现用组件盘点", c.text, 20)
    Paragraph("黄字 M3 = 直接用 Material3, 只换了颜色, 圆角与字体是 Material 默认。数字 = App 里的调用处数。", c.textSecondary, NOTE_SP)
    Buttons()
    Tags()
    Toggles()
    M3Inputs()
    Overlays()
    Progress()
    Rows()
    Radii()
    Icons()
}

@Composable
private fun Buttons() = Shelf("按钮", "现用 5 种写法: M3 TextButton 120 处, HxButton 42 处 (各变体合计), PillButton 3 处, M3 Button 5 处, OutlinedButton 1 处") {
    M3Buttons()
    Sample("HxButton Default", null) { HxButton("保存", {}) }
    Sample("HxButton Secondary", null) { HxButton("取消", {}, variant = HxButtonVariant.Secondary) }
    Sample("HxButton Outline", null) { HxButton("编辑", {}, variant = HxButtonVariant.Outline) }
    Sample("HxButton Ghost", null) { HxButton("更多", {}, variant = HxButtonVariant.Ghost) }
    Sample("HxButton Destructive", null) { HxButton("删除", {}, variant = HxButtonVariant.Destructive) }
    Sample("HxButton Sm", null) { HxButton("刷新", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) }
    Sample("PillButton Primary", null) { PillButton("同意", ButtonStyle.Primary) {} }
    Sample("PillButton Danger", null) { PillButton("拒绝", ButtonStyle.Danger) {} }
    Sample("PillButton Plain", null) { PillButton("稍后", ButtonStyle.Plain) {} }
}

@Composable
private fun Tags() = Shelf("选择片与标签", "Chip 当筛选和分段用, SoftTag 当状态标签用, 另有 M3 FilterChip") {
    var on by remember { mutableStateOf(true) }
    Sample("Chip 选中", 82) { Chip("全部", on) { on = !on } }
    Sample("Chip 未选", null) { Chip("降价", !on) { on = !on } }
    M3Chip()
    Sample("SoftTag success", 62) { SoftTag("到价", c().success) }
    Sample("SoftTag warning", null) { SoftTag("限流", c().warning) }
    Sample("SoftTag danger", null) { SoftTag("失败", c().danger) }
    Sample("SoftTag 次要", null) { SoftTag("已停用", c().textSecondary) }
}

@Composable
private fun Toggles() = Shelf("开关与勾选", "两套: 组件库 FlatSwitch / CheckBox, App 里又直接用 M3 Switch / Checkbox") {
    var a by remember { mutableStateOf(true) }
    var b by remember { mutableStateOf(false) }
    Sample("FlatSwitch", 5) { FlatSwitch(a) { a = it } }
    Sample("CheckBox", 1) { Box(Modifier.clickable { b = !b }) { CheckBox(b) } }
    M3Toggles()
}

@Composable
private fun Overlays() = Shelf("弹层", "点按钮打开。material3 弹层 (AlertDialog, ModalBottomSheet, DropdownMenu, DatePickerDialog) 按 #281 换成 KitConfirm / Sheet / DropMenu") {
    var confirm by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var sheet by remember { mutableStateOf(false) }
    Sample("KitConfirm", 1) {
        HxButton(OPEN_LABEL, { confirm = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
        KitConfirm(confirm, "删除这条监控?", onConfirm = { confirm = false }, onDismiss = { confirm = false }, action = "删除", description = "删除后不能恢复", danger = true)
    }
    Sample("DropMenu", 2) {
        Box {
            HxButton(OPEN_LABEL, { menu = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            DropMenu(menu, listOf(MenuEntry("new", "新建群聊", "message-square-plus"), MenuEntry("del", "删除", "trash-2", danger = true, divider = true)), { menu = false }, { menu = false })
        }
    }
    Sample("Sheet", null) {
        HxButton(OPEN_LABEL, { sheet = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
        if (sheet) Sheet({ sheet = false }) {
            SheetHeader("群设置")
            QuickMenu(listOf(QuickAction("mute", "bell-off", "免打扰"), QuickAction("pin", "pin", "置顶")), { sheet = false })
        }
    }
}

@Composable
private fun Progress() = Shelf("进度与加载", "组件库 3 种条 + M3 线形 / 圆形转圈 + M3 下拉刷新 (5 处)") {
    Sample("ProgressBar", 4) { Box(Modifier.width(140.dp)) { ProgressBar(0.4f) } }
    Sample("ProgressLine", 7) { Box(Modifier.width(140.dp)) { ProgressLine(0.6f) } }
    Sample("Meter", 6) { Meter(0.7f, c().accent, Modifier.width(140.dp).height(18.dp)) }
    M3Progress()
}

@Composable
private fun Rows() = Shelf("列表行与分区", "HomeRow 50 处, OneRow 16 处 (App 内私有, 此处不能渲染), SettingRow 3 处, HomeSection 22 处") {
    Sample("HomeSection + HomeRow", 72) {
        Column(Modifier.width(340.dp)) {
            HomeSection("今日", count = 2, action = "全部") {
                HomeRow("研发群", "@DevBot hello", trail = "12:30")
                HomeRow("点子待办", "给待办加一个周期提醒", trail = "昨天", divider = true)
            }
        }
    }
    Sample("SettingRow", 3) { Column(Modifier.width(340.dp)) { SettingRow("bell", "通知", "已开启") {} } }
}

@Composable
private fun Radii() = Shelf("圆角盘点", "App 里写死的圆角 (个数)。令牌只有 sm 8 / md 10 / lg 12 / xl 16") {
    val list: List<Triple<String, Int, Shape>> = listOf(
        Triple("Circle", 87, CircleShape), Triple("10dp", 42, RoundedCornerShape(10.dp)), Triple("12dp", 29, RoundedCornerShape(12.dp)),
        Triple("8dp", 18, RoundedCornerShape(8.dp)), Triple("6dp", 16, RoundedCornerShape(6.dp)), Triple("14dp", 14, RoundedCornerShape(14.dp)),
        Triple("2dp", 10, RoundedCornerShape(2.dp)), Triple("16dp", 10, RoundedCornerShape(16.dp)), Triple("50%", 9, RoundedCornerShape(50)),
        Triple("3dp", 5, RoundedCornerShape(3.dp)), Triple("9dp", 3, RoundedCornerShape(9.dp)), Triple("5dp", 2, RoundedCornerShape(5.dp)),
        Triple("4dp", 1, RoundedCornerShape(4.dp)), Triple("11dp", 1, RoundedCornerShape(11.dp)),
    )
    list.forEach { (name, n, shape) ->
        Sample(name, n) { Box(Modifier.size(56.dp).background(c().surfaceAlt, shape).border(1.dp, c().border, shape)) }
    }
}

@Composable
private fun Icons() = Shelf("图标", "Icon 171 处, Glyph 13 处 (带底框)") {
    Sample("Icon", 171) { Icon("bell", c().text, 20.dp) }
    Sample("Glyph", 13) { Glyph("server") }
}

@Composable
private fun c() = Aioa.colors
