package com.hengxin.aioa.ui.settings

import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.KitMenuBox
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal const val PATH_SOURCES = "api/v1/plugin-sources"
internal const val PATH_IMPORTS = "api/v1/plugin-imports"
private const val PATH_REFRESH = "api/v1/plugin-sources-refresh"
private const val BODY_SP = 13
private const val REMOVE = "移除"

/** 管理员导入的单个插件 (#118): 本地导入源里一行一个, 只留当前版本。 */
data class ImportedPlugin(val id: String, val name: String, val version: String, val at: Long, val link: String)

data class MarketSource(
    val id: String, val name: String, val link: String, val official: Boolean,
    val at: Long, val count: Int, val error: String?, val skipped: List<String>,
    // 私有仓库: 用主人的 GitHub 授权读取; 放行后每个账号自己启用 (#200)
    val private: Boolean = false,
    // 整源信任 (#203, 只下发给主人): 开着, 含大版本
    val trust: Boolean = false,
    val trustMajor: Boolean = false,
    // 本地导入源 (#118): 不能整源移除, 内容是 imports
    val local: Boolean = false,
    val imports: List<ImportedPlugin> = emptyList(),
)

private fun parseImports(o: JSONObject): List<ImportedPlugin> {
    val arr = o.optJSONArray("imports") ?: return emptyList()
    return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map { p ->
        ImportedPlugin(p.optString("id"), p.optString("name"), p.optString("version"), p.optLong("at"), p.optString("link"))
    }
}

private fun parse(b: JSONObject?): List<MarketSource> {
    val arr = b?.optJSONArray("sources") ?: return emptyList()
    return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map { o ->
        val sk = o.optJSONArray("skipped")
        MarketSource(
            o.optString("id"), o.optString("name"), o.optString("link"), o.optBoolean("official"),
            o.optLong("at"), o.optInt("count"), o.optString("error").ifEmpty { null },
            (0 until (sk?.length() ?: 0)).mapNotNull { sk?.optString(it) },
            o.optBoolean("private"),
            o.optJSONObject("trust") != null,
            o.optJSONObject("trust")?.optBoolean("major") == true,
            o.optBoolean("local"),
            parseImports(o),
        )
    }
}

private suspend fun call(context: Context, method: String, path: List<String>, body: JSONObject? = null) =
    withContext(Dispatchers.IO) { Api.call(context, method, path, body) }

private fun time(ts: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.ROOT).format(Date(ts))

private fun stateOf(s: MarketSource) = when {
    s.error != null -> s.error
    s.at > 0 -> "${s.count} 个插件 · ${time(s.at)} 拉取" + if (s.skipped.isEmpty()) "" else " · 跳过 ${s.skipped.joinToString("; ")}"
    else -> "还没拉取"
}

private enum class Trust(val label: String, val hint: String) {
    OFF("不信任", "新版逐个手动放行"),
    ON("信任, 不含大版本", "已放行插件的新版自动放行, 提权照样拦下"),
    MAJOR("信任, 含大版本", "主版本号变了也自动放行"),
}

private sealed interface Drop {
    val title: String
    data class Source(val s: MarketSource) : Drop { override val title get() = "移除市场源 ${s.name}?" }
    data class Import(val p: ImportedPlugin) : Drop { override val title get() = "移除导入的 ${p.name}?" }
}

