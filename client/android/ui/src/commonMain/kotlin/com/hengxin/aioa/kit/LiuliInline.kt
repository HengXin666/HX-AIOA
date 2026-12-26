// HX-UI: 无对应件。气泡里的行内 Markdown 与 @ (qqnt-liuli-theme renderer/index.js llInlineMarkdown / llAtPass, assets/markdown.css): 行内代码胶囊, 粗体, 斜体, 删除线, 剧透, @别人 / @我。
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

enum class InlineMark { Code, Bold, Italic, Strike, Spoiler, AtOther, AtMe }

@Immutable
data class InlineSpan(val start: Int, val end: Int, val mark: InlineMark)

/** 去掉标记后的正文与各段的位置 (位置指向 text)。 */
@Immutable
data class InlineDoc(val text: String, val spans: List<InlineSpan>)

/** @全体成员 也算 @我 (llAtPass: atType 1)。 */
const val AT_ALL = "全体成员"

// index.js LL_MD_TRIGGER: 没有任何标记就原样显示
private val MD_TRIGGER = Regex("`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*|\\*[^*\\s][^*\\n]*\\*|~~[^~\\n]+~~|\\|\\|[^|\\n]+\\|\\|")
// llInlineMarkdown 的替换顺序: 代码, 粗体, 斜体, 删除线, 剧透
private val MD_RULES = listOf(
    Regex("`([^`\\n]+)`") to InlineMark.Code,
    Regex("\\*\\*([^*\\n]+)\\*\\*") to InlineMark.Bold,
    Regex("\\*([^*\\s][^*\\n]*)\\*") to InlineMark.Italic,
    Regex("~~([^~\\n]+)~~") to InlineMark.Strike,
    Regex("\\|\\|([^|\\n]+)\\|\\|") to InlineMark.Spoiler,
)
// 行首或空白后的 @名字, 名字到空白或标点为止 (App 插入的是 "@名字 "; 标点同协议 MENTION_STOP_CHARS, 全角 ＠ 同 @, #1781)
private val AT = Regex("(?<![^\\s])[@＠]([^\\s@＠" + MENTION_STOP_CHARS.replace("\\", "\\\\").replace("]", "\\]") + "]+)")

/** 按源码的顺序逐条替换; 后面的规则照样作用在前面规则留下的正文上 (与字符串替换同语义)。me = 自己的名字。 */
fun parseInline(src: String, me: String? = null, names: List<String> = emptyList()): InlineDoc {
    var text = src
    val spans = mutableListOf<InlineSpan>()
    if (MD_TRIGGER.containsMatchIn(src)) for ((re, mark) in MD_RULES) {
        val found = re.findAll(text).toList()
        if (found.isEmpty()) continue
        val cut = mutableListOf<IntRange>()
        val added = mutableListOf<InlineSpan>()
        val sb = StringBuilder()
        var last = 0
        for (m in found) {
            val g = m.groups[1]!!.range
            sb.append(text, last, m.range.first)
            val start = sb.length
            sb.append(text, g.first, g.last + 1)
            added += InlineSpan(start, sb.length, mark)
            cut += m.range.first until g.first
            cut += g.last + 1 until m.range.last + 1
            last = m.range.last + 1
        }
        sb.append(text, last, text.length)
        fun map(i: Int) = i - cut.sumOf { r -> (minOf(i, r.last + 1) - r.first).coerceAtLeast(0) }
        spans.replaceAll { it.copy(start = map(it.start), end = map(it.end)) }
        spans += added
        text = sb.toString()
    }
    val code = spans.filter { it.mark == InlineMark.Code }
    // 消息 mentions 对应的名字先整段占位 (#661), 带同名序号, 紧跟中文或标点也只占名字 (mentionAt, 同服务端与 Web, #1781); 余下的 @ 再按空白切
    val sorted = names.filter { it.isNotBlank() }.distinct().sortedByDescending { it.length }
    val named = mutableListOf<IntRange>()
    var i = 0
    while (i < text.length) {
        val n = if (isAt(text[i]) && code.none { i in it.start until it.end }) mentionAt(text, i, sorted) else 0
        if (n > 0) {
            val name = sorted.first { text.regionMatches(i + 1, it, 0, it.length, ignoreCase = true) }
            spans += InlineSpan(i, i + n, if (name == AT_ALL || name == me) InlineMark.AtMe else InlineMark.AtOther)
            named += i until i + n
            i += n
        } else i++
    }
    AT.findAll(text).forEach { m ->
        if (code.any { m.range.first < it.end && it.start <= m.range.last }) return@forEach
        if (named.any { m.range.first <= it.last && it.first <= m.range.last }) return@forEach
        val name = m.groupValues[1]
        val mine = name == AT_ALL || (me != null && name == me)
        spans += InlineSpan(m.range.first, m.range.last + 1, if (mine) InlineMark.AtMe else InlineMark.AtOther)
    }
    return InlineDoc(text, spans.filter { it.end > it.start }.sortedBy { it.start })
}

