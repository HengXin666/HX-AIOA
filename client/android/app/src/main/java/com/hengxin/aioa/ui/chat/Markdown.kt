package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.background
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.Hairline
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.ExtLinkHit
import com.hengxin.aioa.kit.ExtLinkPrefs
import com.hengxin.aioa.kit.LocalExtLinkPrefs
import com.hengxin.aioa.kit.LocalExtLinks
import com.hengxin.aioa.kit.appendExtLink
import com.hengxin.aioa.kit.extLinkHit
import com.hengxin.aioa.kit.rememberExtLinkInline
import com.hengxin.aioa.kit.TopicRefInfo
import com.hengxin.aioa.kit.TopicRefs
import com.hengxin.aioa.kit.appendTopicRef
import com.hengxin.aioa.kit.isAt
import com.hengxin.aioa.kit.rememberTopicRefInline
import com.hengxin.aioa.kit.topicRefsOf
import com.hengxin.aioa.kit.mentionAt
import com.hengxin.aioa.proto.LinkRoute
import com.hengxin.aioa.proto.plainLine

/** Markdown 的块: 只支持聊天里常见的写法, 解析结果按文本缓存。 */
sealed interface MdBlock {
    data class Para(val text: String) : MdBlock
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Quote(val lines: List<String>) : MdBlock
    data class Bullets(val items: List<Pair<String, String>>) : MdBlock
    data class Code(val text: String) : MdBlock
    data object Rule : MdBlock
}

/** 渲染用到的颜色, 由气泡决定。 */
/** at: 要高亮的 @名字 (#131), 长的在前。 */
/** refs: 正文里看得到的 议题#号 (#1782), 画成胶囊占位; 由 MarkdownText 按 LocalTopicRefs 填, 调用方不用给。 */
/** ext: 外链胶囊的版式与开关 (#1852), null = 照旧画原文 (第二期入口); self: 本站域名; 都由 MarkdownText 按 LocalExtLinkPrefs / LocalExtLinks 填。 */
data class MdColors(val text: Color, val muted: Color, val link: Color, val codeBg: Color, val at: List<String> = emptyList(), val refs: Map<Long, TopicRefInfo> = emptyMap(), val ext: ExtLinkPrefs? = null, val self: List<String> = emptyList())

private const val FENCE = "```"
private const val MAX_HEADING = 6
private val BULLET = Regex("^\\s*([-*+]|\\d{1,3}[.)])\\s+(.*)$")
private val RULE = Regex("^\\s*([-*_])(\\s*\\1){2,}\\s*$")
private val HEADING = Regex("^(#{1,6})\\s+(.*)$")
private const val LINK_PRESS_ALPHA = 0.18f
private const val BARE_HEADS = "hHwWgG"
private val CODE_SHAPE = RoundedCornerShape(AioaShape.tag)
private val RULE_W = 120.dp

fun parseMarkdown(src: String): List<MdBlock> {
    val out = ArrayList<MdBlock>()
    val lines = src.replace("\r\n", "\n").split('\n')
    var i = 0
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out.add(MdBlock.Para(para.toString().trimEnd()))
        para.clear()
    }
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trimStart()
        when {
            trimmed.startsWith(FENCE) -> {
                flush()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith(FENCE)) code.appendLine(lines[i++])
                out.add(MdBlock.Code(code.toString().trimEnd('\n')))
            }
            line.isBlank() -> flush()
            RULE.matches(line) -> { flush(); out.add(MdBlock.Rule) }
            HEADING.matches(trimmed) -> {
                flush()
                val m = HEADING.find(trimmed)!!
                out.add(MdBlock.Heading(m.groupValues[1].length.coerceAtMost(MAX_HEADING), m.groupValues[2]))
            }
            trimmed.startsWith(">") -> {
                flush()
                val q = ArrayList<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) q.add(lines[i++].trimStart().removePrefix(">").removePrefix(" "))
                out.add(MdBlock.Quote(q))
                continue
            }
            BULLET.matches(line) -> {
                flush()
                val items = ArrayList<Pair<String, String>>()
                while (i < lines.size) {
                    val m = BULLET.find(lines[i]) ?: break
                    val mark = m.groupValues[1].let { if (it[0].isDigit()) it else "•" }
                    items.add(mark to m.groupValues[2])
                    i++
                }
                out.add(MdBlock.Bullets(items))
                continue
            }
            else -> { if (para.isNotEmpty()) para.append('\n'); para.append(line) }
        }
        i++
    }
    flush()
    return out
}

