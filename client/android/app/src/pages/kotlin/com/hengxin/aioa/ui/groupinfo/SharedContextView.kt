package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 共享上下文的画法 (#2127, 与 Web client/web/src/ui/chat/info/context.tsx 同一口径): App 的 SharedContext.kt 取数与保存, 这里只排版;
// 数据就是接口 GET api/v1/chats/{群}/context 回的 ContextView 原样 JSON; :ui 的截图测试编这个文件 (真画法出图)
const val CONTEXT_DIR_TITLE = "共享上下文/"
private val LEVEL = mapOf("project" to "项目", "domain" to "域", "room" to "群")
private val MODE = mapOf("full" to "全量", "delta" to "增量", "same" to "沿用")
private val WHEN = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)

private fun lvl(s: String) = LEVEL[s] ?: s
private fun JSONArray?.objs(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }
private fun JSONArray?.strs(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

/** 同群信息的 GiSection: 小标题 (空串只留间距) + KitRowGroup 板。 */
@Composable
private fun CtxSection(title: String, count: Int = 0, content: @Composable ColumnScope.() -> Unit) {
    if (title.isNotEmpty()) SectionTitle(title, count) else Spacer(Modifier.height(16.dp))
    KitRowGroup(content = content)
}

@Composable
private fun CtxNote(text: String, color: Color = Aioa.colors.textSecondary) {
    Text(text, color, 13, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), maxLines = 4)
}

/** 目录行的次行: 版本与已重载 / 待重载数 (同 Web ContextDirRow)。 */
fun contextDirSub(v: JSONObject?): String {
    if (v == null) return "群绑定的活规章: 任何人可改, 改了 Agent 必须重载"
    if (v.optString("sha").isEmpty()) return "还没有内容, 点开写第一版"
    val i = v.optJSONObject("impact") ?: JSONObject()
    val behind = i.optInt("behind")
    return "v${v.optInt("rev")} · ${i.optInt("acked")}/${i.optInt("agents")} 个 Agent 已重载" + if (behind > 0) " · $behind 个待重载" else ""
}

/** 群文件页顶部置顶的 共享上下文/ 目录行; view 为 null 是还在读。 */
@Composable
fun ContextDirRowView(view: JSONObject?, onOpen: () -> Unit) {
    val warn = (view?.optJSONObject("impact")?.optInt("behind") ?: 0) > 0
    CtxSection("") {
        KitRow(CONTEXT_DIR_TITLE, contextDirSub(view), lead = { GlassGlyph("file-text", if (warn) Aioa.colors.warning else Aioa.colors.textSecondary) }, end = { MetaChevron() }, onClick = onOpen)
    }
}

