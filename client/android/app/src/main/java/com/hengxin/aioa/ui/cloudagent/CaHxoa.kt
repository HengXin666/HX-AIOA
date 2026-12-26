package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.hxoa.HXOA_LOAD_FAIL
import com.hengxin.aioa.ui.hxoa.HXOA_PATH
import com.hengxin.aioa.ui.hxoa.HxoaAgentWs
import com.hengxin.aioa.ui.hxoa.HxoaAgentWsRead
import com.hengxin.aioa.ui.hxoa.HxoaCand
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaGrantBody
import com.hengxin.aioa.ui.hxoa.HxoaGrantText
import com.hengxin.aioa.ui.hxoa.HxoaGrantView
import com.hengxin.aioa.ui.hxoa.copyText
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.hxui.Sheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 与 hxoa 联动 (#749 切片 2, 对照 Web HxoaLink.tsx): 对话页 + 号托盘的 "工作区" 打开底部浮层, 给这个账号接入的 Agent 勾选授权哪些逻辑工作区 (与映射取并集, 取消即收回),
// 再把 "用 hxaioa workspaces 取连接" 的引导放进输入框; 画法在 app/src/pages 的 ui/hxoa/HxoaSheetView.kt (截图测试共编, #630), 这里只管状态与网络
private const val AGENT_WS = "agent-ws"
// hxoa 插件 (机器顺序在它的管理页调整): 跳转带上管理页的挂载 id (#1357), 同 Web HxoaLink 的 HXOA_PAGE_MOUNT; 不带会落到插件的第一页
private const val HXOA_PLUGIN = "hengxin666.hxoa"
private const val HXOA_PAGE_MOUNT = "hengxin666.hxoa.page"

private fun <T> JSONArray?.map(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).map { f(getJSONObject(it)) }
private fun cand(o: JSONObject) = HxoaCand(o.optString("conn"), o.optString("host"), o.optString("ws"), o.optString("name"), o.optString("path"), o.optBoolean("online"))

/** GET / PUT /hxoa/agent-ws/{gateway}/{account} 的回包 (协议 HxoaAgentWsRead)。 */
internal fun parseAgentWs(b: JSONObject) = HxoaAgentWsRead(
    b.optJSONArray("grants").map { it.optString("id") },
    b.optJSONArray("order").map { if (it.optBoolean("online")) it.optString("name") else "${it.optString("name")} 离线" },
    b.optJSONArray("workspaces").map { w -> HxoaAgentWs(w.optString("key"), w.optString("name"), cand(w.optJSONObject("pick") ?: JSONObject()), w.optJSONArray("candidates").map(::cand), w.optBoolean("on"), w.optBoolean("mapped")) },
    b.optString("guide"),
)

/** 在线的 hxoa 接入; 插件没启用或都不在线时为空, 对话页的 + 号托盘就不出 "工作区"。 */
@Composable
internal fun rememberHxoaConns(): List<HxoaConn> {
    val context = LocalContext.current.applicationContext
    var conns by remember { mutableStateOf<List<HxoaConn>>(emptyList()) }
    LaunchedEffect(Unit) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH)) }
        conns = r.body?.let(::parseConns)?.filter { it.online }.orEmpty()
    }
    return conns
}

@Composable
internal fun HxoaSheet(gateway: String, accountId: String, agent: String, onClose: () -> Unit, onPrompt: (String) -> Unit) =
    HxoaSheetAt(listOf(HXOA_PATH, AGENT_WS, gateway, accountId), agent, onClose, onPrompt)

/** 按一把令牌补授 (#1692 #1726, 同 Web HxoaGrantSection): 群资料 Agent 管理弹层里颁发人打开; 不带引导 (Agent 自己 hxaioa workspaces 就取到)。 */
@Composable
fun HxoaGrantSheet(grantId: String, agent: String, onClose: () -> Unit) =
    HxoaSheetAt(listOf(ApiPaths.PATH_HXOA_GRANT_WS.substringBefore("/{"), grantId), agent, onClose, onPrompt = null)

@Composable
private fun HxoaSheetAt(segs: List<String>, agent: String, onClose: () -> Unit, onPrompt: ((String) -> Unit)?) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var view by remember { mutableStateOf(HxoaGrantView(agent)) }
    suspend fun call(method: String, body: JSONObject? = null): HxoaAgentWsRead {
        val r = withContext(Dispatchers.IO) { Api.call(context, method, segs, body) }
        val read = r.body?.takeIf { r.error == null }?.let(::parseAgentWs) ?: error(r.error ?: HXOA_LOAD_FAIL)
        return if (onPrompt == null) read.copy(guide = "") else read
    }
    suspend fun load() {
        view = runCatching { call("GET") }.fold({ view.copy(data = it, loadErr = null) }, { view.copy(data = null, loadErr = it.message) })
    }
    // 乐观勾选: 先改界面, 存失败回滚并说原因 (同 Web, feedback.md)
    fun toggle(w: HxoaAgentWs, on: Boolean) {
        val before = view.data ?: return
        val keys = before.workspaces.filter { if (it.key == w.key) on else it.on }.map { it.key }
        view = view.copy(data = before.copy(workspaces = before.workspaces.map { if (it.key == w.key) it.copy(on = on) else it }), busy = w.key)
        scope.launch {
            runCatching { call("PUT", JSONObject().put("keys", JSONArray(keys))) }
                .onSuccess { view = view.copy(data = it, busy = ""); toastOf(context, if (on) HxoaGrantText.granted(w.name) else HxoaGrantText.revoked(w.name)) }
                .onFailure { view = view.copy(data = before, busy = ""); toastOf(context, it.message) }
        }
    }
    LaunchedEffect(segs) { load() }
    Sheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            HxoaGrantBody(
                view,
                onRetry = { scope.launch { view = view.copy(loadErr = null); load() } },
                onToggle = ::toggle,
                onOrder = { onClose(); NavRouter.open(NavTarget.Plugin(HXOA_PLUGIN, listOf(HXOA_PAGE_MOUNT))) },
                onPrompt = onPrompt ?: {},
                write = { copyText(context, it) },
            )
        }
    }
}
