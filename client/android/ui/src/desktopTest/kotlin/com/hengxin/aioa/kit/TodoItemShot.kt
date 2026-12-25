package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import java.io.File
import org.json.JSONObject

// 待办详情与编辑 (#1310): 是待办插件的插件界面, 截图画 server/test/todo-item-view.test.ts 出的真界面 (detail / edit / fresh), 走 App 同一个 PluginViewBody
private const val FX = "../../../protocol/fixtures/plugin-view/todo-item.json"
private const val SHOT_NOW = 1_766_628_000_000L

private object ItemNoHost : PvHost {
    override fun now() = SHOT_NOW
    override fun local(ts: Long, fmt: String) = "12-23 12:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@Composable
fun TodoItemShot(state: String) {
    val v = remember(state) { PvJson.view(JSONObject(File(FX).readText()).getJSONObject(state)) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) { PluginViewBody(v, ItemNoHost) }
}
