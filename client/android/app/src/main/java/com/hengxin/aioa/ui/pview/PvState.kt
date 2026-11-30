package com.hengxin.aioa.ui.pview

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PluginViewBody
import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvHost
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 数据变化后等一下再重取: 采集一轮会连着写好几个集合
private const val DATA_DEBOUNCE_MS = 600L
private const val SEC_MS = 1000L
private val LOCAL_FMT = mapOf("clock" to "HH:mm:ss", "date" to "M-d", "datetime" to "M-d HH:mm")

data class PvSlot(val view: PluginView? = null, val error: String? = null, val note: String? = null)

/**
 * 插件界面 (#209) 的数据: 每个 (插件, 界面) 一份; 界面写了 refresh.data 就在本插件数据变化 (pdata_sync) 后重取;
 * 动作回包的界面直接换上 (没写 refresh 的编辑表单不会被刷新冲掉)。
 */
class PluginViews(private val context: Context, private val scope: CoroutineScope) {
    val slots = mutableStateMapOf<String, PvSlot>()
    private val pending = HashMap<String, Job>()

    private fun key(plugin: String, view: String) = "$plugin\n$view"
    private fun parts(key: String) = key.split("\n").let { it[0] to it[1] }

    fun ensure(plugin: String, view: String) {
        if (key(plugin, view) !in slots) load(plugin, view)
    }

    fun load(plugin: String, view: String) {
        val k = key(plugin, view)
        scope.launch(Dispatchers.IO) {
            val r = Api.call(context, "GET", listOf(Constants.PLUGIN_VIEW_API, plugin, view))
            val v = r.body?.let { runCatching { PvJson.view(it) }.getOrNull() }
            withContext(Dispatchers.Main) {
                val cur = slots[k] ?: PvSlot()
                slots[k] = if (v != null) cur.copy(view = v, error = null) else cur.copy(error = r.error ?: "界面解析失败")
            }
        }
    }

    fun act(plugin: String, view: String, a: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
        val k = key(plugin, view)
        scope.launch(Dispatchers.IO) {
            val r = Api.call(context, "POST", listOf(Constants.PLUGIN_VIEW_API, plugin, view), PvJson.actBody(a, form))
            val v = r.body?.optJSONObject("view")?.let { runCatching { PvJson.view(it) }.getOrNull() }
            withContext(Dispatchers.Main) {
                val cur = slots[k] ?: PvSlot()
                slots[k] = cur.copy(view = v ?: cur.view, note = r.error ?: r.body?.optString("toast")?.ifEmpty { null })
                done(r.error == null)
            }
        }
    }

    fun onFrame(frame: ServerFrame): Boolean {
        if (frame !is ServerFrame.PDataSync || frame.owner != null) return false
        for (k in slots.keys.toList()) {
            val (plugin, view) = parts(k)
            if (plugin != frame.plugin || slots[k]?.view?.refreshData != true) continue
            pending[k]?.cancel()
            pending[k] = scope.launch { delay(DATA_DEBOUNCE_MS); load(plugin, view) }
        }
        return false
    }

    /** 重连后补取 (断线期间的 pdata_sync 收不到)。 */
    fun onOnline() = slots.keys.toList().forEach { k -> parts(k).let { (p, v) -> load(p, v) } }

    fun dismiss(plugin: String, view: String) {
        val k = key(plugin, view)
        slots[k]?.let { slots[k] = it.copy(note = null) }
    }
}

private fun openUrl(context: Context, url: String) = runCatching {
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

/** 工作台组件 plugin_view: 取界面, 交给共享组件库通用渲染; 链接交给系统 (装了商城 App 的直接打开)。 */
@Composable
fun PluginViewItem(views: PluginViews, plugin: String, view: String) {
    val context = LocalContext.current
    LaunchedEffect(plugin, view) { views.ensure(plugin, view) }
    val slot = views.slots["$plugin\n$view"]
    val every = slot?.view?.everySec
    if (every != null) LaunchedEffect(plugin, view, every) { while (true) { delay(every * SEC_MS); views.load(plugin, view) } }
    val host = remember(plugin, view) {
        object : PvHost {
            override fun now() = System.currentTimeMillis()
            override fun local(ts: Long, fmt: String): String = SimpleDateFormat(LOCAL_FMT[fmt] ?: LOCAL_FMT.getValue("datetime"), Locale.ROOT).format(Date(ts))
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = views.act(plugin, view, action, form, done)
            override fun open(url: String) { openUrl(context, url) }
        }
    }
    val v = slot?.view ?: return StateBody(slot?.error?.let { CardState.Error(it) } ?: CardState.Loading, onRetry = { views.load(plugin, view) }) {}
    slot.note?.let { com.hengxin.aioa.ui.ErrorNote(it, onDismiss = { views.dismiss(plugin, view) }) }
    PluginViewBody(v, host)
}
