package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.AnimatedItems
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import com.hengxin.aioa.kit.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody

private const val BODY_SP = 14
private const val HINT_SP = 12
private const val TITLE = "数据源"
// 分组卡片里的内边距与组距, 同设置页 (SettingsGroup)
private val GROUP_PAD = 16.dp
private val GROUP_GAP = 24.dp

/** 我的 → 数据源: 列表, 添加, 新建后的接入说明。返回键逐级回退, 列表页再交给上一层。 */
@Composable
fun SourcesPage(state: SourcesState, onBack: () -> Unit) {
    LaunchedEffect(Unit) { state.refresh() }
    // 添加 / 结果页退回列表; 列表页的返回交给 "我的" (手机回列表, 宽屏交给外层), 不在这里截
    BackHandler(enabled = state.screen != SourcesScreen.LIST) { state.back() }
    when (state.screen) {
        SourcesScreen.LIST -> SourceList(state, onBack)
        SourcesScreen.ADD -> SourceAdd(state)
        SourcesScreen.RESULT -> SourceResult(state)
    }
}

/**
 * 子页骨架: 统一顶栏 (返回方块, 左对齐标题, 右上动作) + 一列卡片。
 * 动作给了 icon 是右上圆钮, 否则是带字的胶囊 (如 "保存 (3)"); busy 时圆钮描边变实表示正在做。
 */
@Composable
fun SubPage(title: String, onBack: () -> Unit, action: Pair<String, () -> Unit>? = null, icon: String? = null, busy: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val act = action?.let { (label, run) -> PageAction(label, icon, active = busy, loading = busy && icon == null, onClick = run) }
    PageFrame(title, onBack, Modifier.imePadding(), action = act, content = content)
}

/** 组下方的说明小字, 与组内文字同一条竖线 (16)。 */
@Composable
private fun GroupNote(text: String) {
    Box(Modifier.padding(horizontal = GROUP_PAD)) { Paragraph(text, Aioa.colors.textSecondary, HINT_SP) }
}

@Composable
private fun SourceList(state: SourcesState, onBack: () -> Unit) {
    var showing by remember { mutableStateOf<SourceItem?>(null) }
    SubPage(TITLE, onBack, "添加" to { state.startAdd() }, icon = "plus") {
        state.error?.let { ErrorCard(it) }
        if (state.items.isEmpty()) {
            ListGroup(Modifier) { Box(Modifier.padding(GROUP_PAD)) { StateBody(if (state.loaded) CardState.Empty else CardState.Loading, "还没有数据源, 点右上 + 接入 GitHub 等") {} } }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                ListGroup {
                    AnimatedItems(state.items.toList(), { it.id }) { s ->
                        SourceRow(s, state.typeOf(s), s.id != state.items.firstOrNull()?.id) { showing = s }
                    }
                }
                GroupNote("点按或长按查看详情与删除")
            }
        }
    }
    showing?.let { s -> SourceDetail(s, state.typeOf(s), { showing = null }) { state.delete(s); showing = null } }
}

@Composable
private fun SourceRow(s: SourceItem, kind: SourceType?, divider: Boolean, open: () -> Unit) {
    // 一行一条: 图标块, 名字与 subject, 右边类型
    HomeRow(s.name, s.subject.orEmpty(), trail = kind?.name ?: s.type, divider = divider, lead = { Glyph(s.icon ?: kind?.icon ?: s.type) }, onClick = open)
}

@Composable
private fun SourceDetail(s: SourceItem, kind: SourceType?, close: () -> Unit, delete: () -> Unit) {
    var confirm by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = close,
        title = { DialogTitle(if (confirm) "删除 ${s.name}?" else s.name) },
        text = {
            val lines = listOfNotNull("类型: ${kind?.name ?: s.type}", s.subject?.let { "subject: $it" }, "id: ${s.id}")
            DialogBody(if (confirm) "删除后它的 key 立即失效, 外部系统再推送会被拒绝。" else lines.joinToString("\n"))
        },
        confirmButton = { DialogAction(if (confirm) "确定删除" else "删除", danger = true) { if (confirm) delete() else confirm = true } },
        dismissButton = { DialogAction("关闭", onClick = close) },
    )
}

@Composable
private fun SourceAdd(state: SourcesState) {
    var picked by remember { mutableStateOf<SourceType?>(null) }
    LaunchedEffect(state.addType, state.types) {
        val want = state.addType ?: return@LaunchedEffect
        state.types.firstOrNull { it.type == want }?.let { picked = it; state.addType = null }
    }
    PageFrame("添加数据源", { state.back() }, Modifier.imePadding(), gap = GROUP_GAP) {
        state.error?.let { ErrorCard(it) }
        val kind = picked
        if (kind == null) {
            if (state.types.isEmpty()) {
                ListGroup { Box(Modifier.padding(GROUP_PAD)) { StateBody(if (state.loaded) CardState.Error("拉取类型失败") else CardState.Loading, onRetry = state::refresh) {} } }
            } else {
                ListGroup {
                    state.types.forEachIndexed { i, t ->
                        HomeRow(t.name, t.type, divider = i > 0, lead = { Glyph(t.icon) }, end = { Icon("chevron-right", Aioa.colors.textSecondary, 16.dp) }, onClick = { picked = t })
                    }
                }
            }
        } else {
            AddForm(state, kind) { picked = null }
        }
    }
}

/** 添加表单 (#230): 类型一行 (可换), 说明小字, 再一组 kit Field, 主按钮占满一行。 */
@Composable
private fun AddForm(state: SourcesState, kind: SourceType, repick: () -> Unit) {
    val github = kind.type == Constants.SOURCE_GITHUB
    var name by remember(kind) { mutableStateOf(if (github) "GitHub" else kind.name) }
    var subject by remember(kind) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ListGroup { HomeRow(kind.name, kind.type, lead = { Glyph(kind.icon) }, end = { Chip("换类型", false, repick) }) }
        kind.setup?.let { GroupNote(it) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(name, { name = it }, Modifier.fillMaxWidth(), label = "名称")
        Field(
            subject,
            { subject = it },
            Modifier.fillMaxWidth(),
            label = if (github) "仓库 owner/repo (可选)" else "subject (可选)",
            placeholder = if (github) "例如 octocat/hello-world" else "主机名, 服务名等",
            hint = if (github) "填了 owner/repo, 下一步可以一键打开该仓库的 Webhook 设置页。" else "",
        )
        HxButton(if (state.busy) "创建中..." else "创建", { state.create(kind, name, subject) }, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && !state.busy, loading = state.busy)
    }
}

/** 页内的一条错误: 与分组同一种底, 红色图标加原因。 */
@Composable
fun ErrorCard(text: String) {
    ListGroup {
        Row(Modifier.fillMaxWidth().padding(GROUP_PAD), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("alert-triangle", Aioa.colors.danger, 16.dp)
            Paragraph(text, Aioa.colors.danger, BODY_SP)
        }
    }
}
