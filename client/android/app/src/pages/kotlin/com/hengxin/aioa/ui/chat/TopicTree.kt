package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Text
import com.hengxin.hxui.color
import org.json.JSONArray
import org.json.JSONObject

// 议题子项与关卡 (#2426 L7 字段, #2543 界面, 同协议 protocol/src/v1/topic-tree.ts 的 topicTreeView 与 Web TopicChain.tsx 的 TopicTreeRows):
// 议题卡证据链下面两行 "关卡" 与 "子项", 有才出; 数据由看板写入与评审件流转写进议题 (#2495), 点头与改子项仍在评审件与看板里做

data class TopicChild(val id: String, val title: String, val state: String, val after: List<String> = emptyList(), val who: String? = null, val issue: Int? = null)

/** 关卡: state 是 pending 待评审 / approved 已点头 / changes 要改; by 与 at 是点头或要改的人与时间。 */
data class TopicGate(val state: String, val by: String? = null, val at: Long = 0)

data class TopicTreeData(val children: List<TopicChild> = emptyList(), val gate: TopicGate? = null)

data class TopicTreeRow(val id: String, val title: String, val sub: String, val state: String, val tone: KitTone)

data class TopicGateView(val text: String, val tone: KitTone, val by: String? = null, val at: Long = 0)

data class TopicTreeView(val gate: TopicGateView?, val summary: String, val rows: List<TopicTreeRow>)

object TopicTree {
    const val DONE = "done"
    private const val DROPPED = "dropped"
    val STATE_TEXT = mapOf("open" to "待进行", "hold" to "挂起", "doing" to "进行中", "needs_verify" to "待验收", DONE to "已完成", DROPPED to "已完成")
    private val TONE = mapOf("open" to KitTone.Muted, "hold" to KitTone.Warning, "doing" to KitTone.Primary, "needs_verify" to KitTone.Default, DONE to KitTone.Success, DROPPED to KitTone.Success)
    // 在做的排前面, 做完的沉底; 同一档保持写入顺序
    private val RANK = mapOf("doing" to 0, "needs_verify" to 1, "hold" to 2, "open" to 3, DONE to 4, DROPPED to 4)
    val GATE_TEXT = mapOf("pending" to "待评审", "approved" to "已点头", "changes" to "要改")
    private val GATE_TONE = mapOf("pending" to KitTone.Warning, "approved" to KitTone.Success, "changes" to KitTone.Danger)

    fun parse(o: JSONObject): TopicTreeData = TopicTreeData(
        children = objs(o.optJSONArray("children")) { c ->
            c.optString("id").ifEmpty { null }?.let { id ->
                TopicChild(id, c.optString("title"), c.optString("state", "open"), strs(c.optJSONArray("after")), c.optString("who").ifEmpty { null }, c.optInt("issue").takeIf { it > 0 })
            }
        },
        gate = o.optJSONObject("gate")?.let { g -> g.optString("state").takeIf { it in GATE_TEXT }?.let { TopicGate(it, g.optString("by").ifEmpty { null }, g.optLong("at")) } },
    )

    private fun ended(s: String?) = s == DONE || s == DROPPED

    /** "子项 3/5 完成" (同协议 topicChildSummary); 没子项是空。 */
    fun summary(all: List<TopicChild>): String = if (all.isEmpty()) "" else "子项 ${all.count { it.state == DONE }}/${all.size} 完成"

    /** 两行的显示模型 (同协议 topicTreeView): 子项按 在做 → 待验收 → 挂起 → 待进行 → 已完成 排, 次行 谁 · issue #N · 等 没做完的前置。 */
    fun view(t: TopicTreeData): TopicTreeView {
        val byId = t.children.associateBy { it.id }
        val rows = t.children.withIndex().sortedWith(compareBy({ RANK[it.value.state] ?: 3 }, { it.index })).map { (_, c) ->
            val wait = if (ended(c.state)) emptyList() else c.after.mapNotNull { a -> byId[a]?.takeIf { !ended(it.state) }?.title }
            val sub = listOfNotNull(c.who, c.issue?.let { "issue #$it" }, wait.takeIf { it.isNotEmpty() }?.let { "等 ${it.joinToString(", ")}" }).joinToString(" · ")
            TopicTreeRow(c.id, c.title, sub, STATE_TEXT[c.state] ?: c.state, TONE[c.state] ?: KitTone.Muted)
        }
        val gate = t.gate?.let { g -> TopicGateView(GATE_TEXT.getValue(g.state), GATE_TONE.getValue(g.state), g.by, g.at) }
        return TopicTreeView(gate, summary(t.children), rows)
    }

    private fun <T> objs(a: JSONArray?, f: (JSONObject) -> T?): List<T> = (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let(f) }
    private fun strs(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optString(i)?.ifEmpty { null } }
}

/** 关卡一行: chip 加 谁 · 多久前。 */
@Composable
fun TopicGateLine(g: TopicGateView, now: Long) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    val c = Aioa.colors
    KitTagChip(KitTag(g.text, g.tone), g.tone.color(c.textSecondary))
    val who = listOfNotNull(g.by, g.at.takeIf { it > 0 }?.let { Topics.ago(it, now) }).joinToString(" · ")
    if (who.isNotEmpty()) Text(who, c.textSecondary, 12)
}

/** 子项一组: 头一句 "子项 x/y 完成", 每个子项一行带状态 chip。 */
@Composable
fun TopicChildrenView(v: TopicTreeView) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Text(v.summary, Aioa.colors.textSecondary, 12)
    KitRowGroup { v.rows.forEach { r -> KitRow(r.title, r.sub, tags = listOf(KitTag(r.state, r.tone))) } }
}
