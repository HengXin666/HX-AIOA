package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentTemplate
import com.hengxin.aioa.proto.ConnectTemplates
import com.hengxin.aioa.ui.feed.FeedCardBody
import com.hengxin.aioa.ui.feed.FeedFacts
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.feedItemOf

// 切点 ui.connect.templates (#705, 同 Web ConnectTemplates): 任务框上方的模板标签与选中后的示例产物; 模板全由服务端下发, 这里不写模板文本
const val POINT_CONNECT_TEMPLATES = "ui.connect.templates"

// 示例条目不属于任何群: 没有反馈信号, 也不写
private object SampleMarks : FeedMarkStore {
    override val version: Int = 0
    override fun facts(key: String): FeedFacts = FeedFacts()
    override fun set(key: String, to: FeedFacts, done: (String?) -> Unit) = Unit
}

/** 示例产物: sample 当成刚收到的一条推送, 用信息流同一张卡 (切点 ui.feed.card) 只读画出。 */
@Composable
private fun TemplateSample(t: AgentTemplate, now: Long) {
    val c = Aioa.colors
    val items = remember(t) {
        val a = t.sample.optJSONArray("items")
        val source = t.sample.optString("source").ifEmpty { t.name }
        (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let { feedItemOf(it, source, now, 0) } }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ConnectTemplates.SAMPLE, c.text, 14, weight = FontWeight.Medium)
        KitText("${t.line} · ${ConnectTemplates.cadence(t)}", color = c.textSecondary)
        items.forEach { FeedCardBody(it, SampleMarks, Modifier.fillMaxWidth(), readOnly = true) {} }
    }
}

/** 模板标签: 第一个 "自己写" 是不用模板 (默认); list 为 null 时在读, 空清单不画。now 是示例条目的时间 (截图给定值)。 */
@Composable
fun ConnectTemplatesView(list: List<AgentTemplate>?, value: String?, enabled: Boolean, now: Long, onPick: (String?) -> Unit) = Point(POINT_CONNECT_TEMPLATES) {
    if (list != null && list.isEmpty()) return@Point
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ConnectTemplates.PICK, c.text, 14, weight = FontWeight.Medium)
        if (list == null) com.hengxin.aioa.kit.Spinner()
        else KitChips(list, { it.id == value }, { it.name }, { t -> if (enabled) onPick(t.id) }, all = ConnectTemplates.NONE, allOn = value == null, onAll = { if (enabled) onPick(null) }, wrap = true)
        list?.firstOrNull { it.id == value }?.let { TemplateSample(it, now) }
    }
}
