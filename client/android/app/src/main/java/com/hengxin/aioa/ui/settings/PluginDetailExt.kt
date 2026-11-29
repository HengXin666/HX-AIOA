package com.hengxin.aioa.ui.settings

import android.content.Context
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import kotlinx.coroutines.launch

// 插件详情里的 "命令" 与 "设置" 区 (#176): 来自 commands 与 settings 扩展点, 没有就不显示
private const val ICON_COMMAND = "play"
private const val JSON_LINES = 4

/** 往插件群发一句话: (群, 文字) -> 是否交给了连接。 */
typealias PluginSend = (String, String) -> Boolean

internal fun pluginToast(context: Context, text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()

/** 本插件声明的命令, 每条一个按钮; 执行后 toast 结果。channel 为插件群 (装过的用安装记录里的)。 */
@Composable
fun PluginCommandsGroup(plugin: String, channel: String, send: PluginSend) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val all by PluginCommands.cache.flow.collectAsState()
    val list = PluginCommands.of(plugin, all)
    if (list.isEmpty()) return
    var running by remember { mutableStateOf<String?>(null) }
    SettingsGroup("命令", "插件提供的操作, 点一下立即执行。") {
        list.forEachIndexed { i, cmd ->
            if (i > 0) RowDivider()
            ActionRow(if (running == cmd.id) "${cmd.title}..." else cmd.title, cmd.icon ?: ICON_COMMAND, enabled = running == null) {
                running = cmd.id
                scope.launch {
                    pluginToast(context, PluginCommands.run(context, cmd, channel, send))
                    running = null
                }
            }
        }
    }
}

/** 本插件的设置项: 开关 / 输入框 / 多行 JSON; 有改动才能保存, 可整体恢复默认。rev 变了 (plugin_update) 重拉。 */
@Composable
fun PluginSettingsGroup(plugin: String, rev: Long) {
    val c = Aioa.colors
    val context = LocalContext.current
    val api = remember { PluginSettingsApi(context) }
    val scope = rememberCoroutineScope()
    var items by remember(plugin) { mutableStateOf<List<PluginSetting>>(emptyList()) }
    // 改过的项: id -> 输入框文字 (开关存 "true" / "false")
    val edits = remember(plugin) { mutableStateMapOf<String, String>() }
    var error by remember(plugin) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(plugin, rev) {
        items = api.get(plugin)
        edits.clear()
    }
    if (items.isEmpty()) return
    val save = { values: Map<String, Any?> ->
        busy = true
        scope.launch {
            api.put(plugin, values)
                .onSuccess { items = it; edits.clear(); error = null; pluginToast(context, "已保存") }
                .onFailure { error = it.message }
            busy = false
        }
        Unit
    }
    SettingsGroup("设置", "只对你的账号生效; 清空回到插件的默认值请用 \"恢复默认\"。") {
        items.forEachIndexed { i, s ->
            if (i > 0) RowDivider()
            val text = edits[s.id] ?: settingText(s.type, s.value ?: s.default)
            when (s.type) {
                SettingType.BOOLEAN -> SwitchRow(s.title, text == true.toString()) { on -> edits[s.id] = on.toString() }
                SettingType.OBJECT, SettingType.ARRAY -> InputRow(s.title, text, if (s.type == SettingType.OBJECT) "{}" else "[]", lines = JSON_LINES) { edits[s.id] = it }
                else -> InputRow(s.title, text, settingText(s.type, s.default)) { edits[s.id] = it }
            }
        }
        error?.let { RowDivider(indent = false); NoteRow(it, c.danger) }
        RowDivider(indent = false)
        val changed = edits.filter { (id, t) -> items.firstOrNull { it.id == id }?.let { settingText(it.type, it.value ?: it.default) != t } == true }
        ActionRow(if (busy) "保存中..." else "保存", "check", enabled = !busy && changed.isNotEmpty()) {
            val values = LinkedHashMap<String, Any?>()
            for ((id, t) in changed) {
                val s = items.first { it.id == id }
                val v = if (s.type == SettingType.BOOLEAN) t.toBoolean() else settingValue(s.type, t).getOrElse { e -> error = "${s.title}: ${e.message}"; return@ActionRow }
                values[id] = v
            }
            save(values)
        }
        val custom = items.filter { it.value != null && settingText(it.type, it.value) != settingText(it.type, it.default) }
        if (custom.isNotEmpty()) {
            RowDivider()
            ActionRow("恢复默认", "refresh-cw", enabled = !busy) { save(custom.associate { it.id to null }) }
        }
    }
}