/** markdown.css 的尺寸 (CSS px 按 dp)。 */
private object InlineSize {
    // code: margin 0 2px, padding 1px 5px, 0.92em, 圆角 --ll-radius-sm 6, 底 tint 0.14
    val codeMargin = 2.dp
    val codePad = 5.dp
    val codePadV = 1.dp
    const val CODE_EM = 0.92f
    val codeRadius = 6.dp
    const val CODE_ALPHA = 0.14f
    // @我: padding 0 4px, 圆角 6
    val atPad = 4.dp
    val atRadius = 6.dp
    // 剧透: padding 0 4px, 圆角 4, 底 tint 0.12, blur(4px), filter 120ms ease
    val spoilerPad = 4.dp
    val spoilerRadius = 4.dp
    const val SPOILER_ALPHA = 0.12f
    const val SPOILER_BLUR = 4f
    const val SPOILER_MS = 120
    // 一行字的内容区 (行高之外): 上沿与下沿占字号的比例
    const val ASCENT = 0.95f
    const val DESCENT = 0.28f
}

/** 剧透块的测试标记。 */
const val SPOILER_TAG = "liuli-spoiler"

// 胶囊两侧的留白: 一个不换行空格 (U+00A0, 与相邻的字粘在一起不断行), 字号压到最小, 宽度靠字距撑出
private const val PAD = "\u00A0"
private val PAD_FONT = 1.sp

private class Chip(val from: Int, val to: Int, val margin: Dp, val color: Color, val radius: Dp, val em: Float, val padV: Dp)

private class Built(val text: AnnotatedString, val chips: List<Chip>, val spoilers: List<AnnotatedString>)

/** 不带占位与底色的一段 (剧透里面用)。 */
private fun styleOf(mark: InlineMark, fg: Color, link: Color, c: LiuliChatColors): SpanStyle? = when (mark) {
    InlineMark.Code -> SpanStyle(fontFamily = FontFamily.Monospace, fontSize = InlineSize.CODE_EM.em)
    InlineMark.Bold -> SpanStyle(fontWeight = FontWeight.SemiBold)
    InlineMark.Italic -> SpanStyle(fontStyle = FontStyle.Italic)
    // del: 浏览器默认删除线, opacity 0.7
    InlineMark.Strike -> SpanStyle(color = fg.copy(alpha = 0.7f), textDecoration = TextDecoration.LineThrough)
    InlineMark.AtOther -> SpanStyle(color = link, fontWeight = FontWeight.Medium)
    InlineMark.AtMe -> SpanStyle(color = c.atMeFg, fontWeight = FontWeight.SemiBold)
    InlineMark.Spoiler -> null
}

