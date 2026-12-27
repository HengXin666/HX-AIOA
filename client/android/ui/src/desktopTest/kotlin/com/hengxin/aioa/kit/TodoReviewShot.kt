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

// 评审件 (#2025): 待我评审队列, 别的看法横幅, 详情 (待评审 / 已驳回 / 待出图), 总览重点卡, 都是待办插件的插件界面;
// 画 server/test/todo-review.test.ts 出的真界面, Web 的 ?mock=todo-review 画同一份, 两端 412x915 同视口对照
private const val FX = "../../../protocol/fixtures/plugin-view/todo-review.json"
private const val SHOT_NOW = 1_798_347_600_000L

private object ReviewNoHost : PvHost {
    override fun now() = SHOT_NOW
    override fun local(ts: Long, fmt: String) = "12-27 05:00"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

@Composable
fun TodoReviewShot(state: String) {
    val v = remember(state) { PvJson.view(JSONObject(File(FX).readText()).getJSONObject(state)) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) { PluginViewBody(v, ReviewNoHost) }
}
