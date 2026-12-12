package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitOverlay
import com.hengxin.aioa.kit.kitToast
import kotlinx.coroutines.launch

// 接入管理 (新增先验证健康与令牌, 改名 (点名字或铅笔就地改, #535), 删除, 健康检查); 对照 Web Gateways.tsx
// 叠加层只用 KitOverlay (#626): 不借 AlertDialog 外壳; 画法在 app/src/pages 的 CaGatewaysView.kt (截图测试共编, #630), 这里只管状态与网络

@Composable
internal fun GatewaysDialog(api: CloudAgentApi, onDismiss: () -> Unit, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<CaGateway>?>(null) }
    var adding by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<CaGateway?>(null) }
    var dropping by remember { mutableStateOf<CaGateway?>(null) }
    val toast = { t: String -> kitToast(t) }
    suspend fun load() { list = runCatching { api.gateways(health = true) }.onFailure { toast(it.message ?: "加载失败") }.getOrDefault(emptyList()) }
    fun changed() { scope.launch { load() }; onChanged() }
    LaunchedEffect(Unit) { load() }
    KitOverlay(onDismiss) {
        GatewaysBody(
            GatewaysView(list, renaming?.id, adding),
            onRename = { g, v -> api.rename(g.id, v); changed() },
            onRenaming = { renaming = it },
            onHealth = { g -> scope.launch { runCatching { api.health(g.id) }.onSuccess { v -> toast(if (v != null) "${g.name} 连通 · $v" else "${g.name} 连不上") }.onFailure { toast(it.message ?: "") } } },
            onDrop = { dropping = it },
            onAdding = { adding = it },
            onAdd = { name, base, token -> runCatching { api.add(name, base, token) }.onSuccess { adding = false; changed() }.onFailure { toast(it.message ?: "接入失败") } },
            onDone = onDismiss,
        )
    }
    dropping?.let { g ->
        KitConfirm(
            true, caGatewayDropTitle(g.name), { api.remove(g.id); changed() }, { dropping = null },
            action = "删除", description = CA_GATEWAY_DROP_NOTE, danger = true,
        )
    }
}
