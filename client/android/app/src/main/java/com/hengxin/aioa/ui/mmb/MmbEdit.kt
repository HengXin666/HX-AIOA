package com.hengxin.aioa.ui.mmb

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.settings.InputRow
import com.hengxin.aioa.ui.settings.PrimaryAction
import androidx.compose.material3.Text as M3Text

/** 表单里的原始输入, 保存时才解析成 [MmbWatch]; 数字与词都按字符串存, 好让 rememberSaveable 存得下。 */
private data class Form(
    val title: String = "",
    val kw: String = "",
    val cat: String = "",
    val min: String = "",
    val max: String = "",
    val target: String = "",
    val must: String = "",
    val not: String = "",
)

private fun formOf(w: MmbWatch?): Form = if (w == null) Form() else Form(
    w.title, w.kw, w.cat.orEmpty(), Mmb.plain(w.min), Mmb.plain(w.max), Mmb.plain(w.target), w.must.joinToString(" "), w.not.joinToString(" "),
)

private fun Form.toWatch(base: MmbWatch?): MmbWatch = (base ?: MmbWatch(id = "", title = "", kw = "")).copy(
    title = title.trim(),
    kw = kw.trim(),
    cat = cat.ifEmpty { null },
    min = Mmb.price(min),
    max = Mmb.price(max),
    target = Mmb.price(target),
    must = Mmb.words(must),
    not = Mmb.words(not),
)

/**
 * 新建 / 编辑监控项 (底部抽屉): 名称, 搜索词, 分类, 价格区间, 目标价, 必含与排除词; 与协议同一套校验, 不过不让存。
 * 改过没保存就关, 先问 "放弃修改?"。
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun MmbEdit(start: MmbWatch?, close: () -> Unit, save: (MmbWatch) -> Unit) {
    val c = Aioa.colors
    val first = remember(start?.id) { formOf(start) }
    var f by rememberSaveable(start?.id) { mutableStateOf(first.toList()) }
    var asking by remember { mutableStateOf(false) }
    val form = formFrom(f)
    val dirty = form != first
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { v ->
        if (v == SheetValue.Hidden && formFrom(f) != first) { asking = true; false } else true
    })
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { M3Text("放弃修改?") },
            text = { M3Text("改的内容还没保存。") },
            confirmButton = { TextButton({ asking = false; close() }) { M3Text("放弃", color = c.danger) } },
            dismissButton = { TextButton({ asking = false }) { M3Text("继续编辑") } },
        )
    }
    ModalBottomSheet({ if (dirty) asking = true else close() }, sheetState = sheet, containerColor = c.surface) {
        val watch = form.toWatch(start)
        val problem = Mmb.check(watch)
        val set = { g: Form -> f = g.toList() }
        Column(Modifier.navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(if (start == null) "添加监控项" else "编辑监控项", c.text, 17, Modifier.padding(horizontal = 16.dp), FontWeight.SemiBold)
            InputRow("名称 (列表里显示)", form.title, "如 小米 18 Pro 16+512") { set(form.copy(title = it.take(Mmb.MAX_TEXT))) }
            InputRow("搜索词 (慢慢买里搜什么)", form.kw, "如 小米18Pro 16GB 512GB") { set(form.copy(kw = it.take(Mmb.MAX_TEXT))) }
            Text("分类", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Mmb.CATS.forEach { (k, label) -> Chip(label, form.cat == k) { set(form.copy(cat = if (form.cat == k) "" else k)) } }
            }
            Row {
                Column(Modifier.weight(1f)) { InputRow("最低价 (可选)", form.min, "不限") { set(form.copy(min = it)) } }
                Column(Modifier.weight(1f)) { InputRow("最高价 (可选)", form.max, "不限") { set(form.copy(max = it)) } }
            }
            InputRow("目标价 (到这个价提醒, 可选)", form.target, "如 4999") { set(form.copy(target = it)) }
            InputRow("标题必须包含 (空格分隔, 可选)", form.must, "如 512G 国行") { set(form.copy(must = it)) }
            InputRow("标题不能包含 (空格分隔, 可选)", form.not, "如 二手 拆封 定金") { set(form.copy(not = it)) }
            if (problem != null && form != Form()) Text(problem, c.danger, 12, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), maxLines = 2)
            Spacer(Modifier.height(8.dp))
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                PrimaryAction(if (start == null) "添加" else "保存", enabled = problem == null && (start == null || dirty)) {
                    save(watch)
                    close()
                }
            }
        }
    }
}

private fun Form.toList(): List<String> = listOf(title, kw, cat, min, max, target, must, not)

private fun formFrom(l: List<String>): Form = Form(l[0], l[1], l[2], l[3], l[4], l[5], l[6], l[7])

/** 删除确认: 监控项和它的价格记录一起删。 */
@Composable
internal fun MmbDelete(w: MmbWatch, close: () -> Unit, confirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = close,
        title = { M3Text("删除 ${w.title}?") },
        text = { M3Text("它的价格记录与走势也会一起删掉, 删了不能恢复。") },
        confirmButton = { TextButton({ close(); confirm() }) { M3Text("删除", color = Aioa.colors.danger) } },
        dismissButton = { TextButton(close) { M3Text("取消") } },
    )
}