private fun build(doc: InlineDoc, fg: Color, link: Color, c: LiuliChatColors, tint: Color, padCode: TextUnit, padAt: TextUnit, refs: Map<Int, TopicRefHit> = emptyMap()): Built {
    fun AnnotatedString.Builder.pad(mark: InlineMark) = withStyle(SpanStyle(fontSize = PAD_FONT, letterSpacing = if (mark == InlineMark.Code) padCode else padAt)) { append(PAD) }
    val b = AnnotatedString.Builder()
    val chips = mutableListOf<Chip>()
    val spoilers = mutableListOf<AnnotatedString>()
    val padded = setOf(InlineMark.Code, InlineMark.AtMe)
    val starts = IntArray(doc.spans.size) { -1 }
    val padStart = IntArray(doc.spans.size) { -1 }
    var i = 0
    val n = doc.text.length
    while (i <= n) {
        doc.spans.forEachIndexed { k, s ->
            if (s.end == i && starts[k] >= 0) {
                styleOf(s.mark, fg, link, c)?.let { b.addStyle(it, starts[k], b.length) }
                if (s.mark in padded) {
                    b.pad(s.mark)
                    chips += if (s.mark == InlineMark.Code) Chip(padStart[k], b.length - 1, InlineSize.codeMargin, tint.copy(alpha = InlineSize.CODE_ALPHA), InlineSize.codeRadius, InlineSize.CODE_EM, InlineSize.codePadV)
                    else Chip(padStart[k], b.length - 1, 0.dp, c.atMeBg, InlineSize.atRadius, 1f, 0.dp)
                }
            }
        }
        if (i == n) break
        val spoiler = doc.spans.indexOfFirst { it.mark == InlineMark.Spoiler && it.start == i }
        if (spoiler >= 0) {
            val s = doc.spans[spoiler]
            val inner = AnnotatedString.Builder(doc.text.substring(s.start, s.end))
            // 与剧透相交的段 (包括套在外面的粗体) 裁到剧透范围里
            doc.spans.forEach { o -> if (o !== s && o.start < s.end && o.end > s.start) styleOf(o.mark, fg, link, c)?.let { inner.addStyle(it, maxOf(o.start, s.start) - s.start, minOf(o.end, s.end) - s.start) } }
            b.appendInlineContent("s${spoilers.size}", doc.text.substring(s.start, s.end))
            spoilers += inner.toAnnotatedString()
            i = s.end
            continue
        }
        // 议题#号 (#1782): 看得到的换成胶囊占位
        val ref = refs[i]
        if (ref != null) {
            b.appendTopicRef(ref.id, doc.text.substring(ref.start, ref.end))
            i = ref.end
            continue
        }
        doc.spans.forEachIndexed { k, s ->
            if (s.start == i && s.mark != InlineMark.Spoiler) {
                if (s.mark in padded) {
                    padStart[k] = b.length
                    b.pad(s.mark)
                }
                starts[k] = b.length
            }
        }
        b.append(doc.text[i])
        i++
    }
    return Built(b.toAnnotatedString(), chips, spoilers)
}

/**
 * 气泡正文: 原样文字, 有标记时按 [parseInline] 排版。tint 是行内代码与剧透底的色 (markdown.css rgba(--ll-tint-rgb)), link 是 @别人 的色。
 * 剧透糊住, 按住时显示, 点一下保持显示 (再点糊回去); 没有模糊能力的设备 (安卓 12 以下) 用不透明亚克力盖住。
 */
