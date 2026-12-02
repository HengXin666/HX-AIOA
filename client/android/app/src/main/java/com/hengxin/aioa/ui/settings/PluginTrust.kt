package com.hengxin.aioa.ui.settings

import androidx.compose.runtime.Composable
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val TRUST_RESULT = mapOf("allowed" to "已自动放行", "blocked" to "没有自动放行", "failed" to "自动放行失败")
private const val TRUST_TIME = "M-d HH:mm"

/** 自动放行审计的一行: 时间, 版本变化, 结果, 原因。 */
internal fun trustLine(e: JSONObject): String {
    val time = SimpleDateFormat(TRUST_TIME, Locale.CHINA).format(Date(e.optLong("at")))
    val result = e.optString("result")
    val why = e.optString("why").ifEmpty { null }
    return "$time v${e.optString("from")} → v${e.optString("to")} ${TRUST_RESULT[result] ?: result}" + (why?.let { ": $it" } ?: "")
}

/** 始终信任 (#202, 对照 Web Trust.tsx): 只有主人看得到; onSet(开关, 含大版本)。 */
@Composable
fun TrustGroup(d: PluginDetail, enabled: Boolean, onSet: (Boolean, Boolean) -> Unit) {
    if (!d.trustable) return
    val third = if (d.entry.sourceName != null) " 这是第三方源的插件, 信任它等于信任作者以后的改动。" else ""
    SettingsGroup("始终信任", "市场出新版时自动放行。新版要新权限, 新依赖服务, 新监听事件, 新接管扩展点, 或新带服务端代码 / Agent 时不会自动放行, 会发通知等你手动看。$third") {
        // 由私有源整源信任带上的 (#203): 这里关不掉, 要去市场源页关整源
        val via = d.trustVia != null
        SwitchRow("新版自动放行", d.trust, if (via) "随私有源整源信任, 要关请到 \"市场源\" 关掉 \"信任此源全部插件\"。" else null) { on -> if (enabled && !via) onSet(on, d.trustMajor) }
        if (d.trust) {
            RowDivider(false)
            SwitchRow("含大版本", d.trustMajor, "主版本号变了也自动放行; 关着时大版本要手动放行。") { on -> if (enabled && !via) onSet(true, on) }
        }
        d.trustLog.forEach {
            RowDivider(false)
            NoteRow(it)
        }
    }
}
