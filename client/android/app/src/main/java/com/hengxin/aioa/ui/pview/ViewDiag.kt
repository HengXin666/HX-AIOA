package com.hengxin.aioa.ui.pview

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTextSize
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.settings.PluginEvents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 插件界面诊断 (#214, protocol ViewDiag): 宿主最近一次校验错误与手搓告警 (服务端只在内存记, 只给主账号), 给插件作者看; 干净时不显示

/** 一个界面的诊断: 错误 (界面没画出来的原因) 与写法告警。 */
data class ViewDiagEntry(val view: String, val at: Long, val errors: List<String>, val lint: List<String>)

object ViewDiagJson {
    private fun strings(a: JSONArray?): List<String> = a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).ifEmpty { null } } }.orEmpty()

    /** GET plugin-view-diag/{插件} 的回包; 没有错误也没有告警的项丢掉。 */
    fun parse(o: JSONObject): List<ViewDiagEntry> {
        val a = o.optJSONArray("items") ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
            .map { ViewDiagEntry(it.optString("view"), it.optLong("at"), strings(it.optJSONArray("errors")), strings(it.optJSONArray("lint"))) }
            .filter { it.errors.isNotEmpty() || it.lint.isNotEmpty() }
    }

    /** 折叠段摘要, 与 Web 一致。 */
    fun summary(items: List<ViewDiagEntry>): String = "${items.sumOf { it.errors.size }} 处错误, ${items.sumOf { it.lint.size }} 处写法告警 (见 docs/api/plugin-ui.md)"
}

/** 插件详情页的 "界面诊断" 折叠段: 只给主账号, 有内容才显示; 错误 danger 色, 告警次要色。 */
@Composable
fun ViewDiagFold(plugin: String) {
    val context = LocalContext.current.applicationContext
    val owner = remember { Auth.load(context)?.role == ROLE_OWNER }
    if (!owner) return
    val rev by PluginEvents.rev.collectAsState()
    var items by remember(plugin) { mutableStateOf<List<ViewDiagEntry>>(emptyList()) }
    LaunchedEffect(plugin, rev) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(Constants.PLUGIN_VIEW_DIAG_API, plugin)) }
        items = r.body?.let { runCatching { ViewDiagJson.parse(it) }.getOrNull() }.orEmpty()
    }
    if (items.isEmpty()) return
    val c = Aioa.colors
    KitFold("界面诊断", ViewDiagJson.summary(items)) {
        items.forEach { i ->
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                KitText(i.view, size = KitTextSize.S)
                i.errors.forEach { KitText(it, size = KitTextSize.S, color = c.danger) }
                i.lint.forEach { KitText(it, size = KitTextSize.S, color = c.textSecondary) }
            }
        }
    }
}