/**
 * 链接样式 (#1211): 链接色 + 中等字重 + 下划线, 自己的气泡里链接色等于正文色时靠加粗与下划线区分; 按下铺一层链接色淡底, 手指知道点中了。
 * 点了交给 LocalUriHandler (BrowserUriHandler → Browser.open → LinkRoute), 网页一律进内置浏览器。
 */
private fun linkStyles(c: MdColors) = TextLinkStyles(
    style = SpanStyle(color = c.link, fontWeight = if (c.link == c.text) FontWeight.Bold else FontWeight.Medium, textDecoration = TextDecoration.Underline),
    pressedStyle = SpanStyle(background = c.link.copy(alpha = LINK_PRESS_ALPHA)),
)

/** 行内: `代码`, **粗**, *斜*, ~~删除~~, [文字](链接), 裸链接 (http(s)://, www., github.com/, 到中文或全角标点为止)。 */
fun inlineMarkdown(src: String, c: MdColors): AnnotatedString = buildAnnotatedString {
    val links = linkStyles(c)
    // 议题#号 (#1782, 切点 ui.chat.message.topicref): 看得到的换成胶囊占位, 其余原样; 代码与链接文字里不认
    val refs = if (c.refs.isEmpty()) emptyMap() else TopicRefs.find(src).filter { it.id in c.refs }.associateBy { it.start }
    var i = 0
    while (i < src.length) {
        val ch = src[i]
        fun wrap(open: String, close: String = open, style: SpanStyle): Boolean {
            if (!src.startsWith(open, i)) return false
            val end = src.indexOf(close, i + open.length)
            if (end <= i + open.length) return false
            withStyle(style) { append(inlineMarkdown(src.substring(i + open.length, end), c)) }
            i = end + close.length
            return true
        }
        val bare = if (ch in BARE_HEADS) LinkRoute.bareAt(src, i) else null
        val ref = refs[i]
        when {
            ref != null -> { appendTopicRef(ref.id, src.substring(ref.start, ref.end)); i = ref.end }
            ch == '\\' && i + 1 < src.length -> { append(src[i + 1]); i += 2 }
            ch == '`' -> {
                val end = src.indexOf('`', i + 1)
                if (end > i) {
                    withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = c.codeBg)) { append(src.substring(i + 1, end)) }
                    i = end + 1
                } else { append(ch); i++ }
            }
            wrap("**", style = SpanStyle(fontWeight = FontWeight.Bold)) -> Unit
            wrap("__", style = SpanStyle(fontWeight = FontWeight.Bold)) -> Unit
            wrap("~~", style = SpanStyle(textDecoration = TextDecoration.LineThrough)) -> Unit
            ch == '*' && i + 1 < src.length && src[i + 1] != ' ' && wrap("*", style = SpanStyle(fontStyle = FontStyle.Italic)) -> Unit
            ch == '[' -> {
                val close = src.indexOf("](", i)
                val end = if (close > i) src.indexOf(')', close) else -1
                if (close > i && end > close) {
                    val url = src.substring(close + 2, end).trim()
                    val label = src.substring(i + 1, close)
                    // 外部链接 (#1852, 切点 ui.chat.message.link): 按外观里的版式换成胶囊占位, 作者写的文字当短名; 原样网址时照旧
                    val ext = c.ext?.let { extLinkHit(url, label, it, c.self) }
                    if (ext != null) appendExtLink(ext, src.substring(i, end + 1))
                    else withLink(LinkAnnotation.Url(url, links)) { append(inlineMarkdown(label, c.copy(refs = emptyMap()))) }
                    i = end + 1
                } else { append(ch); i++ }
            }
            bare != null -> {
                val ext = c.ext?.let { extLinkHit(bare, null, it, c.self) }
                if (ext != null) appendExtLink(ext, bare) else withLink(LinkAnnotation.Url(bare, links)) { append(bare) }
                i += bare.length
            }
            isAt(ch) && c.at.isNotEmpty() -> {
                val n = mentionAt(src, i, c.at)
                if (n > 0) {
                    withStyle(SpanStyle(color = c.link, fontWeight = FontWeight.SemiBold)) { append(src.substring(i, i + n)) }
                    i += n
                } else { append(ch); i++ }
            }
            else -> { append(ch); i++ }
        }
    }
}

