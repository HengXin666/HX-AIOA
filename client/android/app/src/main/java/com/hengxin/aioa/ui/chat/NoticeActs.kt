package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.link.NoticeCard
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.EventAction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val RESULT_SIZE_SP = 12

/**
 * 插件消息上的按钮 (#223): 与系统通知上的同一组, 点了直接调插件界面动作 (POST plugin-view/{插件}/{界面}),
 * 结果 (插件回的提示或错误) 显示在按钮下面一行。要先输入一句的按钮只在系统通知里有, 这里不画。
 */
@Composable
fun NoticeActs(raw: String) {
    val acts = remember(raw) { NoticeCard.parseActs(raw).filter { it.act != null && it.act.input == null } }
    if (acts.isEmpty()) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    Column(Modifier.padding(top = 4.dp)) {
        Row {
            acts.forEach { a ->
                HxButton(a.label, {
                    busy = true
                    scope.launch {
                        val text = withContext(Dispatchers.IO) { run(context, a) }
                        result = text
                        busy = false
                    }
                }, Modifier.padding(end = 6.dp), variant = variantOf(a.style), size = HxButtonSize.Sm, enabled = !busy)
            }
        }
        result?.let { Text(it, Aioa.colors.textSecondary, RESULT_SIZE_SP, Modifier.padding(top = 2.dp), maxLines = 2) }
    }
}

private fun variantOf(style: String?) = when (style) {
    "danger" -> HxButtonVariant.Destructive
    "primary" -> HxButtonVariant.Default
    else -> HxButtonVariant.Outline
}

private fun run(context: android.content.Context, a: EventAction): String {
    val act = a.act ?: return ""
    val body = JSONObject().put("call", a.id)
    act.args?.let { body.put("args", JSONObject(it)) }
    val r = Api.call(context, "POST", listOf(Constants.PLUGIN_VIEW_API, act.plugin, act.view), body)
    return r.error ?: r.body?.optString("toast")?.ifEmpty { null } ?: "${a.label}: 已完成"
}
