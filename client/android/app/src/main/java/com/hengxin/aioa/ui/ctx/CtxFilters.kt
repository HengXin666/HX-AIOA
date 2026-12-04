package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxFilterEngine
import com.hengxin.aioa.proto.CtxMsg
import com.hengxin.aioa.ui.chat.Names
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val F_NAME = "name"
private const val F_ROOM = "room"
private const val PREVIEW_COUNT = 20
private const val PREVIEW_ROOMS = 8

/** 过滤器编辑: 名称, 规则 (按顺序执行), 用所选群的最近消息预览过滤后 Agent 读到的样子。 */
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
    val draft = CtxFilter(id, name.trim(), rules.mapNotNull { it.rule() })
    KitPage(filter?.name ?: "新建过滤器", subtitle = "过滤器 · 规则按顺序执行, 去掉 / 屏蔽命中即停", onBack = onBack) {
        KitForm(listOf(KitField(F_NAME, "名称", placeholder = "如 不给外人看的")), mapOf(F_NAME to name), { _, v -> name = v.toString() })
        if (rules.isEmpty()) KitQuiet("还没有规则, 什么都不过滤", icon = FILTER_ICON)
        rules.forEachIndexed { i, r ->
            KitBlock("规则 ${i + 1} · ${actionLabel(r.action)}", icon = FILTER_ICON, action = "删除", onAction = { rules.removeAt(i) }) {
                KitForm(r.fields(), r.values(), { k, v -> rules[i] = r.set(k, v) })
                r.problem()?.let { KitNotice(it, KitTone.Warning) }
            }
        }
        KitActions(listOf(KitButton("添加规则", icon = "plus") { done -> rules.add(RuleDraft()); done() }), small = true)
        Preview(draft, rooms)
        err?.let { KitNotice(it, KitTone.Danger, title = "没有保存") }
        val buttons = listOfNotNull(
            KitButton("保存", KitTone.Primary, icon = "check") { done ->
                val bad = rules.firstNotNullOfOrNull { it.problem() }
                when {
                    draft.name.isEmpty() -> { err = "给过滤器起个名字"; done() }
                    bad != null -> { err = bad; done() }
                    else -> scope.launch {
                        api.saveFilter(draft).onSuccess { err = null; onSaved() }.onFailure { err = it.message }
                        done()
                    }
                }
            },
            filter?.let {
                KitButton("删除", KitTone.Danger, confirm = if (usedBy > 0) "$usedBy 个令牌在用它, 服务端会拒绝删除。" else "删除这个过滤器?", icon = "trash-2") { done ->
                    scope.launch {
                        api.deleteFilter(it.id).onSuccess { err = null; onSaved() }.onFailure { e -> err = e.message }
                        done()
                    }
                }
            },
        )
        KitActions(buttons)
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
        KitForm(listOf(KitField(F_ROOM, "群", KitFieldType.Select, options = picks.map { it.scope.target to it.title })), mapOf(F_ROOM to room), { _, v -> room = v.toString() })
        val shown = CtxFilterEngine.applyAll(raw, filter)
        if (shown.isEmpty()) KitQuiet(if (raw.isEmpty()) "这个群本机没有消息" else "全部被去掉了", icon = "eye-off")
        else CodeBlock(shown.joinToString("\n") { ctxLine(it) }, title = "过滤后 ${shown.size} / ${raw.size} 条", lineNumbers = false, wrap = true)
    }
}

private fun newFilterId(): String = "f_" + java.util.UUID.randomUUID().toString().replace("-", "").take(10)
