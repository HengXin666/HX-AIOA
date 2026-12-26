package com.hengxin.aioa.ui.settings

import com.hengxin.hxui.KitLoading
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CodeBlock
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitFact
import com.hengxin.hxui.KitFacts
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.PageAction
import com.hengxin.hxui.Paragraph
import com.hengxin.aioa.proto.PromptItem
import com.hengxin.aioa.proto.PromptVar
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private const val TXT_CHANGED = "已改"
private const val TXT_DEFAULT = "默认"
private const val LANG = "markdown"

/**
 * 提示词 (#489, 仅主账号, 对齐 Web #/me/prompts): 顶上特化模型 (#1780, 下拉, 预览, 设为生效, B 模型重写一步), 再按服务端给的组名分组列出, 点一条看预览与正文; 单份整份改写在 Web。
 * 收到 prompts 帧时 PromptsState 换掉那一条, 页面跟着变。
 */
@Composable
fun PromptsPage(onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { PromptsState.load(context) }
    LaunchedEffect(Unit) { PromptModelsState.load(context) }
    // 特化模型一换 (#1780), 每份的生效正文都可能变: 重拉提示词表
    LaunchedEffect(PromptModelsState.changed) { if (PromptModelsState.changed > 0) PromptsState.load(context) }
    var modelView by rememberSaveable { mutableStateOf<String?>(null) }
    var modelStep by rememberSaveable { mutableStateOf("") }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    BackHandler(enabled = open != null) { open = null }
    val list = PromptsState.list
    list?.items?.firstOrNull { it.def.id == open }?.let { return PromptDetail(it) { open = null } }
    val refresh = PageAction(TEXT_REFRESH, ICON_REFRESH) { scope.launch { PromptsState.load(context); PromptModelsState.load(context) } }
    SettingsPageFrame(SettingsPage.PROMPTS.title, onBack, refresh) {
        val err = PromptsState.error
        when {
            list == null && err != null -> KitNotice(err, KitTone.Danger, title = "拉不到提示词")
            list == null -> KitLoading(Modifier.padding(horizontal = 16.dp))
            else -> {
                PromptModelsState.state?.let { st -> ModelsBlock(st, modelView, modelStep, { modelView = it; modelStep = "" }, { modelStep = it }) }
                if (list.stale.isNotEmpty()) KitNotice(
                    list.stale.joinToString("\n") { "${it.id}: ${it.reason}" }, KitTone.Warning,
                    title = "已失效的改写 ${list.stale.size} 条",
                )
                val groups = list.groups
                groups.forEachIndexed { i, g ->
                    val head = g.name + (if (g.changed > 0) " · $TXT_CHANGED ${g.changed}" else "")
                    SettingsGroup(head, footer = if (i == groups.lastIndex) "单份提示词这里只能看; 整份改写与恢复默认在 Web 端 我 → 提示词。特化模型 (选预设, 新增 B 模型, 重写一步) 两端都能改。" else null) {
                        g.items.forEach { p -> PromptRow(p) { open = p.def.id } }
                    }
                }
                if (groups.isEmpty()) KitQuiet("服务端没有提示词", Modifier.padding(horizontal = 16.dp))
            }
        }
    }
}

/** 特化模型 (#1780): 预览按 (看的模型, 步, 表的版本) 取; 画法在 pages 的 PromptModelsSection。 */
@Composable
private fun ModelsBlock(st: com.hengxin.aioa.proto.SpecModelsState, view: String?, step: String, onView: (String) -> Unit, onStep: (String) -> Unit) {
    val context = LocalContext.current
    val id = st.viewOf(view).id
    var got by remember { mutableStateOf<Pair<String, Result<com.hengxin.aioa.proto.SpecPreview>>?>(null) }
    val key = "$id:$step:${PromptModelsState.rev}"
    LaunchedEffect(key) { got = key to PromptModelsState.preview(context, id, step) }
    val cur = got?.takeIf { it.first == key }?.second ?: got?.second?.takeIf { it.getOrNull()?.model == id }
    val act = remember(context) { PromptModelsState.actions(context) }
    PromptModelsSection(st, view, step, cur?.getOrNull(), cur?.exceptionOrNull()?.message, act, onView, onStep, Modifier.padding(horizontal = 16.dp))
}

@Composable
private fun PromptRow(p: PromptItem, onClick: () -> Unit) {
    val c = Aioa.colors
    KitRow(
        p.def.title, p.def.reader,
        status = if (p.override != null) TXT_CHANGED else "",
        statusColor = c.warning,
        lead = { GlassGlyph("file-text") },
        end = { MetaChevron() },
        onClick = onClick,
    )
}

/** 一份提示词: 事实行, 示例值预览 (默认展开), 变量, 生效正文, 改过时再给默认正文。 */
@Composable
private fun PromptDetail(p: PromptItem, back: () -> Unit) {
    val d = p.def
    SettingsPageFrame(d.title, back) {
        KitBlock(null) {
            KitFacts(
                listOfNotNull(
                    KitFact("场景", d.group),
                    KitFact("状态", if (p.override != null) TXT_CHANGED else TXT_DEFAULT, if (p.override != null) KitTone.Warning else KitTone.Muted),
                    d.sections.size.takeIf { it > 0 }?.let { KitFact("节", it.toString()) },
                    p.override?.let { KitFact("改于", DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(it.at))) },
                    KitFact("id", d.id),
                ),
            )
            if (d.reader.isNotEmpty()) Paragraph(d.reader, Aioa.colors.textSecondary, 13)
        }
        KitFold("预览", "用示例值代入变量与条件", initiallyOpen = true) {
            CodeBlock(p.preview, title = "预览", language = LANG, lineNumbers = false, wrap = true)
        }
        val vars = d.vars.size + d.sections.sumOf { it.vars.size }
        KitFold("变量", if (vars > 0) "$vars 个" else "没有变量") {
            if (d.sections.isEmpty()) VarRows(d.vars)
            else d.sections.forEach { s ->
                KitRow("## ${s.key} ${s.title}", s.reader)
                VarRows(s.vars, indent = 1)
            }
        }
        KitFold("生效正文", if (p.override != null) "你的改写" else "默认正文") {
            CodeBlock(p.effective, language = LANG, lineNumbers = false, wrap = true)
        }
        if (p.override != null) KitFold("默认正文", "仓库里的原文") {
            CodeBlock(p.default, language = LANG, lineNumbers = false, wrap = true)
        }
    }
}

@Composable
private fun VarRows(vars: List<PromptVar>, indent: Int = 0) {
    if (vars.isEmpty()) return KitQuiet("没有变量")
    vars.forEach { v ->
        KitRow(
            "{{${v.name}}}", v.desc, indent = indent,
            tags = if (v.required) listOf(KitTag("必填", KitTone.Warning)) else emptyList(),
            facts = listOf(KitFact("示例", v.sample.ifEmpty { "(空)" })),
        )
    }
}
