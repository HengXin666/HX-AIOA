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
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.launch

// 接入管理 (新增先验证健康与令牌, 改名, 删除, 健康检查) 与 hxoa 联动 (生成本机工作区连接提示); 对照 Web Gateways.tsx, HxoaLink.tsx
private const val NAME_MAX = 40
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
