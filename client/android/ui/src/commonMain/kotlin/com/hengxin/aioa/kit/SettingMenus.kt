// 设置页的行内选择 (#310 返工): 菜单行, 打勾菜单项, 单字段对话框, 找人选择器; 只拼 KitRow / GlassMenu / GlassDialog / Field / SheetHeader
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private const val MENU_MARK = "chevrons-up-down"
private val MARK = 16.dp
private val PICK_LIST_MAX = 360.dp

/**
 * 菜单行: 设置行 (标题, 右侧当前值, ⇅ 标记), 点了在行下右对齐弹出 [GlassMenu]; menu 里调 close 收起。
 * enabled 为假时只读: 不画标记, 点了不弹。返回键先关菜单 (GlassMenu 自带)。
 */
@Composable
fun MenuRow(
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    meta: String = "",
    enabled: Boolean = true,
    lead: (@Composable () -> Unit)? = null,
    menu: @Composable ColumnScope.(close: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier.fillMaxWidth()) {
        KitRow(
            title, meta, status = value, lead = lead, subLines = 2,
            end = if (enabled) ({ Icon(MENU_MARK, Aioa.colors.textSecondary, MARK) }) else null,
            onClick = if (enabled) ({ open = true }) else null,
        )
        GlassMenu(open, { open = false }, alignEnd = true) { menu { open = false } }
    }
}

/** 找人选择器里的一个人: id, 显示名, 用户名 (搜索也匹配它, 次行显示)。 */
@Immutable
data class PickPerson(val id: String, val name: String, val handle: String = "")

/** 按名字或用户名过滤, 不分大小写; 空查询给全部; 保持原顺序。 */
fun filterPeople(people: List<PickPerson>, query: String): List<PickPerson> {
    val q = query.trim()
    if (q.isEmpty()) return people
    return people.filter { it.name.contains(q, ignoreCase = true) || it.handle.contains(q, ignoreCase = true) }
}

/**
 * 找人选择器 (弹层内容, 与 Web KitPeoplePicker 同名, #535): 标题 (选了几个写在右边), 搜索框边打边筛, 可多选的人行 (头像由调用方画, 右侧勾选, 整行可点, 行高 56),
 * 列表超高就在框内滚; footer 放身份与确认。只排版, 不取数。
 */
@Composable
fun KitPeoplePicker(
    title: String,
    people: List<PickPerson>,
    query: String,
    onQuery: (String) -> Unit,
    picked: Set<String>,
    onToggle: (String) -> Unit,
    face: @Composable (PickPerson) -> Unit,
    modifier: Modifier = Modifier,
    hint: String = "搜索名字或用户名",
    empty: String = "没有找到这个人",
    footer: @Composable ColumnScope.() -> Unit = {},
) {
    val c = Aioa.colors
    val shown = remember(people, query) { filterPeople(people, query) }
    Column(modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SheetHeader(title, action = if (picked.isEmpty()) null else ({ AnimatedContent(picked.size, transitionSpec = { kitSwap() }, label = "picked") { n -> Text("已选 $n", c.textSecondary, 13) } }))
        Field(query, onQuery, Modifier.padding(horizontal = SHEET_PAD), placeholder = hint, lead = { Icon("search", c.textSecondary, 18.dp) })
        Column(Modifier.fillMaxWidth().heightIn(max = PICK_LIST_MAX).verticalScroll(rememberScrollState())) {
            if (shown.isEmpty()) KitQuiet(empty, Modifier.padding(horizontal = SHEET_PAD), icon = "search")
            shown.forEach { p -> KitRow(p.name, p.handle, lead = { face(p) }, end = { CheckBox(p.id in picked) }, onClick = { onToggle(p.id) }) }
        }
        footer()
    }
}
