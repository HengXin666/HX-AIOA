// 对齐 HX-UI CodeBlock (@hx/ui/agent): 只读代码块, 标题栏 (文件名 + 语言名), 行号, 等宽不换行可横滑; yaml 轻量高亮 (键, 字符串, 数字与布尔, 注释)
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val CODE_SP = 12
private const val LINE_HEIGHT = 1.5f
private const val YAML = "yaml"
private val KEY_RE = Regex("""^(\s*(?:-\s+)?)([^\s#:"'][^#:]*?|"[^"]*"|'[^']*')(:)(?=\s|$)""")
private val DASH_RE = Regex("""^\s*-\s+""")
private val SCALAR_RE = Regex("""^(?:-?\d+(?:\.\d+)?|true|false|null|yes|no|on|off|~)$""", RegexOption.IGNORE_CASE)
private const val WORD_JOINER = '\u2060'

private fun isCjk(ch: Char) = ch in '\u3400'..'\u9FFF' || ch in '\uF900'..'\uFAFF' || ch in '\u3040'..'\u30FF' || ch in '\uAC00'..'\uD7AF'

/**
 * 自动换行时中文词不从中间断 (#572, 同 Web KitCopy 的 keep-all): 相邻两个汉字 (假名, 谚文) 之间插不可见的词连接符 U+2060,
 * 只在空格, 标点和放不下的长网址里断行; 只改显示, 复制的仍是原文。
 */
fun keepCjkWords(s: String): String = buildString(s.length + s.length / 2) {
    s.forEachIndexed { i, ch ->
        if (i > 0 && isCjk(ch) && isCjk(s[i - 1])) append(WORD_JOINER)
        append(ch)
    }
}

/** 高亮用到的四种颜色, 取自令牌 (亮暗主题各自的语义色)。 */
data class CodeColors(val key: Color, val string: Color, val scalar: Color, val comment: Color)

/** 一行 yaml 的着色 (纯函数, 单测直接测): 行首的键, 引号字符串, 数字 / 布尔 / null, # 注释。 */
fun highlightYaml(line: String, colors: CodeColors): AnnotatedString = buildAnnotatedString {
    var rest = line
    val hash = commentAt(rest)
    val comment = if (hash >= 0) rest.substring(hash) else ""
    if (hash >= 0) rest = rest.substring(0, hash)
    KEY_RE.find(rest)?.let { m ->
        append(m.groupValues[1])
        withStyle(SpanStyle(color = colors.key, fontWeight = FontWeight.Medium)) { append(m.groupValues[2]) }
        append(m.groupValues[3])
        rest = rest.substring(m.value.length)
    }
    DASH_RE.find(rest)?.let { append(it.value); rest = rest.substring(it.value.length) }
    val v = rest.trim()
    val tone = when {
        v.length >= 2 && (v.first() == '"' || v.first() == '\'') -> colors.string
        v.isNotEmpty() && SCALAR_RE.matches(v) -> colors.scalar
        else -> null
    }
    if (tone == null) append(rest) else {
        val at = rest.indexOf(v)
        append(rest.substring(0, at))
        withStyle(SpanStyle(color = tone)) { append(v) }
        append(rest.substring(at + v.length))
    }
    if (comment.isNotEmpty()) withStyle(SpanStyle(color = colors.comment)) { append(comment) }
}

// # 在行首或空白后才算注释 (不在引号里)
private fun commentAt(s: String): Int {
    var quote: Char? = null
    s.forEachIndexed { i, ch ->
        when {
            quote != null -> if (ch == quote) quote = null
            ch == '"' || ch == '\'' -> quote = ch
            ch == '#' && (i == 0 || s[i - 1].isWhitespace()) -> return i
        }
    }
    return -1
}

/**
 * 只读代码块: 上面一条标题栏 (标题, 右侧语言名), 下面左行号右代码, 不自动换行 (长行横滑)。
 * language 为 yaml 时着色, 其余原样; 放进可纵向滚动的页面里时整块随页面滚。wrap 为 true 时长行自动换行 (接入语这类长句), 不横滑, 中文词不拆开 ([keepCjkWords]); border 给了就换边色 (KitCopy 复制后的成功色边)。
 */
@Composable
fun CodeBlock(code: String, modifier: Modifier = Modifier, title: String? = null, language: String? = null, lineNumbers: Boolean = true, wrap: Boolean = false, border: Color? = null) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(HxUi.Radius.md)
    val colors = CodeColors(c.accent, c.success, c.warning, c.textSecondary)
    val lines = remember(code) { code.trimEnd('\n').split('\n') }
    val body = remember(code, colors, language, wrap) {
        if (language?.lowercase() != YAML) AnnotatedString(lines.joinToString("\n").let { if (wrap) keepCjkWords(it) else it })
        else buildAnnotatedString { lines.forEachIndexed { i, l -> if (i > 0) append('\n'); append(highlightYaml(l, colors)) } }
    }
    val style = TextStyle(color = c.text, fontSize = CODE_SP.sp, fontFamily = FontFamily.Monospace, lineHeight = (CODE_SP * LINE_HEIGHT).sp)
    Column(modifier.fillMaxWidth().clip(shape).background(c.surfaceAlt).border(1.dp, border ?: c.border, shape)) {
        if (title != null || language != null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(title.orEmpty(), c.textSecondary, CODE_SP, Modifier.weight(1f))
                language?.let { Text(it, c.textSecondary, 11) }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (lineNumbers) BasicText((1..lines.size).joinToString("\n"), Modifier.padding(start = 12.dp), style = style.copy(color = c.textSecondary))
            val scroll = if (wrap) Modifier else Modifier.horizontalScroll(rememberScrollState())
            BasicText(body, Modifier.weight(1f).then(scroll).padding(start = if (lineNumbers) 0.dp else 12.dp, end = 12.dp), style = style, softWrap = wrap)
        }
    }
}
