package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.PromptItem
import com.hengxin.aioa.proto.PromptList
import com.hengxin.aioa.proto.PromptVar
import com.hengxin.aioa.proto.PromptsDecode
import com.hengxin.hxui.*
import org.json.JSONArray
import org.json.JSONObject

// 复刻 app/.../ui/settings/PromptsPage.kt (#489); 数据走 App 同一份解码与分组, 组名照服务端给的
private fun def(id: String, title: String, group: String, reader: String, changed: Boolean = false, sections: String = "[]", vars: String = "[]") =
    """{"def":{"id":"$id","title":"$title","group":"$group","reader":"$reader","vars":$vars,"sections":$sections},
    "default":"","effective":"","preview":""${if (changed) ""","override":{"text":"","at":1765000000000,"by":"u_me"}""" else ""}}"""

private val NOTICES = def(
    "group-notices", "群里的系统消息", "提示与报错", "服务端在群里发的通知, 一节一种", changed = true,
    sections = """[{"key":"joined","title":"有人进群","reader":"群里所有人","vars":[{"name":"who","desc":"进群的人","sample":"周同学","required":true}]},
        {"key":"agent-off","title":"Agent 掉线","reader":"群主","vars":[{"name":"agent","desc":"Agent 名","sample":"小助手"},{"name":"since","desc":"掉线多久","sample":"5 分钟"}]}]""",
)

private val SAMPLE: PromptList = PromptsDecode.list(
    JSONObject().put(
        "prompts",
        JSONArray(
            listOf(
                def("setup-new", "接入语: 新接入", "云 Agent · 定时巡群", "新建云 Agent, 轮换密钥, 装插件时; 主人复制给 Agent"),
                def("guide", "专属指令", "云 Agent · 定时巡群", "云 Agent 每轮开头读到", changed = true),
                def("plugin-task", "插件任务", "云 Agent · 定时巡群", "装了带任务的插件时拼进专属指令"),
                def("ctx-grant", "其他 Agent 接入语", "外接令牌机器人", "颁发外接令牌后复制; 选 其他 Agent 时"),
                def("ctx-connect-codex", "Codex 接入语", "外接令牌机器人", "颁发外接令牌后复制; 选 Codex 时"),
                NOTICES,
                def("api-errors", "接口报错", "提示与报错", "接口出错时回给调用方"),
                def("task-templates", "接入向导: 默认任务", "客户端", "接入向导的任务按钮"),
                def("probe-orch", "编排说明", "探针", "探针跑本机 Agent 时"),
            ).map { JSONObject(it) },
        ),
    ).put("stale", JSONArray().put(JSONObject("""{"id":"old-hello","override":{"at":5},"reason":"注册表里没有这条了"}"""))),
)!!

private val DETAIL: PromptItem = SAMPLE.items.first { it.def.id == "group-notices" }.copy(
    effective = "## joined 有人进群\n{{who}} 进群了, 欢迎!\n\n## agent-off Agent 掉线\n{{agent}} 已掉线 {{since}}, 消息先存着, 回来再处理。",
    default = "## joined 有人进群\n{{who}} 来了。\n\n## agent-off Agent 掉线\n{{agent}} 掉线了。",
    preview = "## joined 有人进群\n周同学 进群了, 欢迎!\n\n## agent-off Agent 掉线\n小助手 已掉线 5 分钟, 消息先存着, 回来再处理。",
)

/** 同 App PromptsPage 的列表: 失效改写提示, 按组的行 (改过的右侧橙字 已改), 最后一组下的只读说明。 */
@Composable
fun PromptsListShot() = AdminFrame("提示词", PageAction("刷新", "refresh-cw") {}) {
    KitNotice(SAMPLE.stale.joinToString("\n") { "${it.id}: ${it.reason}" }, KitTone.Warning, title = "已失效的改写 ${SAMPLE.stale.size} 条")
    val groups = SAMPLE.groups
    groups.forEachIndexed { i, g ->
        // 同 SettingsGroup: 卡片下方的说明小字与卡片隔 8
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AdminGroup(g.name + (if (g.changed > 0) " · 已改 ${g.changed}" else "")) {
                g.items.forEach { p ->
                    KitRow(p.def.title, p.def.reader, status = if (p.override != null) "已改" else "", statusColor = Aioa.colors.warning, lead = { GlassGlyph("file-text") }, end = { MetaChevron() })
                }
            }
            if (i == groups.lastIndex) Paragraph("这里只能看; 改写与恢复默认在 Web 端 我 → 提示词。", Aioa.colors.textSecondary, 12, modifier = Modifier.padding(horizontal = 16.dp))
        }
    }
}

