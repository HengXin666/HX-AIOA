package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 共享上下文 (#2127, 与 Web client/web/src/ui/chat/info/context.tsx 同一接口同一口径): 群文件顶部置顶 "共享上下文/",
// 子页看生效内容逐节出处, 最近变更的增删行与影响, 谁装了哪一版, 修订历史, 改群层 (必须写理由); 接口 GET/PUT api/v1/chats/{群}/context
private const val POINT_INFO_CONTEXT = "ui.chat.info.context"
private const val SEG_CHATS = "chats"
private const val SEG_CONTEXT = "context"
const val CONTEXT_DIR_TITLE = "共享上下文/"
private val LEVEL = mapOf("project" to "项目", "domain" to "域", "room" to "群")
private val MODE = mapOf("full" to "全量", "delta" to "增量", "same" to "沿用")
private val WHEN = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)

private fun lvl(s: String) = LEVEL[s] ?: s
private fun JSONArray?.objs(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }
private fun JSONArray?.strs(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

private suspend fun contextCall(context: android.content.Context, group: String, method: String = "GET", body: JSONObject? = null): JSONObject = withContext(Dispatchers.IO) {
    val r = Api.call(context, method, listOf(ApiPaths.API_V1, SEG_CHATS, group, SEG_CONTEXT), body)
    if (r.error != null) error(r.error) else r.body ?: JSONObject()
}

/** 目录行的次行: 版本与已重载 / 待重载数 (同 Web ContextDirRow)。 */
private fun dirSub(v: JSONObject?): String {
    if (v == null) return "群绑定的活规章: 任何人可改, 改了 Agent 必须重载"
    if (v.optString("sha").isEmpty()) return "还没有内容, 点开写第一版"
    val i = v.optJSONObject("impact") ?: JSONObject()
    val behind = i.optInt("behind")
    return "v${v.optInt("rev")} · ${i.optInt("acked")}/${i.optInt("agents")} 个 Agent 已重载" + if (behind > 0) " · $behind 个待重载" else ""
}

/** 群文件页顶部置顶的 共享上下文/ 目录行, 点开进子页。 */
@Composable
internal fun ContextDirRow(group: String, onOpen: () -> Unit) {
    val context = LocalContext.current
    var view by remember(group) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(group) { view = runCatching { contextCall(context, group) }.getOrNull() }
    val warn = (view?.optJSONObject("impact")?.optInt("behind") ?: 0) > 0
    GiSection("") {
        KitRow(CONTEXT_DIR_TITLE, dirSub(view), lead = { GlassGlyph("file-text", if (warn) Aioa.colors.warning else Aioa.colors.textSecondary) }, end = { MetaChevron() }, onClick = onOpen)
    }
}

/** 子页: 生效内容, 最近变更与影响, 谁装了哪一版, 修订历史, 编辑。 */
@Composable
internal fun SharedContextPage(model: ChatModel, group: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var view by remember(group) { mutableStateOf<JSONObject?>(null) }
    var err by remember(group) { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(group, tick) { runCatching { contextCall(context, group) }.onSuccess { view = it; err = null }.onFailure { err = it.message } }
    GiPage("共享上下文", model.groups.directory.title(group), onBack, right = "refresh-cw", onRight = { tick++ }) {
        Point(POINT_INFO_CONTEXT) {
            val v = view
            when {
                v == null && err != null -> GiNote(err ?: "", Aioa.colors.danger)
                v == null -> GiNote("正在读取...")
                else -> ContextBody(v) { level, text, reason ->
                    scope.launch {
                        runCatching { contextCall(context, group, "PUT", JSONObject().put("level", level).put("text", text).put("reason", reason)) }
                            .onSuccess { r ->
                                kitToast(if (r.optBoolean("changed")) "已存新版, 群里的 Agent 下一轮重载" else "没有变化, 没写新版")
                                r.optJSONObject("view")?.let { view = it }
                            }
                            .onFailure { kitToast("没存成: ${it.message}", error = true) }
                    }
                }
            }
        }
    }
}

@Composable
private fun ContextBody(v: JSONObject, onSave: (String, String, String) -> Unit) {
    val c = Aioa.colors
    val impact = v.optJSONObject("impact") ?: JSONObject()
    val layers = v.optJSONArray("layers").objs()
    GiNote("$CONTEXT_DIR_TITLE" + "SKILL.md · 纯 Markdown, 拷走照样能用 · 层: " + layers.joinToString(" > ") { "${lvl(it.optString("level"))} v${it.optInt("rev")}" })
    GiSection("重载") {
        KitRow("生效版本", status = if (v.optString("sha").isEmpty()) "空" else "v${v.optInt("rev")}")
        KitRow("群里的 Agent", status = "${impact.optInt("agents")}")
        KitRow("已重载", status = "${impact.optInt("acked")}", statusColor = c.success)
        KitRow("待重载", status = "${impact.optInt("behind")}", statusColor = if (impact.optInt("behind") > 0) c.warning else null)
    }
    val sections = v.optJSONArray("sections").objs()
    GiSection("生效内容", sections.size) {
        if (sections.isEmpty()) GiNote("还没有共享上下文, 在下面写第一版")
        sections.forEach { s ->
            val blocked = s.optJSONArray("blocked").strs()
            val sub = "来自${lvl(s.optString("level"))}层 v${s.optInt("rev")}" + (if (s.optBoolean("locked")) " · 锁定, 下层只读" else "") + (if (blocked.isNotEmpty()) " · ${blocked.joinToString(" ") { lvl(it) }}层想改被挡" else "")
            KitRow(s.optString("key").ifEmpty { "导语" }, sub)
        }
        if (sections.isNotEmpty()) Text(v.optString("text"), c.text, 13, Modifier.fillMaxWidth().padding(16.dp), maxLines = 400)
    }
    v.optJSONObject("last")?.let { last ->
        val lines = last.optJSONObject("lines") ?: JSONObject()
        GiSection("最近变更与影响") {
            KitRow(last.optString("reason"), "${lvl(last.optString("level"))}层 第 ${last.optInt("rev")} 版 · ${last.optJSONObject("by")?.optString("name").orEmpty()} · ${WHEN.format(Date(last.optLong("at")))}", subLines = 2)
            lines.optJSONArray("added").strs().forEach { Text("+ $it", c.success, 12, Modifier.padding(horizontal = 16.dp), maxLines = 3) }
            lines.optJSONArray("removed").strs().forEach { Text("- $it", c.danger, 12, Modifier.padding(horizontal = 16.dp), maxLines = 3) }
            GiNote("影响: 本群 ${impact.optInt("agents")} 个 Agent, ${impact.optInt("behind")} 个下一轮装载时会收到这些增删行")
        }
    }
    val acks = v.optJSONArray("acks").objs()
    GiSection("谁装了哪一版", acks.size) {
        if (acks.isEmpty()) GiNote("还没有 Agent 装载过; Agent 运行 hxaioa ctx context ${v.optString("room")} 装载并自动回执")
        acks.forEach { a ->
            val cur = a.optBoolean("current")
            KitRow(a.optString("name"), "v${a.optInt("rev")} · ${MODE[a.optString("mode")] ?: a.optString("mode")} · ${WHEN.format(Date(a.optLong("at")))}", status = if (cur) "已是最新" else "落后, 待重载", statusColor = if (cur) c.success else c.warning)
        }
    }
    val history = v.optJSONArray("history").objs()
    GiSection("修订历史", history.size) {
        if (history.isEmpty()) GiNote("还没有修订")
        history.forEach { r -> KitRow(r.optString("reason"), "${lvl(r.optString("level"))}层 第 ${r.optInt("rev")} 版 · ${r.optJSONObject("by")?.optString("name").orEmpty()} · +${r.optInt("added")} -${r.optInt("removed")} · ${WHEN.format(Date(r.optLong("at")))}") }
    }
    ContextEditor(layers.filter { it.optBoolean("editable") }, onSave)
}

@Composable
private fun ContextEditor(mine: List<JSONObject>, onSave: (String, String, String) -> Unit) {
    val layer = mine.firstOrNull { it.optString("level") == "room" } ?: mine.firstOrNull()
    GiSection("编辑") {
        if (layer == null) {
            GiNote("你不能改这里的任何一层")
            return@GiSection
        }
        val level = layer.optString("level")
        var text by remember(layer.optInt("rev"), level) { mutableStateOf(layer.optString("text")) }
        var reason by remember(layer.optInt("rev"), level) { mutableStateOf("") }
        Field(text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), label = "${lvl(level)}层 SKILL.md", singleLine = false)
        GiNote("用 \"## 标题\" 分节; 标题带 (锁定) 的节下层只读。保存后群里的 Agent 装载时只拿增删行。")
        Field(reason, { reason = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), label = "改动理由", placeholder = "写一句为什么改, 会记进修订历史")
        HxButton("保存新版", { onSave(level, text, reason.trim()) }, size = HxButtonSize.Sm, icon = "check", enabled = reason.isNotBlank(), modifier = Modifier.padding(16.dp))
    }
}
