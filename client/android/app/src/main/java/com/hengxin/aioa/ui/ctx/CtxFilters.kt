package com.hengxin.aioa.ui.ctx

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxFilterEngine
import com.hengxin.aioa.proto.CtxMsg
import com.hengxin.aioa.ui.chat.Names
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val PREVIEW_COUNT = 20
private const val PREVIEW_ROOMS = 8
private const val NAME_LABEL = "名称"

private sealed interface FilterDialog {
    data class Rule(val index: Int) : FilterDialog
    data object Delete : FilterDialog
}

/** 过滤器编辑 (#387): 名称与每条规则一行只显示当前值, 点开用对话框 / 弹层改; 预览用所选群的最近消息; 页头一个保存。 */
@Composable
fun CtxFilterEditor(
    api: CtxApi,
    filter: CtxFilter?,
    usedBy: Int,
    rooms: List<CtxScopeOption>,
    onSaved: () -> Unit,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val id = remember(filter) { filter?.id ?: newFilterId() }
    var name by remember(filter) { mutableStateOf(filter?.name.orEmpty()) }
    val rules = remember(filter) { mutableStateListOf<RuleDraft>().apply { addAll(filter?.rules.orEmpty().map { RuleDraft.of(it) }) } }
    var err by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var dialog by remember { mutableStateOf<FilterDialog?>(null) }
    var renaming by remember { mutableStateOf(false) }
    val draft = CtxFilter(id, name.trim(), rules.mapNotNull { it.rule() })
    val bad = rules.firstNotNullOfOrNull { it.problem() }
    val save: () -> Unit = {
        when {
            draft.name.isEmpty() -> err = "给过滤器起个名字"
            bad != null -> err = bad
            else -> {
                saving = true
                scope.launch {
                    api.saveFilter(draft).onSuccess { err = null; onSaved() }.onFailure { err = it.message }
                    saving = false
                }
            }
        }
    }
    KitPage(filter?.name ?: "新建过滤器", subtitle = "过滤器 · 规则按顺序执行, 去掉 / 屏蔽命中即停", onBack = onBack, actions = {
        HxButton("保存", save, size = HxButtonSize.Sm, icon = "check", enabled = bad == null, loading = saving)
    }) {
        err?.let { KitNotice(it, KitTone.Danger, title = "没有保存") }
        KitBlock(null) {
            // 名称就地改 (#535 inline-edit); 改的是草稿, 页头 "保存" 才写服务端
            if (renaming) KitInlineEdit(name, { name = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), editing = true,
                onEditingChange = { renaming = it }, label = NAME_LABEL, placeholder = "如 不给外人看的")
            else KitRow(NAME_LABEL, status = name.ifEmpty { "未命名" }, lead = { GlassGlyph(FILTER_ICON) }, end = { MetaChevron() }, onClick = { renaming = true })
        }
        KitBlock("规则", icon = FILTER_ICON, count = rules.size, action = "添加", onAction = { rules.add(RuleDraft()); dialog = FilterDialog.Rule(rules.lastIndex) }) {
            if (rules.isEmpty()) KitQuiet("还没有规则, 什么都不过滤", icon = FILTER_ICON)
            rules.forEachIndexed { i, r ->
                KitRow(
                    "${i + 1} · ${actionLabel(r.action)}", r.summary(), status = if (r.problem() != null) "没填完" else "",
                    statusColor = Aioa.colors.warning, end = { MetaChevron() }, onClick = { dialog = FilterDialog.Rule(i) },
                )
            }
        }
        Preview(draft, rooms)
        if (filter != null) KitBlock(null) {
            KitRow("删除过滤器", titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { dialog = FilterDialog.Delete })
        }
    }
    when (val d = dialog) {
        is FilterDialog.Rule -> rules.getOrNull(d.index)?.let { r ->
            RuleSheet(d.index + 1, r, { rules[d.index] = it }, { rules.removeAt(d.index); dialog = null }) { dialog = null }
        }
        FilterDialog.Delete -> filter?.let { f ->
            KitConfirm(
                true, "删除过滤器", { api.deleteFilter(f.id).onSuccess { err = null; onSaved() }.getOrThrow() }, { dialog = null },
                description = if (usedBy > 0) "$usedBy 个令牌在用它, 服务端会拒绝删除。" else "删除 \"${f.name}\"? 不能恢复。",
                action = "删除", danger = true,
            )
        }
        null -> Unit
    }
}

/** 预览: 取所选群本机最近的消息, 过一遍当前 (未保存的) 规则, 显示成 CLI 读到的文本。 */
@Composable
private fun Preview(filter: CtxFilter, rooms: List<CtxScopeOption>) {
    val context = LocalContext.current
    val picks = rooms.take(PREVIEW_ROOMS)
    var room by remember(picks.firstOrNull()) { mutableStateOf(picks.firstOrNull()?.scope?.target.orEmpty()) }
    val raw by produceState<List<CtxMsg>>(emptyList(), room) {
        value = if (room.isEmpty()) emptyList() else withContext(Dispatchers.IO) {
            val title = picks.firstOrNull { it.scope.target == room }?.title
            MessageDb.get(context).inGroup(room, PREVIEW_COUNT).sortedBy { it.seq }
                .mapNotNull { m -> ctxOf(m, room, title, Names.of(m)) }
        }
    }
    KitBlock("预览", icon = "eye") {
        if (picks.isEmpty()) {
            KitQuiet("本机还没有群消息可预览", icon = "inbox")
            return@KitBlock
        }
        MenuRow("群", picks.firstOrNull { it.scope.target == room }?.title.orEmpty()) { shut ->
            picks.forEach { p -> CheckItem(p.title, p.scope.target == room, { room = p.scope.target; shut() }) }
        }
        val shown = CtxFilterEngine.applyAll(raw, filter)
        if (shown.isEmpty()) KitQuiet(if (raw.isEmpty()) "这个群本机没有消息" else "全部被去掉了", icon = "eye-off")
        else CodeBlock(shown.joinToString("\n") { ctxLine(it) }, title = "过滤后 ${shown.size} / ${raw.size} 条", lineNumbers = false, wrap = true)
    }
}

private fun newFilterId(): String = "f_" + java.util.UUID.randomUUID().toString().replace("-", "").take(10)
