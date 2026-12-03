package com.hengxin.aioa.ui

import com.hengxin.aioa.ui.settings.GlassMetaGroup
import com.hengxin.aioa.ui.settings.GlassGroup
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitSteps
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.ui.people.SourceDetail
import com.hengxin.aioa.ui.people.sourceMeta

private const val BODY_SP = 14
private const val HINT_SP = 12
private const val TITLE = "数据源"
const val ADD_TITLE = "接入新来源"
/** S15 接入流程三步: 选类型, 名字与写入, 一行接入并等第一条消息。 */
const val ADD_STEPS = 3
private val GROUP_PAD = 16.dp
private val GROUP_GAP = 24.dp

/** 我的 → 数据源 (S13 来源段的整页版): 列表, 详情, 接入流程。返回键逐级回退, 列表页再交给上一层。 */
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
fun GroupNote(text: String) {
    Box(Modifier.padding(horizontal = GROUP_PAD)) { Paragraph(text, Aioa.colors.textSecondary, HINT_SP) }
}

@Composable
private fun SourceList(state: SourcesState, onBack: () -> Unit) {
    var showing by rememberSaveable { mutableStateOf<String?>(null) }
    state.items.firstOrNull { it.id == showing }?.let { s ->
        BackHandler { showing = null }
        SourceDetail(state, s) { showing = null }
        return
    }
    SubPage(TITLE, onBack, "添加" to { state.startAdd() }, icon = "plus") {
        state.error?.let { ErrorCard(it) }
        if (state.items.isEmpty()) {
            GlassGroup { Box(Modifier.padding(GROUP_PAD)) { StateBody(if (state.loaded) CardState.Empty else CardState.Loading, "总线还没有来源, 点右上 + 接入第一个") {} } }
        } else {
            GlassMetaGroup {
                state.items.toList().forEach { s ->
                    val kind = state.typeOf(s)
                    MetaRow(s.name, sourceMeta(s, kind?.name), lead = { GlassGlyph(s.icon ?: kind?.icon ?: s.type) }, end = { MetaChevron() }, onClick = { showing = s.id })
                }
            }
        }
    }
}

@Composable
private fun SourceAdd(state: SourcesState) {
    var picked by remember { mutableStateOf<SourceType?>(null) }
    LaunchedEffect(state.addType, state.types) {
        val want = state.addType ?: return@LaunchedEffect
        state.types.firstOrNull { it.type == want }?.let { picked = it; state.addType = null }
    }
    PageFrame(ADD_TITLE, { state.back() }, Modifier.imePadding(), gap = GROUP_GAP) {
        state.error?.let { ErrorCard(it) }
        val kind = picked
        KitSteps(if (kind == null) 1 else 2, ADD_STEPS, label = if (kind == null) "选来源类型" else "名字与写入的会话")
        if (kind == null) {
            if (state.types.isEmpty()) {
                GlassGroup { Box(Modifier.padding(GROUP_PAD)) { StateBody(if (state.loaded) CardState.Error("拉取类型失败") else CardState.Loading, onRetry = state::refresh) {} } }
            } else {
                GlassMetaGroup {
                    state.types.forEach { t -> MetaRow(t.name, t.type, lead = { GlassGlyph(t.icon) }, end = { MetaChevron() }, onClick = { picked = t }) }
                }
            }
        } else {
            AddForm(state, kind) { picked = null }
        }
    }
}

/** 第二步: 类型一行 (可换), 说明小字, 名字与主体两格, 主键 "生成一行接入" (本屏唯一的实心件)。 */
@Composable
private fun AddForm(state: SourcesState, kind: SourceType, repick: () -> Unit) {
    val github = kind.type == Constants.SOURCE_GITHUB
    var name by remember(kind) { mutableStateOf(if (github) "GitHub" else kind.name) }
    var subject by remember(kind) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        GlassMetaGroup { MetaRow(kind.name, kind.type, lead = { GlassGlyph(kind.icon) }, end = { Chip("换类型", false, repick) }) }
        kind.setup?.let { GroupNote(it) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(name, { name = it }, Modifier.fillMaxWidth(), label = "名字")
        Field(
            subject,
            { subject = it },
            Modifier.fillMaxWidth(),
            label = if (github) "仓库 owner/repo (可选)" else "写入的主体 (可选)",
            placeholder = if (github) "例如 octocat/hello-world" else "主机名, 服务名等, 如 nas-probe",
            hint = if (github) "填了 owner/repo, 下一步可以一键打开该仓库的 Webhook 设置页。" else "事件不写 subject 时用它, 会话按它归并。",
        )
        HxButton(if (state.busy) "创建中..." else "生成一行接入", { state.create(kind, name, subject) }, Modifier.fillMaxWidth(), size = HxButtonSize.Lg, enabled = name.isNotBlank() && !state.busy, loading = state.busy)
    }
}

/** 页内的一条错误: 与分组同一种底, 红色图标加原因。 */
@Composable
fun ErrorCard(text: String) {
    GlassGroup {
        Row(Modifier.fillMaxWidth().padding(GROUP_PAD), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("alert-triangle", Aioa.colors.danger, 16.dp)
            Paragraph(text, Aioa.colors.danger, BODY_SP)
        }
    }
}
