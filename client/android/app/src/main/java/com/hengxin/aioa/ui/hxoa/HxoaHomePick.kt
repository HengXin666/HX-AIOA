package com.hengxin.aioa.ui.hxoa

import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.kitToast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitNameDialog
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
        KitRow("关联 home 库", "需要 hxoa $HXOA_HOME_SINCE+, 在 hxoa 面板一键升级后可用", subLines = 2)
        return
    }
    val h = homeChoices(all, ws.id, server)
    if (h.usedBy.isNotEmpty() || isHomeLib(ws, all)) {
        val sub = if (h.usedBy.isNotEmpty()) "${h.usedBy.joinToString(", ") { it.name }} 的连接在这里自动配了同名令牌" else "已登记为 home 库, 还没有项目关联它"
        KitRow("这是 home 库", sub, subLines = 2)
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
                .onSuccess { kitToast(if (home.isEmpty()) "已取消关联" else "已关联 home 库"); onChanged() }
                .onFailure { kitToast(it.message ?: "失败") }
            busy = false
        }
    }
    val current = all.firstOrNull { it.id == ws.home }?.name
    val chips: @Composable ColumnScope.() -> Unit = {
        KitChips(h.choices, { it.id == ws.home }, { it.name }, { pick(it.id) }, all = "不关联", allOn = ws.home == null, onAll = { pick("") }, wrap = true)
        if (ws.home == null) HxButton("新建 home 库", { open = false; making = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "plus")
    }
    KitRow("关联 home 库", current ?: "不关联; 关联后连接提示同时带上 home 库登录", status = if (current != null) "已关联" else "", subLines = 2,
        onClick = { if (!busy) open = !open }, below = if (open) chips else null)
    KitNameDialog(making, "新建 home 库", { name -> api.newHome(conn, ws.id, name); onChanged() }, { making = false },
        validate = { if (homeNameOk(it)) null else "文件夹名 1 到 40 个字, 不能含 / 或 \\, 也不能是 . 或 .." },
        description = "建在 ${parentDir(ws.path)} 下, 已有同名文件夹就直接用", initial = homeDefault(ws))
}
