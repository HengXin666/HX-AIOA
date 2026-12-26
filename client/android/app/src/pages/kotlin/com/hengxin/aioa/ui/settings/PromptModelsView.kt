package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.proto.SpecModel
import com.hengxin.aioa.proto.SpecModelsDecode
import com.hengxin.aioa.proto.SpecModelsState
import com.hengxin.aioa.proto.SpecPreview
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CheckItem
import com.hengxin.hxui.CodeBlock
import com.hengxin.hxui.Field
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.KitFact
import com.hengxin.hxui.KitFacts
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.TextDialog
import kotlinx.coroutines.launch

// 提示词特化模型 (#1780, 同 Web ui/me/PromptModels.tsx): 下拉看预设与我的模型, 按接法预览拼好的接入语, 设为生效;
// 新增 B 模型 (继承当前看的), 只重写一步, 还原一步回到父模型。无状态画法: 取数与接口在 App 的 PromptModelsState, 截图测试直接渲染它

/** 页面要的动作; 挂起的返回出错原因 (成功为 null), 新增返回新模型 id。 */
interface SpecActions {
    suspend fun activate(id: String): String?
    suspend fun create(name: String, parent: String): Result<String>
    suspend fun putStep(model: String, step: String, text: String): String?
    suspend fun resetStep(model: String, step: String): String?
    suspend fun remove(model: String): String?
    fun toast(text: String)
}

private const val LANG = "markdown"
private const val EDIT_LINES = 6
// 手机宽度放不下四个全名, 分段只写短名, 代码块标题写全名
private val SHORT = mapOf("local" to "本地", "cloud-user" to "用户触发", "cloud-poll" to "定时巡群", "cloud-push" to "仅推送")

/**
 * view: 下拉里看的模型 (null 跟当前生效); step: 正在重写的步; preview 由调用方按 (view, step) 取。
 * onView / onStep 换了要重取预览。
 */
