package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.KitLoading
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.proto.PromptItem
import com.hengxin.aioa.proto.PromptVar
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private const val TXT_CHANGED = "已改"
private const val TXT_DEFAULT = "默认"
private const val LANG = "markdown"

/**
 * 提示词 (#489, 仅主账号, 对齐 Web #/me/prompts): 按服务端给的组名分组列出, 点一条看预览与正文; 只读, 改写在 Web。
 * 收到 prompts 帧时 PromptsState 换掉那一条, 页面跟着变。
 */
@Composable
fun PromptsPage(onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { PromptsState.load(context) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    BackHandler(enabled = open != null) { open = null }
    val list = PromptsState.list
    list?.items?.firstOrNull { it.def.id == open }?.let { return PromptDetail(it) { open = null } }
    val refresh = PageAction(TEXT_REFRESH, ICON_REFRESH) { scope.launch { PromptsState.load(context) } }
    SettingsPageFrame(SettingsPage.PROMPTS.title, onBack, refresh) {
        val err = PromptsState.error
        when {
            list == null && err != null -> KitNotice(err, KitTone.Danger, title = "拉不到提示词")
            list == null -> KitLoading(Modifier.padding(horizontal = 16.dp))
            else -> {
                if (list.stale.isNotEmpty()) KitNotice(
                    list.stale.joinToString("\n") { "${it.id}: ${it.reason}" }, KitTone.Warning,
                    title = "已失效的改写 ${list.stale.size} 条",
                )
                val groups = list.groups
                groups.forEachIndexed { i, g ->
                    val head = g.name + (if (g.changed > 0) " · $TXT_CHANGED ${g.changed}" else "")
                    SettingsGroup(head, footer = if (i == groups.lastIndex) "这里只能看; 改写与恢复默认在 Web 端 我 → 提示词。" else null) {
                        g.items.forEach { p -> PromptRow(p) { open = p.def.id } }
                    }
                }
                if (groups.isEmpty()) KitQuiet("服务端没有提示词", Modifier.padding(horizontal = 16.dp))
            }
        }
    }
}

@Composable
private fun PromptRow(p: PromptItem, onClick: () -> Unit) {
    val c = Aioa.colors
    MetaRow(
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
