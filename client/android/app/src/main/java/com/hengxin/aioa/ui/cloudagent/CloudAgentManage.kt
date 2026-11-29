package com.hengxin.aioa.ui.cloudagent

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.ui.hxoa.HxoaApi
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaWs
import com.hengxin.aioa.ui.hxoa.HXOA_PATH
import com.hengxin.aioa.ui.hxoa.parseConns
import com.hengxin.aioa.ui.hxoa.parseState
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// 接入管理 (新增先验证健康与令牌, 改名, 删除, 健康检查) 与 hxoa 联动 (生成本机工作区连接提示); 对照 Web Gateways.tsx, HxoaLink.tsx
private const val NAME_MAX = 40
private const val LABEL_MAX = 32
private val LABEL_RE = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")
private const val LABEL_FALLBACK = "cloud-agent"
private const val LIST_MAX_DP = 360

@Composable
internal fun GatewaysDialog(api: CloudAgentApi, onDismiss: () -> Unit, onChanged: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<CaGateway>?>(null) }
    var adding by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<CaGateway?>(null) }
    var dropping by remember { mutableStateOf<CaGateway?>(null) }
    val toast = { t: String -> Toast.makeText(context, t, Toast.LENGTH_SHORT).show() }
    suspend fun load() { list = runCatching { api.gateways(health = true) }.onFailure { toast(it.message ?: "加载失败") }.getOrDefault(emptyList()) }
    fun changed() { scope.launch { load() }; onChanged() }
    LaunchedEffect(Unit) { load() }
    val c = Aioa.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("管理接入", c.text, 18) },
        text = {
            Column(Modifier.heightIn(max = LIST_MAX_DP.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("每条接入是一台云 Agent 服务的地址与访问令牌, 令牌加密存服务端, 不会再显示。", c.textSecondary, 12, maxLines = 3)
                if (list == null) Text("检查中", c.textSecondary, 13)
                list?.forEach { g ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Dot(if (g.ok) c.success else c.danger)
                        Column(Modifier.weight(1f)) {
                            Text(g.name, c.text, 14)
                            Text(g.error ?: g.version ?: g.base, if (g.ok) c.textSecondary else c.danger, 11, maxLines = 2)
                        }
                        IconAction("activity") { scope.launch { runCatching { api.health(g.id) }.onSuccess { v -> toast(if (v != null) "${g.name} 连通 · $v" else "${g.name} 连不上") }.onFailure { toast(it.message ?: "") } } }
                        IconAction("pencil") { renaming = g }
                        IconAction("trash-2") { dropping = g }
                    }
                }
                if (adding) AddForm(api, { adding = false }) { adding = false; changed() }
                else HxButton("新增接入", { adding = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "plus")
            }
        },
        confirmButton = { TextButton(onDismiss) { Text("完成", c.accent, 14) } },
    )
    renaming?.let { g ->
        var name by remember(g.id) { mutableStateOf(g.name) }
        AlertDialog(
            onDismissRequest = { renaming = null },
            title = { Text("改名", c.text, 18) },
            text = { OutlinedTextField(name, { if (it.length <= NAME_MAX) name = it }, singleLine = true) },
            confirmButton = {
                TextButton({ scope.launch { runCatching { api.rename(g.id, name.trim()) }.onSuccess { renaming = null; changed() }.onFailure { toast(it.message ?: "") } } }, enabled = name.isNotBlank()) { Text("保存", c.accent, 14) }
            },
            dismissButton = { TextButton({ renaming = null }) { Text("取消", c.textSecondary, 14) } },
        )
    }
    dropping?.let { g ->
        AlertDialog(
            onDismissRequest = { dropping = null },
            title = { Text("删除接入 ${g.name}?", c.text, 18) },
            text = { Text("只删除这里保存的地址与令牌, 远端服务不受影响。", c.textSecondary, 13, maxLines = 3) },
            confirmButton = { TextButton({ scope.launch { runCatching { api.remove(g.id) }.onSuccess { dropping = null; changed() }.onFailure { toast(it.message ?: "") } } }) { Text("删除", c.danger, 14) } },
            dismissButton = { TextButton({ dropping = null }) { Text("取消", c.textSecondary, 14) } },
        )
    }
}

@Composable
private fun IconAction(icon: String, onClick: () -> Unit) {
    Box(Modifier.size(36.dp).clip(CircleShape).pressable(onClick), contentAlignment = Alignment.Center) { Icon(icon, Aioa.colors.textSecondary, 18.dp) }
}