/** 子页正文: 重载, 生效内容, 最近变更与影响, 谁装了哪一版, 修订历史, 编辑。 */
@Composable
fun ContextBody(v: JSONObject, onSave: (String, String, String) -> Unit) {
    val c = Aioa.colors
    val impact = v.optJSONObject("impact") ?: JSONObject()
    val layers = v.optJSONArray("layers").objs()
    CtxNote("$CONTEXT_DIR_TITLE" + "SKILL.md · 纯 Markdown, 拷走照样能用 · 层: " + layers.joinToString(" > ") { "${lvl(it.optString("level"))} v${it.optInt("rev")}" })
    CtxSection("重载") {
        KitRow("生效版本", status = if (v.optString("sha").isEmpty()) "空" else "v${v.optInt("rev")}")
        KitRow("群里的 Agent", status = "${impact.optInt("agents")}")
        KitRow("已重载", status = "${impact.optInt("acked")}", statusColor = c.success)
        KitRow("待重载", status = "${impact.optInt("behind")}", statusColor = if (impact.optInt("behind") > 0) c.warning else null)
    }
    val sections = v.optJSONArray("sections").objs()
    CtxSection("生效内容", sections.size) {
        if (sections.isEmpty()) CtxNote("还没有共享上下文, 在下面写第一版")
        sections.forEach { s ->
            val blocked = s.optJSONArray("blocked").strs()
            val sub = "来自${lvl(s.optString("level"))}层 v${s.optInt("rev")}" + (if (s.optBoolean("locked")) " · 锁定, 下层只读" else "") + (if (blocked.isNotEmpty()) " · ${blocked.joinToString(" ") { lvl(it) }}层想改被挡" else "")
            KitRow(s.optString("key").ifEmpty { "导语" }, sub)
        }
        if (sections.isNotEmpty()) Text(v.optString("text"), c.text, 13, Modifier.fillMaxWidth().padding(16.dp), maxLines = 400)
    }
    v.optJSONObject("last")?.let { last ->
        val lines = last.optJSONObject("lines") ?: JSONObject()
        CtxSection("最近变更与影响") {
            KitRow(last.optString("reason"), "${lvl(last.optString("level"))}层 第 ${last.optInt("rev")} 版 · ${last.optJSONObject("by")?.optString("name").orEmpty()} · ${WHEN.format(Date(last.optLong("at")))}", subLines = 2)
            lines.optJSONArray("added").strs().forEach { Text("+ $it", c.success, 12, Modifier.padding(horizontal = 16.dp), maxLines = 3) }
            lines.optJSONArray("removed").strs().forEach { Text("- $it", c.danger, 12, Modifier.padding(horizontal = 16.dp), maxLines = 3) }
            CtxNote("影响: 本群 ${impact.optInt("agents")} 个 Agent, ${impact.optInt("behind")} 个下一轮装载时会收到这些增删行")
        }
    }
    val acks = v.optJSONArray("acks").objs()
    CtxSection("谁装了哪一版", acks.size) {
        if (acks.isEmpty()) CtxNote("还没有 Agent 装载过; Agent 运行 hxaioa ctx context ${v.optString("room")} 装载并自动回执")
        acks.forEach { a ->
            val cur = a.optBoolean("current")
            KitRow(a.optString("name"), "v${a.optInt("rev")} · ${MODE[a.optString("mode")] ?: a.optString("mode")} · ${WHEN.format(Date(a.optLong("at")))}", status = if (cur) "已是最新" else "落后, 待重载", statusColor = if (cur) c.success else c.warning)
        }
    }
    val history = v.optJSONArray("history").objs()
    CtxSection("修订历史", history.size) {
        if (history.isEmpty()) CtxNote("还没有修订")
        history.forEach { r -> KitRow(r.optString("reason"), "${lvl(r.optString("level"))}层 第 ${r.optInt("rev")} 版 · ${r.optJSONObject("by")?.optString("name").orEmpty()} · +${r.optInt("added")} -${r.optInt("removed")} · ${WHEN.format(Date(r.optLong("at")))}") }
    }
    ContextEditor(layers.filter { it.optBoolean("editable") }, onSave)
}

@Composable
private fun ContextEditor(mine: List<JSONObject>, onSave: (String, String, String) -> Unit) {
    val layer = mine.firstOrNull { it.optString("level") == "room" } ?: mine.firstOrNull()
    CtxSection("编辑") {
        if (layer == null) {
            CtxNote("你不能改这里的任何一层")
            return@CtxSection
        }
        val level = layer.optString("level")
        var text by remember(layer.optInt("rev"), level) { mutableStateOf(layer.optString("text")) }
        var reason by remember(layer.optInt("rev"), level) { mutableStateOf("") }
        Field(text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), label = "${lvl(level)}层 SKILL.md", singleLine = false)
        CtxNote("用 \"## 标题\" 分节; 标题带 (锁定) 的节下层只读。保存后群里的 Agent 装载时只拿增删行。")
        Field(reason, { reason = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), label = "改动理由", placeholder = "写一句为什么改, 会记进修订历史")
        HxButton("保存新版", { onSave(level, text, reason.trim()) }, size = HxButtonSize.Sm, icon = "check", enabled = reason.isNotBlank(), modifier = Modifier.padding(16.dp))
    }
}
