package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** 市场源页 + 的三种添加 (#118): 市场源链接, 插件目录链接, 粘贴 plugin.json 与提示词。 */
enum class AddKind(val label: String, val hint: String, val field: String, val placeholder: String) {
    SOURCE("市场源", "GitHub 仓库或放着 index.json 的目录", "链接", "https://github.com/用户/仓库"),
    LINK("导入插件 (链接)", "插件目录或 plugin.json 的链接", "链接", "https://github.com/用户/仓库/tree/main/plugins/作者.名字"),
    PASTE("导入插件 (粘贴)", "粘贴 plugin.json 与提示词", "plugin.json", "{ \"id\": \"作者.名字\", ... }"),
}

private suspend fun post(context: Context, path: String, body: JSONObject) =
    withContext(Dispatchers.IO) { Api.call(context, "POST", listOf(path), body) }

/** 导入结果的一句话: 新导入或从哪个版本更新。 */
internal fun importedText(b: JSONObject?): String {
    val p = b?.optJSONObject("plugin") ?: return "已导入"
    val prev = b.optString("previous")
    val head = if (prev.isNotEmpty()) "已把 ${p.optString("name")} 从 $prev 更新到 ${p.optString("version")}" else "已导入 ${p.optString("name")} ${p.optString("version")}"
    return "$head, 在插件市场里打开详情放行"
}

/** 一个对话框: 主输入框 (链接或清单), 下面菜单选加什么; 粘贴时再给提示词与介绍。失败留在框里显示服务端原话。 */
@Composable
fun MarketAddDialog(initial: AddKind, onDismiss: () -> Unit, onDone: () -> Unit) {
    val context = LocalContext.current
    var kind by remember { mutableStateOf(initial) }
    var prompt by remember { mutableStateOf("") }
    var readme by remember { mutableStateOf("") }
    val edge = Modifier.padding(horizontal = 16.dp)
    TextDialog(
        true, "添加市场源或导入插件", "",
        onConfirm = { text ->
            val r = when (kind) {
                AddKind.SOURCE -> post(context, PATH_SOURCES, JSONObject().put("link", text))
                AddKind.LINK -> post(context, PATH_IMPORTS, JSONObject().put("link", text))
                AddKind.PASTE -> post(context, PATH_IMPORTS, JSONObject().put("manifest", text).put("prompt", prompt).put("readme", readme))
            }
            r.error?.let { throw IllegalStateException(it) }
            Capsule.show(if (kind == AddKind.SOURCE) "已添加市场源 ${r.body?.optString("name").orEmpty()}" else importedText(r.body))
            onDone()
        },
        onDismiss = onDismiss, label = kind.field, placeholder = kind.placeholder,
        confirmLabel = if (kind == AddKind.SOURCE) "添加" else "导入",
    ) {
        MenuRow("添加什么", kind.label) { close -> AddKind.entries.forEach { k -> CheckItem(k.label, k == kind, { kind = k; close() }, hint = k.hint) } }
        if (kind == AddKind.PASTE) {
            Field(prompt, { prompt = it }, edge, label = "提示词 (清单 prompt 指向的文件)", singleLine = false, minLines = 3, maxLines = 6)
            Field(readme, { readme = it }, edge, label = "介绍 (可选)", singleLine = false, minLines = 2, maxLines = 4)
        }
    }
}
