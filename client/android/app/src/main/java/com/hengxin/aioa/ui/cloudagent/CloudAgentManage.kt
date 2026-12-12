package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.kitToast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.aioa.kit.KitOverlay
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Text
import kotlinx.coroutines.launch

// 接入管理 (新增先验证健康与令牌, 改名 (点名字或铅笔就地改, #535), 删除, 健康检查) 与 hxoa 联动 (生成本机工作区连接提示); 对照 Web Gateways.tsx, HxoaLink.tsx
private const val NAME_MAX = 40
private const val LIST_MAX_DP = 360
private val DIALOG_PAD = 20.dp

@Composable
internal fun GatewaysDialog(api: CloudAgentApi, onDismiss: () -> Unit, onChanged: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<CaGateway>?>(null) }
    var adding by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<CaGateway?>(null) }
    var dropping by remember { mutableStateOf<CaGateway?>(null) }
    val toast = { t: String -> kitToast(t) }
    suspend fun load() { list = runCatching { api.gateways(health = true) }.onFailure { toast(it.message ?: "加载失败") }.getOrDefault(emptyList()) }
    fun changed() { scope.launch { load() }; onChanged() }
    LaunchedEffect(Unit) { load() }
    val c = Aioa.colors
    // 叠加层只用 KitOverlay (#626): 不再借 AlertDialog 外壳; 每条接入是一行 KitRow, 改名时这一行原地换成 KitInlineEdit
    KitOverlay(onDismiss) {
        Column(Modifier.padding(DIALOG_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("管理接入", c.text, 17, weight = FontWeight.SemiBold)
            Column(Modifier.heightIn(max = LIST_MAX_DP.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("每条接入是一台云 Agent 服务的地址与访问令牌, 令牌加密存服务端, 不会再显示。", c.textSecondary, 12, maxLines = 3)
                if (list == null) StateBody(CardState.Loading) {}
                list?.takeIf { it.isNotEmpty() }?.let { gws ->
                    KitRowGroup {
                        gws.forEach { g ->
                            if (renaming?.id == g.id) KitInlineEdit(g.name, { v -> api.rename(g.id, v); changed() }, editing = true, onEditingChange = { renaming = if (it) g else null },
                                validate = { if (it.length > NAME_MAX) "最多 $NAME_MAX 个字" else null }, label = "接入名称")
                            else KitRow(
                                g.name, g.error ?: g.version ?: g.base, subColor = if (g.ok) null else c.danger, subLines = 2,
                                lead = { GlassGlyph("server", if (g.ok) c.success else c.danger) },
                                end = {
                                    IconAction("activity") { scope.launch { runCatching { api.health(g.id) }.onSuccess { v -> toast(if (v != null) "${g.name} 连通 · $v" else "${g.name} 连不上") }.onFailure { toast(it.message ?: "") } } }
                                    IconAction("pencil") { renaming = g }
                                    IconAction("trash-2") { dropping = g }
                                },
                            )
                        }
                    }
                }
                if (adding) AddForm(api, { adding = false }) { adding = false; changed() }
                else HxButton("新增接入", { adding = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "plus")
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton("完成", onDismiss, size = HxButtonSize.Sm) }
        }
    }
    dropping?.let { g ->
        KitConfirm(
            true, "删除接入 ${g.name}?", { api.remove(g.id); changed() }, { dropping = null },
            action = "删除", description = "只删除这里保存的地址与令牌, 远端服务不受影响。", danger = true,
        )
    }
}

@Composable
private fun IconAction(icon: String, onClick: () -> Unit) = HxButton("", onClick, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = icon)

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
        Field(name, { if (it.length <= NAME_MAX) name = it }, Modifier.fillMaxWidth(), label = "名字")
        Field(base, { base = it }, Modifier.fillMaxWidth(), label = "服务地址 (https)")
        Field(token, { token = it }, Modifier.fillMaxWidth(), label = "访问令牌", visualTransformation = PasswordVisualTransformation())
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            HxButton("取消", onCancel, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
            HxButton(if (busy) "验证中" else "接入", {
                busy = true
                scope.launch {
                    runCatching { api.add(name.trim(), base.trim(), token.trim()) }
                        .onSuccess { onDone() }
                        .onFailure { kitToast(it.message ?: "接入失败") }
                    busy = false
                }
            }, size = HxButtonSize.Sm, enabled = !busy && name.isNotBlank() && base.length > "https://".length && token.isNotBlank())
        }
    }
}
