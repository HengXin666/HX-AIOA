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

// 待办看板 (#1309): 看板是待办插件的插件界面, 截图画 server/test/todo-board-view.test.ts 出的真界面 (next / state / area / lead / chat / empty), 走 App 同一个 PluginViewBody
private const val FX = "../../../protocol/fixtures/plugin-view/todo-board.json"
private const val SHOT_NOW = 1_766_628_000_000L

private object BoardNoHost : PvHost {
    override fun now() = SHOT_NOW
    override fun local(ts: Long, fmt: String) = "12-25 10:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@Composable
fun TodoBoardShot(state: String) {
    val v = remember(state) { PvJson.view(JSONObject(File(FX).readText()).getJSONObject(state)) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) { PluginViewBody(v, BoardNoHost) }
}
