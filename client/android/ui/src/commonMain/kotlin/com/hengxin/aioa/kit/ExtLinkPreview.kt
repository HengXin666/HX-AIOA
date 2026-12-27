// HX-UI: 无对应件。外部链接胶囊 (#1852) 的正文画法 (预览与截图用) 与 外观 → 外部链接 的预览, 同 Web me/ExtLinkPreview.tsx。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

// 预览用效果图同一批真实链接: #1836 带本机标题 (打开过 GitHub 页), #1782 不带
private const val P_PR = "https://github.com/HengXin666/HX-AIOA/pull/1836"
private const val P_ISSUE = "https://github.com/HengXin666/HX-AIOA/issues/1782"
private const val P_FILE = "https://github.com/HengXin666/HX-AIOA/blob/main/protocol/src/v1/topic-ref.ts#L7"
private const val P_DOC = "https://developers.cloudflare.com/durable-objects/"
private const val P_WEB = "https://deepwiki.com/HengXin666/HX-AIOA"
private const val P_GROUP = "https://aioa.woa.qzz.io/#/chat/100008"
private object PreviewLinks : ExtLinkSource {
    override val self = listOf("aioa.woa.qzz.io")
    override fun title(info: ExtLinkInfo) = if (info.key == "gh:HengXin666/HX-AIOA#1836") ExtLinkTitle("feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁", "open", "打开过的 GitHub 页 (本机)") else null
    override fun roomName(room: String) = if (room == "100008") "UI/UX产研大群" else null
}

private val URL_RE = Regex("https?://[^\\s\u3000-\u303F\uFF00-\uFFEF]+")
// 作者写了文字的链接 [文字](网址) 与裸链接 (#1991: 带文字的要露出真实域名, 预览与截图也要能画)
private val LINK_RE = Regex("\\[([^\\]\n]*)]\\((https?://[^)\\s]+)\\)|" + URL_RE.pattern)

/** 一段正文里的裸链接画成胶囊 (预览与截图用; 群聊正文走 app 的 MarkdownText, 同一套占位)。 */
@Composable
fun ExtLinkText(text: String, style: TextStyle, fg: Color, mine: Boolean = false, modifier: Modifier = Modifier) {
    val prefs = LocalExtLinkPrefs.current
    val self = LocalExtLinks.current?.self ?: emptyList()
    val found = remember(text, prefs, self) {
        LINK_RE.findAll(text).mapNotNull { m -> m.groupValues[2].ifEmpty { null }.let { url -> extLinkHit(url ?: m.value, if (url != null) m.groupValues[1] else null, prefs, self) }?.let { m to it } }.toList()
    }
    val inline = rememberExtLinkInline(found.map { it.second }, style, fg, mine)
    val linkColor = if (mine) fg else Aioa.colors.accent
    val s = remember(found, text, fg, prefs.look) {
        buildAnnotatedString {
            if (prefs.look == ExtLinkLook.Raw) {
                // 原样网址: 与改前一样整条带下划线
                var at = 0
                URL_RE.findAll(text).forEach { m ->
                    append(text.substring(at, m.range.first))
                    withStyle(SpanStyle(color = linkColor, fontWeight = FontWeight.Medium, textDecoration = TextDecoration.Underline)) { append(m.value) }
                    at = m.range.last + 1
                }
                append(text.substring(at))
                return@buildAnnotatedString
            }
            var at = 0
            found.forEach { (m, h) ->
                append(text.substring(at, m.range.first))
                appendExtLink(h, m.value)
                at = m.range.last + 1
            }
            append(text.substring(at))
        }
    }
    BasicText(s, modifier, style = style.copy(color = fg), inlineContent = inline)
}

/** 外观 → 外部链接 的预览 (同 Web me/ExtLinkPreview): 按选中的版式画一条别人的消息和一条自己的 (蓝气泡); 只看不跳转, 不发请求。 */
@Composable
fun KitExtLinkPreview(prefs: ExtLinkPrefs, modifier: Modifier = Modifier) {
    val style = TextStyle(fontSize = 15.sp, lineHeight = 24.sp)
    CompositionLocalProvider(LocalExtLinks provides PreviewLinks, LocalExtLinkPrefs provides prefs) {
        Column(modifier.testTag(EXT_LINK_PREVIEW_TAG), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val other = liuliBubbleMaterial(false)
            val mine = liuliBubbleMaterial(true)
            Box(Modifier.background(other.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
                ExtLinkText("需求在 $P_ISSUE , 实现合进了 $P_PR ; 正则看 $P_FILE , DO 看 $P_DOC , 概览 $P_WEB", style, other.fg)
            }
            Box(Modifier.align(Alignment.End).background(mine.bg, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
                ExtLinkText("收到, $P_PR 我看下, 讨论挪到 $P_GROUP 了", style, mine.fg, mine = true)
            }
            Text("全在本机算, 不发请求, 消息里存的仍是原网址", Aioa.colors.textSecondary, 12)
        }
    }
}