/** 同 App PromptDetail (分节文档, 改过), 预览与变量都展开。 */
@Composable
fun PromptDetailShot() = AdminFrame(DETAIL.def.title) {
    val d = DETAIL.def
    KitBlock(null) {
        KitFacts(listOf(KitFact("场景", d.group), KitFact("状态", "已改", KitTone.Warning), KitFact("节", d.sections.size.toString()), KitFact("改于", "2025/12/6 13:46"), KitFact("id", d.id)))
        Paragraph(d.reader, Aioa.colors.textSecondary, 13)
    }
    KitFold("预览", "用示例值代入变量与条件", initiallyOpen = true) { CodeBlock(DETAIL.preview, title = "预览", language = "markdown", lineNumbers = false, wrap = true) }
    KitFold("变量", "3 个", initiallyOpen = true) {
        d.sections.forEach { s ->
            KitRow("## ${s.key} ${s.title}", s.reader)
            VarRowsShot(s.vars)
        }
    }
    KitFold("生效正文", "你的改写") { CodeBlock(DETAIL.effective, language = "markdown", lineNumbers = false, wrap = true) }
    KitFold("默认正文", "仓库里的原文") { CodeBlock(DETAIL.default, language = "markdown", lineNumbers = false, wrap = true) }
}

@Composable
private fun VarRowsShot(vars: List<PromptVar>) = vars.forEach { v ->
    KitRow("{{${v.name}}}", v.desc, indent = 1, tags = if (v.required) listOf(KitTag("必填", KitTone.Warning)) else emptyList(), facts = listOf(KitFact("示例", v.sample.ifEmpty { "(空)" })))
}

// 特化模型 (#1780): 画 pages 的真页面 PromptModelsSection, 数据是服务端 PromptStore 算出的样例 (protocol/fixtures/spec-model/sample.json, tools/gen-spec-model.ts)
private val SPEC_FX = org.json.JSONObject(java.io.File("../../../protocol/fixtures/spec-model/sample.json").readText())
private val SPEC_STATE = com.hengxin.aioa.proto.SpecModelsDecode.state(SPEC_FX.getJSONObject("state"))!!
private fun specPreview(k: String) = com.hengxin.aioa.proto.SpecModelsDecode.preview(SPEC_FX.getJSONObject("previews").getJSONObject(k))!!
private object NoSpecActions : com.hengxin.aioa.ui.settings.SpecActions {
    override suspend fun activate(id: String): String? = null
    override suspend fun create(name: String, parent: String) = Result.success("m_sample01")
    override suspend fun putStep(model: String, step: String, text: String): String? = null
    override suspend fun resetStep(model: String, step: String): String? = null
    override suspend fun remove(model: String): String? = null
    override fun toast(text: String) = Unit
}

/** which: default (默认模型, 当前生效是 Hark 特化, 可设为生效), hark (生效中, 本地 Agent 预览换成经网关), b (我的 B 模型: 只改 keep 一节, 其余继承 Hark 特化, 正在重写这一步)。 */
@Composable
fun PromptModelsShot(which: String) = AdminFrame("提示词", PageAction("刷新", "refresh-cw") {}) {
    val (view, key, step) = when (which) {
        "default" -> Triple("default", "default", "")
        "hark" -> Triple("hark", "hark", "")
        else -> Triple("m_sample01", "b", "connect-parts#keep")
    }
    com.hengxin.aioa.ui.settings.PromptModelsSection(SPEC_STATE, view, step, specPreview(key), null, NoSpecActions, {}, {}, Modifier.padding(horizontal = 16.dp), initialRoute = "local")
}
