// HX-UI: 无对应件。消息正文里 议题#号 的胶囊 (#1782, 同 Web ui/kit/topic-ref.tsx 的 KitTopicRef; #1838 默认 分类 + 短标题): 点了进议题页, 长按出议题卡 (同 Web 悬浮卡, 不发请求)。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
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

/** 版式 (同协议 TOPIC_REF_LOOKS, 外观 → 议题引用, #1838 起默认 分类 + 短标题): 分类块 = 分类 + 状态图标 + 短标题 (不写号); 分类点 = 色点 + 分类名 + 短标题;
 *  胶囊 = 图标 + #号 + 标题; 紧凑 = 图标 + #号; 文字链 = 图标 + 议题#号 带下划线, 颜色跟状态 (后三种照 #1782)。 */
enum class TopicRefLook(val key: String, val label: String) {
    Tag("tag", "分类 + 标题 (推荐)"), Dot("dot", "分类点 + 标题"), Pill("pill", "#号 + 标题"), Compact("compact", "紧凑"), Link("link", "文字链");

    companion object {
        val DEFAULT = Tag
        fun of(key: String?): TopicRefLook = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 长按卡里显不显示议题内容 (同协议 TOPIC_REF_BODIES): 只看标题与状态 (默认) / 再显示目标与现在 (只用本地已有的, 没有就点一下才取)。 */
enum class TopicRefBody(val key: String, val label: String) {
    Off("off", "只看标题与状态"), Local("local", "显示目标与现在");

    companion object {
        val DEFAULT = Off
        fun of(key: String?): TopicRefBody = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 生效的版式与长按卡内容, App 根上按外观设置给。 */
val LocalTopicRefLook = staticCompositionLocalOf { TopicRefLook.DEFAULT }
val LocalTopicRefBody = staticCompositionLocalOf { TopicRefBody.DEFAULT }

/** 胶囊要的: 号, 所在群 (跳转用), 标题, 状态, 议题自己打的分类 (#1838); goal / now 只在本地已有议题时给 (长按卡内容段用), 不为它请求。 */
@Immutable
data class TopicRefInfo(
    val id: Long,
    val room: String,
    val title: String,
    val status: TopicRefStatus,
    val tag: String? = null,
    val goal: String? = null,
    val now: String? = null,
    val roomName: String? = null,
)

/** 分类色调 (同协议 TopicTagTone): 两端同序 (Web TONE / 这里 chartPalette)。 */
enum class TopicTagTone { Primary, Accent, Danger, Amber, Teal, Green, Muted }

@Immutable
data class TopicTag(val name: String, val tone: TopicTagTone, val auto: Boolean = false)

/** 主分类与短标题 (同协议 topic-ref.ts 的 topicTagOf / topicShortTitle / topicFullTitle, 单测核对同一批真实标题)。 */
object TopicTags {
    const val NONE = "未分类"
    const val SHORT_MAX = 16
    private data class Preset(val name: String, val tone: TopicTagTone, val prefixes: List<String>, val words: List<String>)
    private val PRESETS = listOf(
        Preset("新增", TopicTagTone.Primary, listOf("feat"), listOf("新增")),
        Preset("改进", TopicTagTone.Accent, listOf("perf", "refactor", "style"), listOf("优化", "改进")),
        Preset("修复", TopicTagTone.Danger, listOf("fix"), listOf("修复", "根治")),
        Preset("调研", TopicTagTone.Amber, listOf("research"), listOf("调研", "先出效果图", "图例")),
    )
    val presets: List<String> = PRESETS.map { it.name }
    private val SERIES = listOf(TopicTagTone.Teal, TopicTagTone.Green, TopicTagTone.Primary, TopicTagTone.Amber, TopicTagTone.Accent)
    private val PREFIX = Regex("^(feat|fix|perf|refactor|style|research|docs|chore|test|build|ci|revert)(\\([^)]*\\))?!?\\s*[:：]\\s*", RegexOption.IGNORE_CASE)

    private fun toneOf(name: String): TopicTagTone {
        PRESETS.firstOrNull { it.name == name }?.let { return it.tone }
        var h = 0L
        var i = 0
        while (i < name.length) {
            val c = name[i]
            val pair = c.isHighSurrogate() && i + 1 < name.length && name[i + 1].isLowSurrogate()
            val cp = if (pair) ((c.code - 0xD800) shl 10) + (name[i + 1].code - 0xDC00) + 0x10000 else c.code
            h = (h * 31 + cp) and 0xFFFFFFFFL
            i += if (pair) 2 else 1
        }
        return SERIES[(h % SERIES.size).toInt()]
    }

    fun of(title: String, tag: String?): TopicTag {
        val own = tag?.trim().orEmpty()
        if (own.isNotEmpty()) return TopicTag(own, toneOf(own))
        val m = PREFIX.find(title.trim())
        val hit = m?.let { r -> PRESETS.firstOrNull { r.groupValues[1].lowercase() in it.prefixes } }
            ?: PRESETS.reversed().firstOrNull { p -> p.words.any { it in title } }
        return hit?.let { TopicTag(it.name, it.tone, auto = true) } ?: TopicTag(NONE, TopicTagTone.Muted, auto = true)
    }

    fun full(title: String): String = title.trim().replace(PREFIX, "").ifEmpty { title.trim() }

    fun short(title: String, max: Int = SHORT_MAX): String {
        var s = title.trim().replace(PREFIX, "")
        s = s.replace(Regex("\\s*\\(#\\d+\\)\\s*$"), "").replace(Regex("\\s*[(（][^()（）]*[)）]\\s*$"), "").trim()
        val cut = s.indexOfFirst { it == ':' || it == '：' || it == '·' || it == ',' || it == '，' }
        if (cut >= 4) s = s.substring(0, cut).trim()
        if (s.isEmpty()) s = title.trim()
        val cs = s.cpList()
        return if (cs.size > max) cs.take(max).joinToString("") + "…" else s
    }

    private fun String.cpList(): List<String> {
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
    /** 长按卡里点 "点一下加载": 取一次这个议题 (只在用户点了才发), 取到后 info 带上 goal / now。 */
    fun load(info: TopicRefInfo) = Unit
}

val LocalTopicRefs = staticCompositionLocalOf<TopicRefSource?> { null }

/** 具名切点 (#1782, 同协议 POINT_MESSAGE_TOPICREF): 消息正文里 议题#号 的画法; core: KitTopicRef 胶囊。 */
const val POINT_MESSAGE_TOPICREF = "ui.chat.message.topicref"
const val TOPIC_REF_TAG = "topic-ref"
/** 具名切点 (#1838, 同协议 POINT_MESSAGE_TOPICREF_CARD): 长按卡的画法; core: KitTopicRefCard。 */
const val POINT_MESSAGE_TOPICREF_CARD = "ui.chat.message.topicref.card"
const val TOPIC_REF_CARD_TAG = "topic-ref-card"

private object RefSize {
    val padH = 6.dp
    val gap = 4.dp
    val linkGap = 2.dp
    // 胶囊最宽多少: 气泡窄时标题省略, 不撑出气泡
    val maxW = 200.dp
    // 分类 + 短标题 (#1838) 多一个分类块, 放宽一些
    val tagMaxW = 260.dp
    val blockRadius = 6.dp
    val dot = 6.dp
    const val TAG_EM = 0.86f
    const val DOT_SHORT = 14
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

/** 分类色 (同 Web TAG_COLOR): 预设与自定义取 chartPalette 同序 (蓝, 琥珀, 青, 品红, 绿), 修复取危险色, 未分类弱色。 */
@Composable
fun topicTagColor(t: TopicTag): Color = when (t.tone) {
    TopicTagTone.Primary -> chartPalette().of(0)
    TopicTagTone.Amber -> chartPalette().of(1)
    TopicTagTone.Teal -> chartPalette().of(2)
    TopicTagTone.Accent -> chartPalette().of(3)
    TopicTagTone.Green -> chartPalette().of(4)
    TopicTagTone.Danger -> Aioa.colors.danger
    TopicTagTone.Muted -> Aioa.colors.textSecondary
}

private fun statusIcon(s: TopicRefStatus) = if (s == TopicRefStatus.Done) "topic-done" else "topic"

/** 分类块 (胶囊里与长按卡里同一个): 分类色淡底 + 分类色字; mine (自己气泡) 时跟气泡字色。 */
@Composable
fun KitTopicTag(tag: TopicTag, style: TextStyle, modifier: Modifier = Modifier, fg: Color? = null) {
    val color = fg ?: topicTagColor(tag)
    Box(modifier.background(color.copy(alpha = 0.18f)).padding(horizontal = 5.dp), contentAlignment = Alignment.Center) {
        BasicText(tag.name, style = style.copy(color = color, fontWeight = FontWeight.SemiBold), maxLines = 1)
    }
}

/** 点了打开, 长按出议题卡 (#1838); 胶囊在消息里时先吃掉长按, 不触发消息菜单。 */
private fun Modifier.refGestures(onClick: () -> Unit, onLong: () -> Unit): Modifier =
    pointerInput(onClick, onLong) { detectTapGestures(onLongPress = { onLong() }) { onClick() } }

/** 胶囊本身: fg 是正文色 (自己气泡里跟气泡字色), 号用正文色, 标题用次要色; 放弃的号与标题加删除线; mine 是自己的气泡 (分类块跟气泡字色)。 */
@Composable
fun KitTopicRef(info: TopicRefInfo, style: TextStyle, fg: Color, onClick: () -> Unit, modifier: Modifier = Modifier, look: TopicRefLook = TopicRefLook.DEFAULT, mine: Boolean = false) {
    var peek by remember { mutableStateOf(false) }
    val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
    val small = style.copy(fontSize = size * RefSize.TEXT_EM, lineHeight = size * RefSize.LINE_EM)
    val gone = info.status == TopicRefStatus.Dropped
    val strike = if (gone) TextDecoration.LineThrough else null
    val iconDp = with(LocalDensity.current) { (size * RefSize.ICON_EM).toDp() }
    val tone = refTone(info.status)
    val tag = TopicTags.of(info.title, info.tag)
    val gestures = Modifier.refGestures(onClick) { peek = true }
    val desc = "议题 #${info.id} ${tag.name} ${info.title} ${info.status.text}"
    if (peek) KitTopicRefSheet(info, onOpen = { peek = false; onClick() }, onClose = { peek = false })
    when (look) {
        TopicRefLook.Link -> Row(
            modifier.fillMaxSize().then(gestures)
                .semantics { role = Role.Button; contentDescription = desc }
                .testTag(TOPIC_REF_TAG),
            horizontalArrangement = Arrangement.spacedBy(RefSize.linkGap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(statusIcon(info.status), tone, iconDp)
            BasicText("${TopicRefs.WORD}#${info.id}", style = style.copy(color = tone, fontWeight = FontWeight.Medium, textDecoration = if (gone) TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough)) else TextDecoration.Underline), maxLines = 1)
        }
        TopicRefLook.Tag -> Row(
            modifier.fillMaxSize()
                .clip(RoundedCornerShape(RefSize.blockRadius))
                .border(RefSize.border, fg.copy(alpha = 0.22f), RoundedCornerShape(RefSize.blockRadius))
                .background(fg.copy(alpha = 0.05f), RoundedCornerShape(RefSize.blockRadius))
                .then(gestures)
                .semantics { role = Role.Button; contentDescription = desc }
                .testTag(TOPIC_REF_TAG),
            horizontalArrangement = Arrangement.spacedBy(RefSize.gap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            KitTopicTag(tag, small.copy(fontSize = size * RefSize.TAG_EM), Modifier.fillMaxHeight(), fg = if (mine) fg else null)
            Icon(statusIcon(info.status), tone, iconDp)
            BasicText(TopicTags.short(info.title), Modifier.weight(1f, fill = false).padding(end = RefSize.padH), style = small.copy(color = if (gone) Aioa.colors.textSecondary else fg, fontWeight = FontWeight.Medium, textDecoration = strike), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        TopicRefLook.Dot -> Row(
            modifier.fillMaxSize()
                .clip(RoundedCornerShape(50))
                .border(RefSize.border, fg.copy(alpha = 0.22f), RoundedCornerShape(50))
                .background(fg.copy(alpha = 0.05f), RoundedCornerShape(50))
                .then(gestures)
                .semantics { role = Role.Button; contentDescription = desc }
                .testTag(TOPIC_REF_TAG)
                .padding(horizontal = RefSize.padH),
            horizontalArrangement = Arrangement.spacedBy(RefSize.gap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val color = if (mine) fg else topicTagColor(tag)
            Box(Modifier.size(RefSize.dot).background(color, RoundedCornerShape(50)))
            BasicText(tag.name, style = small.copy(fontSize = size * RefSize.TAG_EM, color = color, fontWeight = FontWeight.SemiBold), maxLines = 1)
            BasicText(TopicTags.short(info.title, RefSize.DOT_SHORT), Modifier.weight(1f, fill = false), style = small.copy(color = if (gone) Aioa.colors.textSecondary else fg, fontWeight = FontWeight.Medium, textDecoration = strike), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (info.status == TopicRefStatus.Done) Icon(statusIcon(info.status), tone, iconDp)
        }
        else -> Row(
            modifier.fillMaxSize()
                .clip(RoundedCornerShape(50))
                .border(RefSize.border, fg.copy(alpha = 0.22f), RoundedCornerShape(50))
                .background(fg.copy(alpha = 0.05f), RoundedCornerShape(50))
                .then(gestures)
                .semantics { role = Role.Button; contentDescription = desc }
                .testTag(TOPIC_REF_TAG)
                .padding(horizontal = RefSize.padH),
            horizontalArrangement = Arrangement.spacedBy(RefSize.gap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(statusIcon(info.status), tone, iconDp)
            BasicText("#${info.id}", style = small.copy(color = if (gone) Aioa.colors.textSecondary else fg, fontWeight = FontWeight.Medium, textDecoration = strike), maxLines = 1)
            if (look == TopicRefLook.Pill) BasicText(TopicRefs.title(info.title), Modifier.weight(1f, fill = false), style = small.copy(color = fg.copy(alpha = 0.62f), textDecoration = strike), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** 长按卡 (#1838, 切点 ui.chat.message.topicref.card, 同 Web 悬浮卡): 底部弹层里画 [KitTopicRefCard]; 内容段按 LocalTopicRefBody, 只用本地已有的, 点了才取。 */
@Composable
fun KitTopicRefSheet(info: TopicRefInfo, onOpen: () -> Unit, onClose: () -> Unit) {
    val src = LocalTopicRefs.current
    val clip = LocalClipboardManager.current
    // 取过之后从来源读新版 (带 goal / now)
    val cur = src?.info(info.id) ?: info
    KitOverlay(onClose, KitOverlayKind.Sheet) {
        KitTopicRefCard(
            cur,
            body = LocalTopicRefBody.current,
            onLoad = { src?.load(cur) },
            onOpen = onOpen,
            onCopy = { clip.setText(AnnotatedString("${TopicRefs.WORD}#${cur.id}")); onClose() },
            modifier = Modifier.padding(20.dp),
        )
    }
}

/** 议题卡内容: 分类, 状态, 所在群, 完整标题 (去类型前缀), 议题#号; 内容段 (目标 / 现在) 按 body, 本地没有时 "点一下加载"; 打开 与 复制引用。 */
@Composable
fun KitTopicRefCard(info: TopicRefInfo, body: TopicRefBody, onLoad: () -> Unit, onOpen: () -> Unit, onCopy: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val gone = info.status == TopicRefStatus.Dropped
    val tag = TopicTags.of(info.title, info.tag)
    val text = TextStyle(fontSize = 13.sp, lineHeight = 19.sp)
    Column(modifier.fillMaxWidth().testTag(TOPIC_REF_CARD_TAG), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KitTopicTag(tag, text.copy(fontSize = 12.sp), Modifier.clip(RoundedCornerShape(4.dp)).padding(vertical = 1.dp))
            Row(Modifier.clip(RoundedCornerShape(4.dp)).background(c.textSecondary.copy(alpha = 0.12f)).padding(horizontal = 6.dp, vertical = 1.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Icon(statusIcon(info.status), refTone(info.status), 13.dp)
                BasicText(info.status.text, style = text.copy(fontSize = 12.sp, color = refTone(info.status)))
            }
            info.roomName?.let { Text(it, c.textSecondary, 12, Modifier.weight(1f), maxLines = 1) }
        }
        BasicText(TopicTags.full(info.title), style = TextStyle(fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, color = if (gone) c.textSecondary else c.text, textDecoration = if (gone) TextDecoration.LineThrough else null))
        Text("${TopicRefs.WORD}#${info.id}", c.textSecondary, 12)
        if (body == TopicRefBody.Local) {
            if (info.goal == null) Row(verticalAlignment = Alignment.CenterVertically) {
                Text("内容还没加载过", c.textSecondary, 13, Modifier.weight(1f))
                HxButton("点一下加载", onLoad, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            } else Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("目标: ${info.goal}", c.text, 13, maxLines = 3)
                info.now?.let { Text("${if (info.status == TopicRefStatus.Open) "现在" else "结论"}: $it", c.text, 13, maxLines = 3) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("打开议题", onOpen, size = HxButtonSize.Sm)
            HxButton("复制引用", onCopy, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
        }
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

/** 胶囊占位的尺寸按 分类 / 号 与 标题 量出来, 高度一行。 */
@Composable
fun rememberTopicRefInline(refs: Map<Long, TopicRefInfo>, style: TextStyle, fg: Color, mine: Boolean = false): Map<String, InlineTextContent> {
    if (refs.isEmpty()) return emptyMap()
    val src = LocalTopicRefs.current
    val look = LocalTopicRefLook.current
    val d = LocalDensity.current
    val measurer = rememberTextMeasurer()
    return remember(refs, style, fg, d, look, mine) {
        val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
        val small = style.copy(fontSize = size * RefSize.TEXT_EM)
        val tagStyle = small.copy(fontSize = size * RefSize.TAG_EM, fontWeight = FontWeight.SemiBold)
        refs.map { (id, info) ->
            val icon = with(d) { (size * RefSize.ICON_EM).toPx() }
            val tag = TopicTags.of(info.title, info.tag)
            val w = with(d) {
                when (look) {
                    TopicRefLook.Link -> icon + RefSize.linkGap.toPx() + measurer.measure("${TopicRefs.WORD}#$id", style.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                    TopicRefLook.Tag -> {
                        val tw = measurer.measure(tag.name, tagStyle, maxLines = 1).size.width + 10.dp.toPx()
                        val title = measurer.measure(TopicTags.short(info.title), small.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                        tw + (RefSize.gap * 2 + RefSize.padH + RefSize.border * 2).toPx() + icon + title
                    }
                    TopicRefLook.Dot -> {
                        val tw = measurer.measure(tag.name, tagStyle, maxLines = 1).size.width
                        val title = measurer.measure(TopicTags.short(info.title, RefSize.DOT_SHORT), small.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                        val done = if (info.status == TopicRefStatus.Done) icon + RefSize.gap.toPx() else 0f
                        (RefSize.padH * 2 + RefSize.gap * 2 + RefSize.border * 2 + RefSize.dot).toPx() + tw + title + done
                    }
                    else -> {
                        val num = measurer.measure("#$id", small.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width
                        val title = if (look == TopicRefLook.Pill) measurer.measure(TopicRefs.title(info.title), small, maxLines = 1).size.width + RefSize.gap.toPx() else 0f
                        (RefSize.padH * 2 + RefSize.gap + RefSize.border * 2).toPx() + icon + num + title
                    }
                }.coerceAtMost((if (look == TopicRefLook.Tag || look == TopicRefLook.Dot) RefSize.tagMaxW else RefSize.maxW).toPx()) + 2f
            }
            val h = with(d) { (size * RefSize.LINE_EM).toPx() }
            key(id) to InlineTextContent(Placeholder(with(d) { w.toSp() }, with(d) { h.toSp() }, PlaceholderVerticalAlign.TextCenter)) {
                KitTopicRef(info, style, fg, { src?.open(info) }, look = look, mine = mine)
            }
        }.toMap()
    }
}

// 预览用效果图同一批真实标题 (#1838): 新增 已结 / 改进 进行中 / 修复 已结 / 放弃
private val PREVIEW = listOf(
    TopicRefInfo(24890, "", "feat(topic): 议题引用聊天里可点击跳转+状态图标, 输入格式防冲突先出图例", TopicRefStatus.Done, roomName = "UI/UX产研大群"),
    TopicRefInfo(25914, "", "议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载", TopicRefStatus.Open, goal = "悬浮看到标题与状态, 主分类可自定义, 悬浮不额外请求", now = "实现中, Web 与安卓一起", roomName = "UI/UX产研大群"),
    TopicRefInfo(25102, "", "fix(web): 群聊与云 Agent 消息单个换行被吞, 长消息挤成一段", TopicRefStatus.Done, roomName = "UI/UX产研大群"),
    TopicRefInfo(25702, "", "hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定", TopicRefStatus.Dropped, roomName = "后端群"),
).associateBy { it.id }
private const val PREVIEW_OTHER = "这个跟 议题#24890 是一回事, 先看完 议题#25914 的图; 换行 议题#25102 修好了, 议题#25702 已经放弃"
private const val PREVIEW_MINE = "收到, 议题#25914 今晚出图"
private object PreviewSource : TopicRefSource {
    override fun info(id: Long) = PREVIEW[id]
    override fun want(id: Long) = Unit
    override fun open(info: TopicRefInfo) = Unit
}

/** 外观 → 议题引用 的预览 (#1782; #1838 真实标题, 长按看议题卡, 同 Web me/TopicRefPreview): 按选中的版式画一条别人的消息和一条自己的; 只看不跳转。 */
@Composable
fun KitTopicRefPreview(look: TopicRefLook, modifier: Modifier = Modifier, body: TopicRefBody = TopicRefBody.DEFAULT) {
    val style = TextStyle(fontSize = 15.sp, lineHeight = 22.sp)
    androidx.compose.runtime.CompositionLocalProvider(LocalTopicRefs provides PreviewSource, LocalTopicRefLook provides look, LocalTopicRefBody provides body) {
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
