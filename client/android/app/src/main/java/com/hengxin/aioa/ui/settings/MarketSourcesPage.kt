package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val PATH = "api/v1/plugin-sources"
private const val PATH_REFRESH = "api/v1/plugin-sources-refresh"
private const val BODY_SP = 13

data class MarketSource(
    val id: String, val name: String, val link: String, val official: Boolean,
    val at: Long, val count: Int, val error: String?, val skipped: List<String>,
    // 私有仓库: 用主人的 GitHub 授权读取; 放行后每个账号自己启用 (#200)
    val private: Boolean = false,
    // 整源信任 (#203, 只下发给主人): 开着, 含大版本
    val trust: Boolean = false,
    val trustMajor: Boolean = false,
)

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
        )
    }
}

private suspend fun call(context: Context, method: String, path: List<String>, body: JSONObject? = null) =
    withContext(Dispatchers.IO) { Api.call(context, method, path, body) }

private fun time(ts: Long) = SimpleDateFormat("MM-dd HH:mm", Locale.ROOT).format(Date(ts))

/** 市场源 (管理员): 官方源固定在最前, 可以加别的 GitHub 仓库, 移除, 手动刷新。 */
@Composable
fun MarketSourcesPage(onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var list by remember { mutableStateOf<List<MarketSource>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var link by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun run(block: suspend () -> com.hengxin.aioa.net.ApiReply) {
        busy = true
        error = null
        scope.launch {
            val r = block()
            if (r.error != null) error = r.error
            call(context, "GET", listOf(PATH)).body?.let { list = parse(it) }
            busy = false
        }
    }
    LaunchedEffect(Unit) { val r = call(context, "GET", listOf(PATH)); list = parse(r.body); error = r.error }
    SettingsPageFrame("市场源", onBack) {
        Paragraph("填 GitHub 仓库首页或目录链接 (仓库根目录或 plugins/ 下有 index.json)。私有仓库由主人添加, 用主人的 GitHub 授权读取; 里面的插件主人放行后, 每个账号自己启用, 自己配置, 数据归自己。索引每 30 分钟最多拉一次, 介绍与提示词按版本缓存, 不常用时几乎不产生请求。", c.textSecondary, BODY_SP)
        error?.let { SettingsGroup { NoteRow(it, c.danger) } }
        SettingsGroup("添加") {
            InputRow("链接", link, "https://github.com/用户/仓库") { link = it }
            RowDivider(false)
            ActionRow(if (busy) "处理中..." else "添加", "plus", enabled = !busy && link.isNotBlank()) {
                run { call(context, "POST", listOf(PATH), JSONObject().put("link", link.trim())).also { if (it.error == null) link = "" } }
            }
        }
        list?.forEach { s ->
            val state = when {
                s.error != null -> "拉取失败: ${s.error}"
                s.at > 0 -> "${s.count} 个插件 · ${time(s.at)} 拉取"
                else -> "还没拉取"
            }
            val tag = when { s.official -> " (官方)"; s.private -> " (私有)"; else -> "" }
            SettingsGroup(s.name + tag, s.skipped.takeIf { it.isNotEmpty() }?.let { "跳过: ${it.joinToString("; ")}" }) {
                NoteRow(s.link, c.textSecondary)
                RowDivider(false)
                NoteRow(state, if (s.error != null) c.danger else null)
                if (s.private) SourceTrustRows(s, !busy) { on, major ->
                    busy = true
                    scope.launch {
                        PluginApi(context).setSourceTrust(s.id, on, major).onFailure { error = it.message }
                        call(context, "GET", listOf(PATH)).body?.let { list = parse(it) }
                        busy = false
                    }
                }
                if (!s.official) {
                    RowDivider(false)
                    ActionRow("移除", "trash-2", danger = true, enabled = !busy) { run { call(context, "DELETE", listOf(PATH, s.id)) } }
                }
            }
        }
        SettingsGroup {
            ActionRow("立即刷新全部", "refresh-cw", enabled = !busy) { run { call(context, "POST", listOf(PATH_REFRESH), JSONObject()) } }
        }
    }
}

/** 整源信任 (#203, 只有主人, 只给私有源): 该源已放行的插件都按始终信任处理, 护栏与单个插件完全一样。 */
@Composable
private fun SourceTrustRows(s: MarketSource, enabled: Boolean, onSet: (Boolean, Boolean) -> Unit) {
    RowDivider(false)
    SwitchRow("信任此源全部插件", s.trust, "这个源里已放行的插件出新版时自动放行。新版要新权限, 新依赖服务, 新监听事件, 新接管扩展点, 或新带服务端代码 / Agent 时照样拦下并通知; 新上架的插件第一次仍要手动放行。") { on -> if (enabled) onSet(on, s.trustMajor) }
    if (s.trust) {
        RowDivider(false)
        SwitchRow("含大版本", s.trustMajor, "主版本号变了也自动放行。") { on -> if (enabled) onSet(true, on) }
    }
}