private val MD_LINK = Regex("\\[([^\\]\n]*)]\\(([^)\\s]+)\\)")

/** 正文里的外链 (裸链接与 [文字](链接)), 按出现顺序; 与 inlineMarkdown 认法一致, 代码里的多认几个也只是用不上的占位。 */
private fun extHits(text: String, prefs: ExtLinkPrefs, self: List<String>): List<ExtLinkHit> {
    val out = ArrayList<ExtLinkHit>()
    MD_LINK.findAll(text).forEach { m -> extLinkHit(m.groupValues[2].trim(), m.groupValues[1], prefs, self)?.let(out::add) }
    var i = 0
    while (i < text.length) {
        val bare = if (text[i] in BARE_HEADS) LinkRoute.bareAt(text, i) else null
        if (bare != null) { extLinkHit(bare, null, prefs, self)?.let(out::add); i += bare.length } else i++
    }
    return out
}

/** extLinks: 外链画不画胶囊 (#1852 分期), 第二期入口 (云 Agent 对话, 信息流文章, 插件 readme) 传 false 照旧画原文。 */
@Composable
fun MarkdownText(text: String, colors: MdColors, modifier: Modifier = Modifier, extLinks: Boolean = true) {
    val blocks = remember(text) { parseMarkdown(text) }
    val refs = topicRefsOf(text)
    val prefs = LocalExtLinkPrefs.current.takeIf { extLinks && it.look != com.hengxin.aioa.kit.ExtLinkLook.Raw }
    val self = LocalExtLinks.current?.self ?: emptyList()
    val hits = remember(text, prefs, self) { prefs?.let { extHits(text, it, self) } ?: emptyList() }
    val c = colors.copy(refs = refs.ifEmpty { colors.refs }, ext = prefs, self = self)
    val body = com.hengxin.aioa.kit.LocalMessageBody.current
    val style = TextStyle(fontSize = body.sp.sp, lineHeight = body.line.sp)
    val inline = rememberTopicRefInline(refs, style, colors.text) + rememberExtLinkInline(hits, style, colors.text, mine = colors.link == colors.text)
    // 纯文本消息最常见, 直接一个 Text, 少一层布局
    val single = blocks.singleOrNull() as? MdBlock.Para
    if (single != null) {
        val s = remember(text, c) { inlineMarkdown(single.text, c) }
        Text(s, modifier, color = colors.text, fontSize = body.sp.sp, lineHeight = body.line.sp, inlineContent = inline)
        return
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        blocks.forEach { Block(it, c, inline) }
    }
}


@Composable
private fun Block(b: MdBlock, c: MdColors, inline: Map<String, InlineTextContent>) {
    val body = com.hengxin.aioa.kit.LocalMessageBody.current
    when (b) {
        is MdBlock.Para -> Text(inlineMarkdown(b.text, c), color = c.text, fontSize = body.sp.sp, lineHeight = body.line.sp, inlineContent = inline)
        is MdBlock.Heading -> Text(
            inlineMarkdown(b.text, c),
            color = c.text,
            fontWeight = FontWeight.SemiBold,
            fontSize = (body.sp + (MAX_HEADING - b.level).coerceAtMost(4)).sp,
            inlineContent = inline,
        )
        is MdBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(c.link, CODE_SHAPE))
            Column(Modifier.padding(start = 8.dp)) {
                MarkdownText(b.lines.joinToString("\n"), c.copy(text = c.muted, refs = emptyMap()), extLinks = c.ext != null)
            }
        }
        is MdBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            b.items.forEach { (mark, t) ->
                Row {
                    Text(mark, Modifier.padding(end = 6.dp), color = c.muted, fontSize = body.sp.sp)
                    Text(inlineMarkdown(t, c), color = c.text, fontSize = body.sp.sp, lineHeight = body.line.sp, inlineContent = inline)
                }
            }
        }
        is MdBlock.Code -> Box(Modifier.background(c.codeBg, CODE_SHAPE).horizontalScroll(rememberScrollState()).padding(8.dp)) {
            Text(b.text, color = c.text, fontFamily = FontFamily.Monospace, fontSize = 13.sp, softWrap = false)
        }
        MdBlock.Rule -> Hairline(Modifier.width(RULE_W))
    }
}

/** 列表和通知里用的一行摘要: 去掉 Markdown 与 HTML 标记。 */
fun plainPreview(src: String): String = plainLine(src)