@Composable
fun LiuliText(text: String, style: TextStyle, fg: Color, link: Color, tint: Color, me: String? = null, maxWidth: Dp = Dp.Infinity, at: List<String> = emptyList()) {
    val c = liuliChatColors()
    val doc = remember(text, me, at) { parseInline(text, me, at) }
    val known = topicRefsOf(text)
    // 行内代码与剧透里的号不认
    val refs = remember(doc, known) {
        if (known.isEmpty()) emptyMap()
        else TopicRefs.find(doc.text).filter { h -> h.id in known && doc.spans.none { (it.mark == InlineMark.Code || it.mark == InlineMark.Spoiler) && h.start < it.end && it.start < h.end } }.associateBy { it.start }
    }
    val refInline = rememberTopicRefInline(known, style, fg)
    if (doc.spans.isEmpty() && refs.isEmpty()) { BasicText(text, style = style); return }
    val d = LocalDensity.current
    val built = remember(doc, fg, link, c, tint, d, refs) {
        with(d) { build(doc, fg, link, c, tint, (InlineSize.codeMargin + InlineSize.codePad).toSp(), InlineSize.atPad.toSp(), refs) }
    }
    val measurer = rememberTextMeasurer()
    val inline = remember(built, style, d, maxWidth) {
        val limit = if (maxWidth == Dp.Infinity) Constraints.Infinity else with(d) { (maxWidth - InlineSize.spoilerPad * 2).roundToPx() }
        built.spoilers.mapIndexed { k, s ->
            val m = measurer.measure(s, style, constraints = Constraints(maxWidth = limit.coerceAtLeast(1)))
            val w = with(d) { (m.size.width.toDp() + InlineSize.spoilerPad * 2).toSp() }
            "s$k" to InlineTextContent(Placeholder(w, with(d) { m.size.height.toDp().toSp() }, PlaceholderVerticalAlign.TextCenter)) { Spoiler(s, style, tint) }
        }.toMap()
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    BasicText(
        built.text,
        Modifier.drawBehind { layout?.let { l -> built.chips.forEach { chip -> drawChip(l, chip, style.fontSize.toPx()) } } },
        style = style,
        onTextLayout = { layout = it },
        inlineContent = inline + refInline,
    )
}

/** 底色块: 从开头占位的左缘 + margin 到结尾占位的右缘 - margin, 换行时逐行画; 高度是字的内容区加上下 padding。 */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawChip(l: TextLayoutResult, chip: Chip, fontPx: Float) {
    if (chip.from < 0 || chip.to >= l.layoutInput.text.length) return
    val first = l.getLineForOffset(chip.from)
    val last = l.getLineForOffset(chip.to)
    val margin = chip.margin.toPx()
    val em = fontPx * chip.em
    for (line in first..last) {
        val left = if (line == first) l.getBoundingBox(chip.from).left + margin else l.getLineLeft(line)
        val right = if (line == last) l.getBoundingBox(chip.to).right - margin else l.getLineRight(line)
        val base = l.getLineBaseline(line)
        val top = base - em * InlineSize.ASCENT - chip.padV.toPx()
        val bottom = base + em * InlineSize.DESCENT + chip.padV.toPx()
        if (right > left) drawRoundRect(chip.color, Offset(left, top), Size(right - left, bottom - top), CornerRadius(chip.radius.toPx()))
    }
}

@Composable
private fun Spoiler(text: AnnotatedString, style: TextStyle, tint: Color) {
    var pressed by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    val hidden by animateFloatAsState(if (pressed || shown) 0f else 1f, liuliSpec(tween(InlineSize.SPOILER_MS, easing = LiuliMotion.cssEase)), label = "spoiler")
    val cover = Aioa.colors.acrylic.copy(alpha = 1f)
    val blur = remember(hidden, cover) {
        HazeBlurStyle {
            blurRadius(cssBlur(InlineSize.SPOILER_BLUR) * hidden)
            fallbackColorEffect(HazeColorEffect.tint(cover.copy(alpha = hidden)))
        }
    }
    Box(
        Modifier.fillMaxSize()
            .then(if (hidden > 0f) Modifier.hazeBlur(HazeInput.Content, blur) else Modifier)
            .clip(RoundedCornerShape(InlineSize.spoilerRadius))
            .background(tint.copy(alpha = InlineSize.SPOILER_ALPHA))
            .testTag(SPOILER_TAG)
            .semantics { role = Role.Button; stateDescription = if (shown) "剧透已显示" else "剧透"; onClick { shown = !shown; true } }
            .pointerInput(Unit) { detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { shown = !shown }) }
            .padding(horizontal = InlineSize.spoilerPad),
    ) { BasicText(text, style = style) }
}