/** 市场源 (管理员): 官方源在最前; 组标题的 + 开一个对话框, 菜单选加市场源或导入单个插件 (#118); 行上 ⋯ 移除, 带确认。 */
@Composable
fun MarketSourcesPage(onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var list by remember { mutableStateOf<List<MarketSource>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf<AddKind?>(null) }
    var dropping by remember { mutableStateOf<Drop?>(null) }
    suspend fun reload() { call(context, "GET", listOf(PATH_SOURCES)).body?.let { list = parse(it) } }
    fun run(block: suspend () -> ApiReply) {
        busy = true
        error = null
        scope.launch {
            val r = block()
            if (r.error != null) error = r.error
            reload()
            busy = false
        }
    }
    // 第一次取: 失败时列表留空 (null), 页面出 KitError + 重试
    suspend fun first() { val r = call(context, "GET", listOf(PATH_SOURCES)); if (r.error != null) error = r.error else list = parse(r.body) }
    LaunchedEffect(Unit) { first() }
    val sources = list.orEmpty().filter { !it.local }
    val imports = list.orEmpty().firstOrNull { it.local }?.imports.orEmpty()
    // #925 安卓片 A4 (对齐 Web 来源页与 hxoa 面板): 立即刷新全部在顶栏右侧, 说明收短; 拉取失败是行上的标签, 次行原因原样
    val refresh = PageAction("立即刷新全部", "refresh-cw", active = busy, enabled = !busy && list != null) { run { call(context, "POST", listOf(PATH_REFRESH), JSONObject()) } }
    SettingsPageFrame("市场源", onBack, action = refresh) {
        Paragraph("市场源填 GitHub 仓库或目录链接 (根目录或 plugins/ 下有 index.json), 不想建源时可以导入单个插件。第三方与导入的插件都要逐个放行, 不能用官方命名空间, 不能带服务端代码。", c.textSecondary, BODY_SP)
        // #925 安卓片 A2: 列表还没取到就失败是 KitError + 重试, 取的时候是骨架; 已有列表后的失败仍是一行
        if (list == null) {
            val err = error
            if (err == null) KitLoading()
            else SettingsGroup { KitError(err, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), title = "市场源没取到", onRetry = { error = null; scope.launch { first() } }) }
            return@SettingsPageFrame
        }
        error?.let { SettingsGroup { NoteRow(it, c.danger) } }
        SettingsGroup("市场源", action = { TopBarSquare("plus", { adding = AddKind.SOURCE }, label = "添加市场源") }) {
            sources.forEach { s ->
                val tag = when { s.error != null -> "拉取失败"; s.official -> "官方"; s.private -> "私有"; else -> "" }
                RowWithMenu(
                    s.name, stateOf(s), tag, if (s.official) "shield-check" else "globe",
                    statusColor = if (s.error != null) c.danger else null, enabled = !s.official && !busy,
                ) { listOf(KitMenuItem(REMOVE, "trash-2", danger = true) { dropping = Drop.Source(s) }) }
                if (s.private) {
                    val cur = when { !s.trust -> Trust.OFF; s.trustMajor -> Trust.MAJOR; else -> Trust.ON }
                    MenuRow("信任此源全部插件", cur.label, meta = "出新版时自动放行; 要新权限, 新服务, 新 Agent 时照样拦下通知你", enabled = !busy) { close ->
                        Trust.entries.forEach { t ->
                            CheckItem(t.label, t == cur, {
                                close()
                                if (t != cur) {
                                    busy = true
                                    scope.launch {
                                        PluginApi(context).setSourceTrust(s.id, t != Trust.OFF, t == Trust.MAJOR).onFailure { error = it.message }
                                        reload()
                                        busy = false
                                    }
                                }
                            }, hint = t.hint)
                        }
                    }
                }
            }
        }
        SettingsGroup("本地导入", action = { TopBarSquare("plus", { adding = AddKind.LINK }, label = "导入插件") }) {
            if (imports.isEmpty()) KitQuiet("还没有导入的插件", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), icon = "puzzle")
            imports.forEach { p ->
                RowWithMenu(p.name, "${p.id} · ${time(p.at)} 导入", p.version, "puzzle", enabled = !busy) {
                    listOf(KitMenuItem(REMOVE, "trash-2", danger = true) { dropping = Drop.Import(p) })
                }
            }
        }
        adding?.let { kind -> MarketAddDialog(kind, { adding = null }) { scope.launch { reload() } } }
        KitConfirm(
            dropping != null, dropping?.title.orEmpty(),
            onConfirm = {
                val r = when (val d = dropping) {
                    is Drop.Source -> call(context, "DELETE", listOf(PATH_SOURCES, d.s.id))
                    is Drop.Import -> call(context, "DELETE", listOf(PATH_IMPORTS, d.p.id))
                    null -> null
                }
                r?.error?.let { throw IllegalStateException(it) }
                reload()
            },
            onDismiss = { dropping = null },
            description = "它的插件从市场里消失; 已放行的保留放行时的快照, 可以撤销或卸载。",
            action = REMOVE, danger = true,
        )
    }
}

/** 一行 (玻璃图标, 名称, 次行状态, 右侧标签, 失败时标签危险色) + 行尾 ⋯ 菜单; enabled 为假时不可点, 不画 ⋯。 */
@Composable
private fun RowWithMenu(
    title: String, meta: String, status: String, icon: String,
    statusColor: Color? = null, enabled: Boolean = true,
    menu: () -> List<KitMenuItem>,
) {
    val end: (@Composable () -> Unit)? = if (enabled) ({ Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }) else null
    KitMenuBox(menu, alignEnd = true) { open ->
        val click: (() -> Unit)? = if (enabled) open else null
        // 拉取失败时右侧状态 "拉取失败" 用危险色 (#925 A4), 次行是原因原样
        KitRow(title, meta, status = status, statusColor = statusColor, lead = { GlassGlyph(icon) }, end = end, onClick = click)
    }
}
