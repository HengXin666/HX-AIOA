package com.hengxin.aioa.ui.hxoa

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.HomeRow
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * 关联 home 库的一行 (云 Agent 的本机工作区用, 对照 Web cloudagent/HxoaHome.tsx): 版本不够时说明怎么升;
 * 被人当 home 库时说明是谁; 否则点开在下方挑一个, 不关联, 或在同级目录新建一个并关联 (只有一个工作区时也能配)。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun HomePickRow(api: HxoaApi, conn: String, ws: HxoaWs, all: List<HxoaWs>, server: String, onChanged: () -> Unit, divider: Boolean = false) {
    if (!hxoaAtLeast(server, HXOA_HOME_SINCE)) {
        HomeRow("关联 home 库", "需要 hxoa $HXOA_HOME_SINCE+, 在 hxoa 面板一键升级后可用", divider = divider, subLines = 2)
        return
    }
    val h = homeChoices(all, ws.id, server)
    if (h.usedBy.isNotEmpty() || isHomeLib(ws, all)) {
        val sub = if (h.usedBy.isNotEmpty()) "${h.usedBy.joinToString(", ") { it.name }} 的连接在这里自动配了同名令牌" else "已登记为 home 库, 还没有项目关联它"
        HomeRow("这是 home 库", sub, divider = divider, subLines = 2)
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var making by remember { mutableStateOf(false) }
    fun pick(home: String) {
        open = false
        if (busy || home == (ws.home ?: "")) return
        busy = true
        scope.launch {
            runCatching { api.patchWorkspace(conn, ws.id, JSONObject().put("home", home)) }
                .onSuccess { Toast.makeText(context, if (home.isEmpty()) "已取消关联" else "已关联 home 库", Toast.LENGTH_SHORT).show(); onChanged() }
                .onFailure { Toast.makeText(context, it.message ?: "失败", Toast.LENGTH_SHORT).show() }
            busy = false
        }
    }
    val current = all.firstOrNull { it.id == ws.home }?.name
    val chips: @Composable ColumnScope.() -> Unit = {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("不关联", ws.home == null) { pick("") }
            h.choices.forEach { w -> Chip(w.name, w.id == ws.home) { pick(w.id) } }
            if (ws.home == null) Chip("+ 新建 home 库", false) { open = false; making = true }
        }
    }
    HomeRow("关联 home 库", current ?: "不关联; 关联后连接提示同时带上 home 库登录", trail = if (current != null) "已关联" else "", divider = divider, subLines = 2,
        onClick = { if (!busy) open = !open }, extra = if (open) chips else null)
    if (making) InputDialog("新建 home 库", homeDefault(ws), "建在 ${parentDir(ws.path)} 下, 已有同名文件夹就直接用", { making = false }, valid = ::homeNameOk) { name ->
        runCatching { api.newHome(conn, ws.id, name) }.map { making = false; onChanged(); null }.getOrElse { it.message ?: "失败" }
    }
}
