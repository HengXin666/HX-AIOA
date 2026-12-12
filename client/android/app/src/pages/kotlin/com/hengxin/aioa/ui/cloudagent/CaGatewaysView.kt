package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Text
import kotlinx.coroutines.launch

// 云 Agent "管理接入" 叠加层的画法 (#626, 对照 Web Gateways.tsx): 无状态, 状态与网络在 App 的 CloudAgentManage.kt; :ui 截图测试也编这个文件 (#630)

data class CaGateway(val id: String, val name: String, val base: String, val version: String?, val error: String?, val probed: Boolean, val notify: Boolean = false) {
    val ok get() = error == null
}

const val CA_GATEWAY_NAME_MAX = 40
private const val LIST_MAX_DP = 360
private val DIALOG_PAD = 20.dp
// 删接入先确认 (KitConfirm, 调用方弹)
fun caGatewayDropTitle(name: String) = "删除接入 $name?"
const val CA_GATEWAY_DROP_NOTE = "只删除这里保存的地址与令牌, 远端服务不受影响。"

/** list 为 null 是在读; renaming 是正在就地改名的那条; adding 时列表下是新增表单。 */
data class GatewaysView(val list: List<CaGateway>?, val renaming: String? = null, val adding: Boolean = false)

/** 叠加层内容: 标题, 一句说明, 每条接入一行 KitRow (行尾 连通检查 / 改名 / 删除), 改名时这一行原地换成 KitInlineEdit, 下面 新增接入 (或表单) 与 完成。 */
@Composable
fun GatewaysBody(
    v: GatewaysView,
    onRename: suspend (CaGateway, String) -> Unit = { _, _ -> },
    onRenaming: (CaGateway?) -> Unit = {},
    onHealth: (CaGateway) -> Unit = {},
    onDrop: (CaGateway) -> Unit = {},
    onAdding: (Boolean) -> Unit = {},
    onAdd: suspend (name: String, base: String, token: String) -> Unit = { _, _, _ -> },
    onDone: () -> Unit = {},
) {
    val c = Aioa.colors
    Column(Modifier.padding(DIALOG_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("管理接入", c.text, 17, weight = FontWeight.SemiBold)
        Column(Modifier.heightIn(max = LIST_MAX_DP.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("每条接入是一台云 Agent 服务的地址与访问令牌, 令牌加密存服务端, 不会再显示。", c.textSecondary, 12, maxLines = 3)
            if (v.list == null) KitLoading(rows = 2)
            v.list?.takeIf { it.isNotEmpty() }?.let { gws ->
                KitRowGroup {
                    gws.forEach { g ->
                        if (v.renaming == g.id) KitInlineEdit(g.name, { name -> onRename(g, name) }, editing = true, onEditingChange = { onRenaming(if (it) g else null) },
                            validate = { if (it.length > CA_GATEWAY_NAME_MAX) "最多 $CA_GATEWAY_NAME_MAX 个字" else null }, label = "接入名称")
                        else KitRow(
                            g.name, g.error ?: g.version ?: g.base, subColor = if (g.ok) null else c.danger, subLines = 2,
                            lead = { GlassGlyph("server", if (g.ok) c.success else c.danger) },
                            end = {
                                IconAction("activity") { onHealth(g) }
                                IconAction("pencil") { onRenaming(g) }
                                IconAction("trash-2") { onDrop(g) }
                            },
                        )
                    }
                }
            }
            if (v.adding) AddForm({ onAdding(false) }, onAdd)
            else HxButton("新增接入", { onAdding(true) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "plus")
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton("完成", onDone, size = HxButtonSize.Sm) }
    }
}

@Composable
private fun IconAction(icon: String, onClick: () -> Unit) = HxButton("", onClick, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = icon)

/** 新增接入: 名字, 地址, 令牌; 点 接入 先由服务端验健康与令牌, 失败留在表单里 (onAdd 抛错时调用方 toast)。 */
@Composable
private fun AddForm(onCancel: () -> Unit, onAdd: suspend (String, String, String) -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var base by remember { mutableStateOf("https://") }
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Field(name, { if (it.length <= CA_GATEWAY_NAME_MAX) name = it }, Modifier.fillMaxWidth(), label = "名字")
        Field(base, { base = it }, Modifier.fillMaxWidth(), label = "服务地址 (https)")
        Field(token, { token = it }, Modifier.fillMaxWidth(), label = "访问令牌", visualTransformation = PasswordVisualTransformation())
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            HxButton("取消", onCancel, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
            HxButton(if (busy) "验证中" else "接入", {
                busy = true
                scope.launch {
                    try { onAdd(name.trim(), base.trim(), token.trim()) } finally { busy = false }
                }
            }, size = HxButtonSize.Sm, enabled = !busy && name.isNotBlank() && base.length > "https://".length && token.isNotBlank())
        }
    }
}
