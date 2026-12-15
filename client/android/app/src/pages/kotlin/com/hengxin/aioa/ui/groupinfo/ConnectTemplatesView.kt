package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentTemplate
import com.hengxin.aioa.proto.ConnectTemplates
import com.hengxin.aioa.ui.feed.DEFAULT_TAGS
import com.hengxin.aioa.ui.feed.FeedCardBody
import com.hengxin.aioa.ui.feed.FeedFacts
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.feed.feedItemOf
import com.hengxin.aioa.ui.feed.parseFeedTags
import org.json.JSONArray

// 切点 ui.connect.templates (#705, 同 Web ConnectTemplates): 任务框上方的模板标签; 模板全由服务端下发, 这里不写模板文本
const val POINT_CONNECT_TEMPLATES = "ui.connect.templates"
// 骨架与模板标签同形: 一排胶囊 (同 Web)
private const val LOADING_CHIPS = 4

// 示例条目不属于任何群: 没有反馈信号, 也不写
private object SampleMarks : FeedMarkStore {
    override val version: Int = 0
    override fun facts(key: String): FeedFacts = FeedFacts()
    override fun set(key: String, to: FeedFacts, done: (String?) -> Unit) = Unit
}

/** 示例产物 (同 Web TemplateSample): sample 当成一条推送, 用信息流同一张卡 (切点 ui.feed.card) 只读画出; 排在任务框下面, 标签用模板给的。 */
@Composable
fun ConnectTemplateSample(t: AgentTemplate) {
    val c = Aioa.colors
    val items = remember(t) {
        val a = t.sample.optJSONArray("items")
        val source = t.sample.optString("source").ifEmpty { t.name }
        (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let { feedItemOf(it, source, 0, 0) } }
    }
    val tags = remember(t) { t.tag?.let { tag -> DEFAULT_TAGS.filter { it.id != tag.optString("id") } + parseFeedTags(JSONArray().put(tag)) } ?: DEFAULT_TAGS }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ConnectTemplates.SAMPLE, c.text, 14, weight = FontWeight.Medium)
        KitText(t.line, color = c.textSecondary)
        CompositionLocalProvider(LocalFeedTags provides tags) {
            items.forEach { FeedCardBody(it, SampleMarks, Modifier.fillMaxWidth(), readOnly = true) {} }
        }
    }
}

/** 模板标签: 第一个 "自己写" 是不用模板 (默认); list 为 null 时在读 (KitLoading) 或没读到 (err, KitError 带重试), 空清单不画; 换成模板时存下了自己写的字就提示怎么换回。 */
@Composable
fun ConnectTemplatesView(list: List<AgentTemplate>?, err: String?, value: String?, draft: String, enabled: Boolean, onPick: (String?) -> Unit, onRetry: () -> Unit) = Point(POINT_CONNECT_TEMPLATES) {
    if (list != null && list.isEmpty()) return@Point
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ConnectTemplates.PICK, c.text, 14, weight = FontWeight.Medium)
        when {
            list != null -> {
                KitChips(list, { it.id == value }, { it.name }, { t -> if (enabled) onPick(t.id) }, all = ConnectTemplates.NONE, allOn = value == null, onAll = { if (enabled) onPick(null) }, wrap = true)
                if (value != null && draft.isNotBlank()) KitText(ConnectTemplates.DRAFT_KEPT, color = c.textSecondary)
            }
            err != null -> KitError(err, title = ConnectTemplates.LOAD_FAIL, onRetry = onRetry)
            else -> KitLoading(chips = LOADING_CHIPS)
        }
    }
}