@Composable
private fun AddForm(api: CloudAgentApi, onCancel: () -> Unit, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var base by remember { mutableStateOf("https://") }
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedTextField(name, { if (it.length <= NAME_MAX) name = it }, Modifier.fillMaxWidth(), label = { Text("名字", c.textSecondary, 12) }, singleLine = true)
        OutlinedTextField(base, { base = it }, Modifier.fillMaxWidth(), label = { Text("服务地址 (https)", c.textSecondary, 12) }, singleLine = true)
        OutlinedTextField(token, { token = it }, Modifier.fillMaxWidth(), label = { Text("访问令牌", c.textSecondary, 12) }, singleLine = true, visualTransformation = PasswordVisualTransformation())
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            HxButton("取消", onCancel, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
            HxButton(if (busy) "验证中" else "接入", {
                busy = true
                scope.launch {
                    runCatching { api.add(name.trim(), base.trim(), token.trim()) }
                        .onSuccess { onDone() }
                        .onFailure { Toast.makeText(context, it.message ?: "接入失败", Toast.LENGTH_SHORT).show() }
                    busy = false
                }
            }, size = HxButtonSize.Sm, enabled = !busy && name.isNotBlank() && base.length > "https://".length && token.isNotBlank())
        }
    }
}

private fun labelOf(name: String): String {
    val s = name.lowercase().replace(Regex("[^a-z0-9._-]+"), "-").trimStart('-', '.', '_').take(LABEL_MAX)
    return if (LABEL_RE.matches(s)) s else LABEL_FALLBACK
}

/** 与 hxoa 联动: 在 hxoa 新建连接令牌, 连接提示放进输入框, 主人看过再发; hxoa 插件没启用或没有在线的接入时不显示。 */
@Composable
internal fun HxoaLinkButton(agent: String, onPrompt: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    var conns by remember { mutableStateOf<List<HxoaConn>>(emptyList()) }
    var open by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH)) }
        conns = r.body?.let(::parseConns)?.filter { it.online }.orEmpty()
    }
    if (conns.isEmpty()) return
    HxButton("本机工作区", { open = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "folder")
    if (open) HxoaPickDialog(conns, agent, { open = false }) { onPrompt(it); open = false }
}

@Composable
private fun HxoaPickDialog(conns: List<HxoaConn>, agent: String, onDismiss: () -> Unit, onPrompt: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    val api = remember { HxoaApi(context) }
    val scope = rememberCoroutineScope()
    var conn by remember { mutableStateOf(conns.first().id) }
    var spaces by remember { mutableStateOf<List<HxoaWs>?>(null) }
    var ws by remember { mutableStateOf<String?>(null) }
    var label by remember { mutableStateOf(labelOf(agent)) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(conn) {
        spaces = null
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(HXOA_PATH, conn, "state")) }
        spaces = r.body?.let(::parseState)?.workspaces.orEmpty()
        ws = spaces?.firstOrNull()?.id
    }
    val c = Aioa.colors
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("连接本机工作区", c.text, 18) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("在 hxoa 新建一个连接令牌, 连接提示放进输入框, 看过再发给 Agent; 不用了在 hxoa 里删掉令牌即可。", c.textSecondary, 12, maxLines = 4)
                if (conns.size > 1) conns.forEach { h -> Chip(h.name, h.id == conn) { conn = h.id } }
                when {
                    spaces == null -> Text("加载中", c.textSecondary, 13)
                    spaces!!.isEmpty() -> Text("这台 hxoa 还没有工作区", c.textSecondary, 13)
                    else -> spaces!!.forEach { w -> Chip(w.name, w.id == ws) { ws = w.id } }
                }
                OutlinedTextField(label, { if (it.length <= LABEL_MAX) label = it }, Modifier.fillMaxWidth(), label = { Text("身份名", c.textSecondary, 12) }, singleLine = true)
            }
        },
        confirmButton = {
            TextButton({
                val w = ws ?: return@TextButton
                busy = true
                scope.launch {
                    runCatching { api.addToken(conn, w, label) }.onSuccess(onPrompt).onFailure { Toast.makeText(context, it.message ?: "生成失败", Toast.LENGTH_SHORT).show() }
                    busy = false
                }
            }, enabled = !busy && ws != null && LABEL_RE.matches(label)) { Text("生成连接提示", c.accent, 14) }
        },
        dismissButton = { TextButton(onDismiss) { Text("取消", c.textSecondary, 14) } },
    )
}