@Composable
fun PromptModelsSection(
    st: SpecModelsState,
    view: String?,
    step: String,
    preview: SpecPreview?,
    previewError: String?,
    act: SpecActions,
    onView: (String) -> Unit,
    onStep: (String) -> Unit,
    modifier: Modifier = Modifier,
    initialRoute: String? = null,
) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val m = st.viewOf(view)
    var naming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    fun run(ok: String, block: suspend () -> String?) = scope.launch { block()?.let { act.toast(it) } ?: act.toast(ok) }
    KitBlock("特化模型", modifier, icon = "layers", count = st.all.size, action = "新增 B 模型", onAction = { naming = true }) {
        Paragraph("选一个模型看它拼出的接入语, 设为生效后所有提示词按它的模型链取正文; 现在生效: ${st.nameOf(st.active)}", c.textSecondary, 13)
        MenuRow("模型", m.name + if (m.id == st.active) " · ${SpecModelsDecode.ACTIVE}" else "", meta = if (m.builtin) "内置预设 (只读)" else "我的模型") { close ->
            st.presets.forEach { p -> CheckItem(p.name, p.id == m.id, { onView(p.id); close() }, hint = if (p.id == st.active) SpecModelsDecode.ACTIVE else "内置预设") }
            st.models.forEach { p -> CheckItem(p.name, p.id == m.id, { onView(p.id); close() }, hint = if (p.id == st.active) SpecModelsDecode.ACTIVE else "我的模型") }
        }
        if (m.note.isNotEmpty()) Paragraph(m.note, c.textSecondary, 12)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (m.id == st.active) HxButton(SpecModelsDecode.ACTIVE, {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "check", enabled = false)
            else HxButton("设为生效", { run("已切到 ${m.name}, 立即生效") { act.activate(m.id) } }, size = HxButtonSize.Sm)
            if (!m.builtin) HxButton("删除模型", { deleting = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        KitFacts(
            listOf(
                KitFact("继承", preview?.chainText(st) ?: "…"),
                KitFact("改了", "${m.steps.size} 步", if (m.steps.isEmpty()) KitTone.Muted else KitTone.Warning),
            ),
        )
        st.stale.filter { it.model == m.id }.takeIf { it.isNotEmpty() }?.let { bad ->
            KitNotice(bad.joinToString("\n") { "${it.step}: ${it.reason}" }, KitTone.Warning, title = "失效的改写 ${bad.size} 步")
        }
        when {
            preview != null -> PreviewTabs(preview, initialRoute)
            previewError != null -> KitNotice(previewError, KitTone.Danger, title = "预览取不到")
            else -> KitLoading()
        }
        if (preview != null) ChangedSteps(m, preview, onEdit = onStep) { s -> run("已还原, 回到父模型") { act.resetStep(m.id, s) } }
        if (!m.builtin && preview != null) StepEditor(st, m, step, preview, onStep) { s, text -> run("已保存这一步, 其余继承") { act.putStep(m.id, s, text) } }
    }
    TextDialog(
        naming, "新增 B 模型", "", { name ->
            act.create(name, m.id).onSuccess { id -> onView(id); act.toast("已新增 $name, 继承 ${m.name}") }.getOrThrow()
            naming = false
        }, { naming = false }, label = "模型名", placeholder = "比如: 我的 Hark", confirmLabel = "新增",
        description = "继承 ${m.name}, 一步不改; 之后只重写想改的那一步",
    )
    KitConfirm(
        deleting, "删除 ${m.name}?", {
            act.remove(m.id)?.let { error(it) }
            deleting = false
            onView(m.parent ?: SpecModelsDecode.DEFAULT)
        }, { deleting = false }, "删除",
        description = "只删这个模型存的几步改写; 继承它的模型改挂到它的父模型, 生效中的回到父模型。", danger = true,
    )
}

@Composable
private fun PreviewTabs(p: SpecPreview, initial: String?) {
    var route by remember(p.model) { mutableStateOf(initial ?: p.routes.firstOrNull()?.route ?: "") }
    val cur = p.routes.firstOrNull { it.route == route } ?: p.routes.firstOrNull() ?: return
    KitSegment(p.routes, cur, { SHORT[it.route] ?: it.title }, { route = it.route }, fill = true)
    CodeBlock(cur.text, title = "${cur.title} 接入语预览", language = LANG, lineNumbers = false, wrap = true)
}

@Composable
private fun ChangedSteps(m: SpecModel, p: SpecPreview, onEdit: (String) -> Unit, onReset: (String) -> Unit) {
    if (p.changed.isEmpty()) return KitQuiet("没有改动, 每一步都继承默认")
    Column {
        p.changed.forEach { ch ->
            val mine = ch.step in m.steps
            val own = !m.builtin && mine
            KitRow(
                ch.title, ch.step,
                tags = listOf(if (mine) KitTag(if (m.builtin) "本预设改写" else "本模型改写", KitTone.Warning) else KitTag("继承自 ${ch.from}", KitTone.Muted)),
                end = if (m.builtin) null else ({
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        HxButton(if (own) "改" else "重写", { onEdit(ch.step) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm)
                        if (own) HxButton("还原", { onReset(ch.step) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
                    }
                }),
            )
        }
    }
}

/** 只重写一步: 选步骤, 起始正文是这一步现在的生效正文 (服务端预览给), 存了只存这一步。 */
@Composable
private fun StepEditor(st: SpecModelsState, m: SpecModel, step: String, p: SpecPreview, onStep: (String) -> Unit, onSave: (String, String) -> Unit) {
    val title = st.steps.firstOrNull { it.key == step }?.title
    MenuRow("重写一步", title ?: "选一步", meta = "只存这一步的改写 (diff), 其余步继承父模型") { close ->
        st.steps.forEach { s -> CheckItem(s.title, s.key == step, { onStep(s.key); close() }) }
    }
    if (step.isEmpty()) return
    val start = p.step?.takeIf { it.first == step }?.second ?: p.changed.firstOrNull { it.step == step }?.text
    if (start == null) return KitLoading()
    var draft by remember(m.id, step, start) { mutableStateOf(start) }
    Field(
        draft, { draft = it }, Modifier.fillMaxWidth().padding(top = 4.dp), label = "这一步的正文", singleLine = false, minLines = EDIT_LINES,
        hint = if (step in m.steps) "本模型改过这一步" else "起始是继承来的正文, 改了保存才覆盖父模型 (分节步只写这一节)",
    )
    HxButton("保存这一步", { onSave(step, draft) }, size = HxButtonSize.Sm, enabled = draft.isNotBlank() && draft != start)
}
