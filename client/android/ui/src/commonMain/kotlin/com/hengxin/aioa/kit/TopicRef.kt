// HX-UI: 无对应件。消息正文里 议题#号 的胶囊 (#1782, 图例 B, 同 Web ui/kit/topic-ref.tsx 的 KitTopicRef): 状态图标 + #号 + 标题, 点了进议题页。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

/** 一处议题引用 (位置指向原文)。 */
@Immutable
data class TopicRefHit(val start: Int, val end: Int, val id: Long)

enum class TopicRefStatus(val text: String) { Open("进行中"), Done("已结"), Dropped("放弃") }

/** 三种版式 (同协议 TOPIC_REF_LOOKS, 外观 → 议题引用, 默认胶囊): 胶囊 = 图标 + #号 + 标题; 紧凑 = 图标 + #号; 文字链 = 图标 + 议题#号 带下划线, 颜色跟状态。 */
enum class TopicRefLook(val key: String, val label: String) {
    Pill("pill", "胶囊 (推荐)"), Compact("compact", "紧凑"), Link("link", "文字链");

    companion object {
        val DEFAULT = Pill
        fun of(key: String?): TopicRefLook = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 生效的版式, App 根上按外观设置给。 */
val LocalTopicRefLook = staticCompositionLocalOf { TopicRefLook.DEFAULT }

/** 胶囊要的: 号, 所在群 (跳转用), 标题, 状态; 只有看得到的议题才有。 */
@Immutable
data class TopicRefInfo(val id: Long, val room: String, val title: String, val status: TopicRefStatus)

/** 规则同协议 topic-ref.ts (单测核对同一批例子): 只认 "议题#号", "议题" 与 # 之间可隔一个空格; 号 1 到 9 位不以 0 开头, 紧跟英文字母数字下划线或 ".数字" "-数字" 的不认。 */
object TopicRefs {
    const val WORD = "议题"
    const val TITLE_MAX = 14
    private val RE = Regex("议题 ?#([1-9]\\d{0,8})(?![A-Za-z0-9_]|[.-]\\d)")
    private val WHOLE = Regex("^议题 ?#[1-9]\\d{0,8}$")

    fun find(text: String): List<TopicRefHit> =
        if (WORD !in text) emptyList() else RE.findAll(text).map { TopicRefHit(it.range.first, it.range.last + 1, it.groupValues[1].toLong()) }.toList()

    fun isWhole(text: String): Boolean = WHOLE.matches(text)

    fun title(t: String): String {
        val cs = t.trim().cps()
        return if (cs.size > TITLE_MAX) cs.take(TITLE_MAX).joinToString("") + "…" else t.trim()
    }

    private fun String.cps(): List<String> {
        val out = ArrayList<String>()
        var i = 0
        while (i < length) {
            val n = if (this[i].isHighSurrogate() && i + 1 < length) 2 else 1
            out += substring(i, i + n)
            i += n
        }
        return out
    }
}

/** 查号与跳转由 App 给 (本地已有的议题 + 画出来时批量查一次); 读 info 要能触发重组 (快照状态)。没提供时正文照原样。 */
interface TopicRefSource {
    /** null: 还没查到, 不存在, 或看不到, 一律原样文字。 */
    fun info(id: Long): TopicRefInfo?
    /** 画出来时要一次, 本地没有就排进下一批。 */
    fun want(id: Long)
    fun open(info: TopicRefInfo)
}

val LocalTopicRefs = staticCompositionLocalOf<TopicRefSource?> { null }

/** 具名切点 (#1782, 同协议 POINT_MESSAGE_TOPICREF): 消息正文里 议题#号 的画法; core: KitTopicRef 胶囊。 */
const val POINT_MESSAGE_TOPICREF = "ui.chat.message.topicref"
const val TOPIC_REF_TAG = "topic-ref"

private object RefSize {
    val padH = 6.dp
    val gap = 4.dp
    val linkGap = 2.dp
    // 胶囊最宽多少: 气泡窄时标题省略, 不撑出气泡
    val maxW = 200.dp
    val border = 1.dp
    const val ICON_EM = 1.05f
    const val TEXT_EM = 0.92f
    const val LINE_EM = 1.5f
}

@Composable
private fun refTone(s: TopicRefStatus): Color = when (s) {
    TopicRefStatus.Open -> Aioa.colors.accent
    TopicRefStatus.Done -> Aioa.colors.success
    TopicRefStatus.Dropped -> Aioa.colors.textSecondary
}

/** 胶囊本身: fg 是正文色 (自己气泡里跟气泡字色), 号用正文色, 标题用次要色; 放弃的号与标题加删除线。 */
@Composable
fun KitTopicRef(info: TopicRefInfo, style: TextStyle, fg: Color, onClick: () -> Unit, modifier: Modifier = Modifier, look: TopicRefLook = TopicRefLook.DEFAULT) {
    val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
    val small = style.copy(fontSize = size * RefSize.TEXT_EM, lineHeight = size * RefSize.LINE_EM)
    val gone = info.status == TopicRefStatus.Dropped
    val strike = if (gone) TextDecoration.LineThrough else null
    val iconDp = with(LocalDensity.current) { (size * RefSize.ICON_EM).toDp() }
    val tone = refTone(info.status)
    if (look == TopicRefLook.Link) {
        Row(
            modifier.fillMaxSize().kitClickable(onClick = onClick)
                .semantics { role = Role.Button; contentDescription = "议题 #${info.id} ${info.title} ${info.status.text}" }
                .testTag(TOPIC_REF_TAG),
            horizontalArrangement = Arrangement.spacedBy(RefSize.linkGap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (info.status == TopicRefStatus.Done) "topic-done" else "topic", tone, iconDp)
            BasicText("${TopicRefs.WORD}#${info.id}", style = style.copy(color = tone, fontWeight = FontWeight.Medium, textDecoration = if (gone) TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough)) else TextDecoration.Underline), maxLines = 1)
        }
        return
    }
    Row(
        modifier.fillMaxSize()
            .clip(RoundedCornerShape(50))
            .border(RefSize.border, fg.copy(alpha = 0.22f), RoundedCornerShape(50))
            .background(fg.copy(alpha = 0.05f), RoundedCornerShape(50))
            .kitClickable(onClick = onClick)
            .semantics { role = Role.Button; contentDescription = "议题 #${info.id} ${info.title} ${info.status.text}" }
            .testTag(TOPIC_REF_TAG)
            .padding(horizontal = RefSize.padH),
        horizontalArrangement = Arrangement.spacedBy(RefSize.gap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (info.status == TopicRefStatus.Done) "topic-done" else "topic", tone, iconDp)
        BasicText("#${info.id}", style = small.copy(color = if (gone) Aioa.colors.textSecondary else fg, fontWeight = FontWeight.Medium, textDecoration = strike), maxLines = 1)
        if (look == TopicRefLook.Pill) BasicText(TopicRefs.title(info.title), Modifier.weight(1f, fill = false), style = small.copy(color = fg.copy(alpha = 0.62f), textDecoration = strike), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 正文里能画成胶囊的号 (看得到的), 交给 [appendTopicRef] 与 [rememberTopicRefInline]。 */
@Composable
fun topicRefsOf(text: String): Map<Long, TopicRefInfo> {
    val src = LocalTopicRefs.current ?: return emptyMap()
    val hits = remember(text) { TopicRefs.find(text) }
    if (hits.isEmpty()) return emptyMap()
    LaunchedEffect(hits) { hits.forEach { src.want(it.id) } }
    return hits.mapNotNull { h -> src.info(h.id)?.let { h.id to it } }.toMap()
}

private fun key(id: Long) = "topicref:$id"

/** 在正文里放一个胶囊占位 (原文作为替代文字, 复制与无障碍读原文)。 */
fun AnnotatedString.Builder.appendTopicRef(id: Long, raw: String) = appendInlineContent(key(id), raw)

/** 胶囊占位的尺寸按 号 与 标题 量出来, 高度一行。 */
@Composable
fun rememberTopicRefInline(refs: Map<Long, TopicRefInfo>, style: TextStyle, fg: Color): Map<String, InlineTextContent> {
    if (refs.isEmpty()) return emptyMap()
    val src = LocalTopicRefs.current
    val look = LocalTopicRefLook.current
    val d = LocalDensity.current
    val measurer = rememberTextMeasurer()
    return remember(refs, style, fg, d, look) {
        val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
        val small = style.copy(fontSize = size * RefSize.TEXT_EM)
        refs.map { (id, info) ->
            val icon = with(d) { (size * RefSize.ICON_EM).toPx() }
            val w = with(d) {
                when (look) {
                    TopicRefLook.Link -> icon + RefSize.linkGap.toPx() + measurer.measure("${TopicRefs.WORD}#$id", style.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                    else -> {
                        val num = measurer.measure("#$id", small.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                        val title = if (look == TopicRefLook.Pill) measurer.measure(TopicRefs.title(info.title), small, maxLines = 1).size.width + RefSize.gap.toPx() else 0f
                        (RefSize.padH * 2 + RefSize.gap + RefSize.border * 2).toPx() + icon + num + title
                    }
                }.coerceAtMost(RefSize.maxW.toPx()) + 2f
            }
            val h = with(d) { (size * RefSize.LINE_EM).toPx() }
            key(id) to InlineTextContent(Placeholder(with(d) { w.toSp() }, with(d) { h.toSp() }, PlaceholderVerticalAlign.TextCenter)) {
                KitTopicRef(info, style, fg, { src?.open(info) }, look = look)
            }
        }.toMap()
    }
}

private val PREVIEW = listOf(
    TopicRefInfo(24890, "", "议题引用可点击跳转+状态图标·格式先图例", TopicRefStatus.Open),
    TopicRefInfo(24685, "", "Agent 工作中控件统一", TopicRefStatus.Done),
    TopicRefInfo(24102, "", "旧版待办同步", TopicRefStatus.Dropped),
).associateBy { it.id }
private const val PREVIEW_OTHER = "这个先看 议题#24890, 跟 议题#24685 是一类问题; 议题#24102 已经放弃"
private const val PREVIEW_MINE = "收到, 议题#24890 图例今晚出"
private object PreviewSource : TopicRefSource {
    override fun info(id: Long) = PREVIEW[id]
    override fun want(id: Long) = Unit
    override fun open(info: TopicRefInfo) = Unit
}

/** 外观 → 议题引用 的预览 (#1782, 同 Web me/TopicRefPreview): 示例议题按选中的版式画一条别人的消息和一条自己的, 进行中 / 已结 / 放弃各一个; 只看不跳转。 */
@Composable
fun KitTopicRefPreview(look: TopicRefLook, modifier: Modifier = Modifier) {
    val style = TextStyle(fontSize = 15.sp, lineHeight = 22.sp)
    androidx.compose.runtime.CompositionLocalProvider(LocalTopicRefs provides PreviewSource, LocalTopicRefLook provides look) {
        androidx.compose.foundation.layout.Column(modifier.testTag(TOPIC_REF_PREVIEW_TAG), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            // 同群聊气泡的材质 (liuliBubbleMaterial), 预览与真聊天看着一样
            val other = liuliBubbleMaterial(false)
            val mine = liuliBubbleMaterial(true)
            androidx.compose.foundation.layout.Box(Modifier.background(other.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
                LiuliText(PREVIEW_OTHER, style.copy(color = other.fg), other.fg, other.link, other.tint)
            }
            androidx.compose.foundation.layout.Box(Modifier.align(Alignment.End).background(mine.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
                LiuliText(PREVIEW_MINE, style.copy(color = mine.fg), mine.fg, mine.link, mine.tint)
            }
        }
    }
}

const val TOPIC_REF_PREVIEW_TAG = "topic-ref-preview"
