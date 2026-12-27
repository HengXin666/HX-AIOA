package com.hengxin.aioa.ui.groupinfo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Point
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 共享上下文 (#2127, 与 Web client/web/src/ui/chat/info/context.tsx 同一接口同一口径): 群文件顶部置顶 "共享上下文/",
// 这里取数与保存 (接口 GET/PUT api/v1/chats/{群}/context), 画法在 app/src/pages 的 SharedContextView.kt (截图测试同一份)
private const val POINT_INFO_CONTEXT = "ui.chat.info.context"
private const val SEG_CHATS = "chats"
private const val SEG_CONTEXT = "context"

private suspend fun contextCall(context: android.content.Context, group: String, method: String = "GET", body: JSONObject? = null): JSONObject = withContext(Dispatchers.IO) {
    val r = Api.call(context, method, listOf(ApiPaths.API_V1, SEG_CHATS, group, SEG_CONTEXT), body)
    if (r.error != null) error(r.error) else r.body ?: JSONObject()
}

/** 群文件页顶部置顶的 共享上下文/ 目录行, 点开进子页。 */
@Composable
internal fun ContextDirEntry(group: String, onOpen: () -> Unit) {
    val context = LocalContext.current
    var view by remember(group) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(group) { view = runCatching { contextCall(context, group) }.getOrNull() }
    ContextDirRowView(view, onOpen)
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
