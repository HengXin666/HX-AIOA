// HX-UI: 无对应件。消息正文里一条外部链接的胶囊 (#1852, 同 Web ui/kit/ext-link.tsx 的 KitExtLink): 全在本机算, 不发请求; 点了照旧走 LocalUriHandler (ui.link.open → 内置浏览器), 长按出详情卡。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

/** 具名切点 (#1852, 同协议 POINT_MESSAGE_LINK): 消息正文里一条外部链接的画法; core: ExtLinks.of 拆字段 + 本机标题 + KitExtLink。 */
const val POINT_MESSAGE_LINK = "ui.chat.message.link"
/** 具名切点 (同协议 POINT_MESSAGE_LINK_CARD): 长按详情卡的画法; core: KitExtLinkCard。 */
const val POINT_MESSAGE_LINK_CARD = "ui.chat.message.link.card"
/** 具名切点 (同协议 POINT_EXT_LINK_RULES): 站点规则表; core: ExtLinks.RULES 逐条试。 */
const val POINT_EXT_LINK_RULES = "chat.link.rules"
const val EXT_LINK_TAG = "ext-link"
const val EXT_LINK_CARD_TAG = "ext-link-card"
const val EXT_LINK_PREVIEW_TAG = "ext-link-preview"

/** 版式 (同协议 EXT_LINK_LOOKS, 外观 → 外部链接, 默认胶囊): 胶囊 = 图标 + 短名 + 本机标题 (有才画); 紧凑 = 图标 + 短名; 文字链 = 图标 + 短名带下划线; 原样网址 = 改前的样子。 */
enum class ExtLinkLook(val key: String, val label: String) {
    Pill("pill", "胶囊 (推荐)"), Compact("compact", "紧凑"), Link("link", "文字链"), Raw("raw", "原样网址");

    companion object {
        val DEFAULT = Pill
        fun of(key: String?): ExtLinkLook = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 三个开关的名字 (同协议 EXT_LINK_SWITCH_TEXT, 两端同名同值, 默认都开)。 */
object ExtLinkSwitch {
    const val TITLE = "胶囊里带本机已有的标题"
    const val CARD = "长按显示链接详情"
    const val SITE = "本站链接 (群 / 议题) 画成站内胶囊"
}

/** 生效的版式与开关, App 根上按外观设置给。 */
@Immutable
data class ExtLinkPrefs(val look: ExtLinkLook = ExtLinkLook.DEFAULT, val title: Boolean = true, val card: Boolean = true, val site: Boolean = true)
val LocalExtLinkPrefs = staticCompositionLocalOf { ExtLinkPrefs() }

/** 图标种类 (同协议 ExtLinkKind), 内置字形, 不取 favicon。 */
enum class ExtLinkKind(val key: String, val text: String, val icon: String) {
    GhPr("gh-pr", "Pull Request", "git-pull-request"), GhIssue("gh-issue", "Issue", "circle-dot"), GhFile("gh-file", "文件", "file-code"),
    GhCommit("gh-commit", "提交", "git-commit-horizontal"), GhRun("gh-run", "Actions 运行", "circle-play"), GhRelease("gh-release", "发版", "tag"),
    GhRepo("gh-repo", "仓库", "folder"), GhUser("gh-user", "用户", "user"), Doc("doc", "文档", "book-open"),
    SiteChat("site-chat", "本站群", "messages-square"), SiteTopic("site-topic", "本站议题", "topic"), Web("web", "网页", "globe"),
}

/** 一条外部链接拆出来的字段 (同协议 ExtLink)。 */
@Immutable
data class ExtLinkInfo(
    val url: String, val kind: ExtLinkKind, val short: String, val sub: String? = null, val host: String = "", val path: String = "/",
    val key: String? = null, val repo: String? = null, val room: String? = null, val topic: Long? = null,
)

/** 本机标题: title 与它从哪来 (from), state 是 PR / issue 的状态 (open / merged / closed)。 */
@Immutable
data class ExtLinkTitle(val title: String, val state: String? = null, val from: String = "本机已加载的数据")

/** 本机数据: 标题 (打开过的 GitHub 页), 群名, 本站域名; 只读本机已有的, 没有就 null, 不发请求。 */
interface ExtLinkSource {
    val self: List<String>
    fun title(info: ExtLinkInfo): ExtLinkTitle?
    fun roomName(room: String): String? = null
}
val LocalExtLinks = staticCompositionLocalOf<ExtLinkSource?> { null }

/** 站点规则 (同协议 EXT_LINK_RULES, 单测读同一份 ext-link.cases.json)。 */
fun interface ExtLinkRule { fun match(u: ExtUrl, self: List<String>): ExtLinkInfo? }

/** 拆开的网址 (commonMain 没有 java.net, 自己拆): host 不含端口, hostPort 含端口, path 已解码。 */
@Immutable
data class ExtUrl(val href: String, val host: String, val hostPort: String, val path: String, val rawPath: String, val hash: String)

object ExtLinks {
    const val SHORT_MAX = 32
    const val TITLE_MAX = 18
    private val SHA = Regex("^[0-9a-fA-F]{7,40}$")
    private val NUM = Regex("^\\d+$")
    private val LINE = Regex("^#L(\\d+)")
    private val DOC_HOST = Regex("^(docs|developers?|devdocs|learn|wiki)\\.")
    private val VER = Regex("^v?\\d+(\\.\\d+)*$")
    private val LANG = Regex("^(en|zh|zh-cn|en-us)$", RegexOption.IGNORE_CASE)
    private val SITE = Regex("^#/chat/([^/?]+)(?:/topic/([1-9]\\d{0,8}))?")
    private val PREFIX = Regex("^(feat|fix|perf|refactor|style|research|docs|chore|test|build|ci|revert)(\\([^)]*\\))?!?\\s*[:：]\\s*", RegexOption.IGNORE_CASE)
    private val GH_PAGES = mapOf("pulls" to "PR", "issues" to "Issue", "actions" to "Actions", "releases" to "发版", "wiki" to "Wiki", "commits" to "提交", "branches" to "分支", "tags" to "标签", "discussions" to "讨论", "projects" to "项目", "settings" to "设置", "compare" to "对比")

    fun clip(s: String, max: Int): String {
        val cps = s.cps()
        return if (cps.size > max) cps.take(max - 1).joinToString("") + "…" else s
    }

    private fun String.cps(): List<String> {
        val out = ArrayList<String>(length)
        var i = 0
        while (i < length) {
            val n = if (this[i].isHighSurrogate() && i + 1 < length) 2 else 1
            out += substring(i, i + n)
            i += n
        }
        return out
    }

    /** 百分号解码 (UTF-8), 解不了就原样。 */
    fun decode(s: String): String {
        if ('%' !in s) return s
        val bytes = ArrayList<Byte>()
        val sb = StringBuilder()
        fun flush() { if (bytes.isNotEmpty()) { sb.append(bytes.toByteArray().decodeToString()); bytes.clear() } }
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '%' && i + 2 < s.length) {
                val b = s.substring(i + 1, i + 3).toIntOrNull(16)
                if (b != null) { bytes += b.toByte(); i += 3; continue }
            }
            flush(); sb.append(c); i++
        }
        flush()
        return if ('\uFFFD' in sb) s else sb.toString()
    }

    /** 只认 http / https (www. 开头补 https)。 */
    fun parseUrl(raw: String): ExtUrl? {
        val src = if (raw.startsWith("www.")) "https://$raw" else raw
        val m = Regex("^(https?)://([^/?#\\s]+)([^?#\\s]*)(\\?[^#\\s]*)?(#\\S*)?$", RegexOption.IGNORE_CASE).find(src) ?: return null
        val auth = m.groupValues[2].substringAfterLast('@').lowercase()
        if (auth.isEmpty()) return null
        val host = if (auth.startsWith("[")) auth.substringBefore("]") + "]" else auth.substringBefore(':')
        val hostPort = auth.removeSuffix(":443").removeSuffix(":80")
        val rawPath = m.groupValues[3].ifEmpty { "/" }
        // href 留消息里的原文 (打开与复制都用它, #1991), 拆出来的字段才规范化
        return ExtUrl(src, host, hostPort, decode(rawPath), rawPath, m.groupValues[5])
    }

    private fun base(u: ExtUrl, kind: ExtLinkKind, short: String, sub: String? = null, key: String? = null, repo: String? = null, room: String? = null, topic: Long? = null) =
        ExtLinkInfo(u.href, kind, clip(short, SHORT_MAX), sub, u.host.removePrefix("www."), u.path, key, repo, room, topic)

    private val github = ExtLinkRule { u, _ ->
        if (u.host != "github.com" && u.host != "www.github.com") return@ExtLinkRule null
        val seg = u.rawPath.split('/').filter { it.isNotEmpty() }.map(::decode)
        if (seg.isEmpty()) return@ExtLinkRule null
        val owner = seg[0]
        val name = seg.getOrNull(1) ?: return@ExtLinkRule base(u, ExtLinkKind.GhUser, "@$owner")
        val page = seg.getOrNull(2)
        val a = seg.getOrNull(3)
        val rest = seg.drop(4)
        val repo = "$owner/$name"
        val num = a?.takeIf { NUM.matches(it) }
        when {
            (page == "pull" || page == "pulls") && num != null -> base(u, ExtLinkKind.GhPr, "$name #$num", key = "gh:$repo#$num", repo = repo)
            page == "issues" && num != null -> base(u, ExtLinkKind.GhIssue, "$name #$num", key = "gh:$repo#$num", repo = repo)
            (page == "blob" || page == "tree") && a != null -> {
                val file = rest.lastOrNull() ?: name
                val line = LINE.find(u.hash)?.groupValues?.get(1)
                val ref = if (SHA.matches(a)) a.take(7) else a
                base(u, ExtLinkKind.GhFile, file + (if (page == "tree" && rest.isNotEmpty()) "/" else "") + (line?.let { ":$it" } ?: ""), sub = "$name · $ref", repo = repo)
            }
            page == "commit" && a != null -> base(u, ExtLinkKind.GhCommit, "$name@${a.take(7)}", key = "gh:$repo@${a.take(7)}", repo = repo)
            page == "actions" && a == "runs" && rest.isNotEmpty() -> base(u, ExtLinkKind.GhRun, "$name 运行", sub = "#${rest[0]}", key = "gh:$repo/runs/${rest[0]}", repo = repo)
            page == "releases" && a == "tag" && rest.isNotEmpty() -> base(u, ExtLinkKind.GhRelease, "$name ${rest[0]}", repo = repo)
            page == null -> base(u, ExtLinkKind.GhRepo, repo, repo = repo)
            else -> base(u, ExtLinkKind.GhRepo, "$name ${GH_PAGES[page] ?: page}", repo = repo)
        }
    }

    private val site = ExtLinkRule { u, self ->
        if (u.hostPort !in self) return@ExtLinkRule null
        val m = SITE.find(u.hash) ?: return@ExtLinkRule null
        val room = decode(m.groupValues[1])
        val topic = m.groupValues[2].ifEmpty { null }
        if (topic != null) base(u, ExtLinkKind.SiteTopic, "${TopicRefs.WORD}#$topic", room = room, topic = topic.toLong())
        else base(u, ExtLinkKind.SiteChat, "群 $room", key = "chat:$room", room = room)
    }

    private fun titleWords(slug: String): String = decode(slug).replace(Regex("\\.(html?|md)$"), "").split(Regex("[-_]+")).filter { it.isNotEmpty() }
        .joinToString(" ") { it.replaceFirstChar { c -> c.uppercaseChar() } }

    private val doc = ExtLinkRule { u, _ ->
        val host = u.host.removePrefix("www.")
        if (!DOC_HOST.containsMatchIn(host) && "/docs/" !in u.path) return@ExtLinkRule null
        val last = u.path.split('/').filter { it.isNotEmpty() && it != "docs" && !VER.matches(it) && !LANG.matches(it) }.lastOrNull() ?: return@ExtLinkRule null
        base(u, ExtLinkKind.Doc, "${titleWords(last)} 文档", sub = host)
    }

    private val web = ExtLinkRule { u, _ -> base(u, ExtLinkKind.Web, u.host.removePrefix("www.") + u.path.trimEnd('/')) }

    /** 站点规则表 (切点 chat.link.rules 的 core): 按顺序试, 第一个给出结果的算。 */
    val RULES: List<ExtLinkRule> = listOf(site, github, doc, web)

    /** 拆一条外部链接; self 是本站域名 (含端口), 用来认本站群与议题。 */
    fun of(url: String, self: List<String> = emptyList(), rules: List<ExtLinkRule> = RULES): ExtLinkInfo? {
        val u = parseUrl(url.trim()) ?: return null
        return rules.firstNotNullOfOrNull { it.match(u, self) }
    }

    /** 胶囊里的标题: 去掉约定式前缀, 最多 TITLE_MAX 字。 */
    /** 名字后面要跟的灰字真实域名 (#1991, 同协议 extLinkHostHint): 作者写了链接文字 (本站群 / 议题除外), 或文档站, 防止文字伪装站点。 */
    fun hostHint(info: ExtLinkInfo, label: String?): String? = when {
        info.kind == ExtLinkKind.SiteChat || info.kind == ExtLinkKind.SiteTopic -> null
        label != null || info.kind == ExtLinkKind.Doc -> info.host
        else -> null
    }

    fun title(t: String): String = clip(t.trim().replace(PREFIX, ""), TITLE_MAX)
}

private object LinkSize {
    val padH = 6.dp
    val gap = 4.dp
    val linkGap = 2.dp
    // 胶囊最宽多少: 气泡窄时标题省略, 不撑出气泡
    val maxW = 240.dp
    val border = 1.dp
    const val ICON_EM = 1.0f
    const val TEXT_EM = 0.92f
    const val SUB_EM = 0.86f
    const val LINE_EM = 1.5f
}

@Composable
private fun stateTone(state: String?, fg: Color): Color = when (state) {
    "open" -> Aioa.colors.success
    "merged" -> Aioa.colors.accent
    "closed" -> Aioa.colors.danger
    else -> fg
}

/** 一处链接 (作者写的链接文字 label, 裸链接没有)。 */
@Immutable
data class ExtLinkHit(val info: ExtLinkInfo, val label: String? = null)

/** 胶囊本身: fg 是正文色 (自己气泡里跟气泡字色), 短名用正文色, 标题 / 补充用次要色; mine 是自己的气泡 (图标与字都跟气泡字色)。 */
@Composable
fun KitExtLink(hit: ExtLinkHit, title: ExtLinkTitle?, style: TextStyle, fg: Color, onClick: () -> Unit, modifier: Modifier = Modifier, look: ExtLinkLook = ExtLinkLook.DEFAULT, mine: Boolean = false, card: Boolean = true) {
    var peek by remember { mutableStateOf(false) }
    val info = hit.info
    val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
    val small = style.copy(fontSize = size * LinkSize.TEXT_EM, lineHeight = size * LinkSize.LINE_EM)
    val iconDp = with(LocalDensity.current) { (size * LinkSize.ICON_EM).toDp() }
    val tone = if (mine) fg else stateTone(title?.state, if (look == ExtLinkLook.Link) Aioa.colors.accent else fg)
    val name = hit.label ?: info.short
    val host = ExtLinks.hostHint(info, hit.label)
    // 作者写了文字时域名一个字都不省 (防伪装); 文档站只是补充, 放不下可以省略 (RowScope 里取 weight)
    val shrinkHost = hit.label == null
    val desc = "链接 $name ${host ?: ""} ${info.kind.text} ${title?.title ?: ""} ${info.url}"
    val gestures = Modifier.pointerInput(onClick, card) { detectTapGestures(onLongPress = { if (card) peek = true }) { onClick() } }
    if (peek) KitExtLinkSheet(info, title, onOpen = { peek = false; onClick() }, onClose = { peek = false })
    if (look == ExtLinkLook.Link) {
        val color = if (mine) fg else Aioa.colors.accent
        Row(
            modifier.fillMaxSize().then(gestures).semantics { role = Role.Button; contentDescription = desc }.testTag(EXT_LINK_TAG),
            horizontalArrangement = Arrangement.spacedBy(LinkSize.linkGap),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(info.kind.icon, if (mine) fg else tone.takeIf { title?.state != null } ?: color, iconDp)
            BasicText(name, Modifier.weight(1f, fill = false), style = style.copy(color = color, fontWeight = FontWeight.Medium, textDecoration = TextDecoration.Underline), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (host != null) BasicText(host, if (shrinkHost) Modifier.weight(1f, fill = false) else Modifier, style = small.copy(color = fg.copy(alpha = if (mine) 0.78f else 0.62f), fontSize = size * LinkSize.SUB_EM), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        return
    }
    // 胶囊里文档站的域名就是原来的补充, 照旧画在补充位 (可省略), 不另起一段
    val pillHost = host?.takeUnless { look == ExtLinkLook.Pill && hit.label == null && it == info.sub }
    val sub = subOf(look, title, info, pillHost)
    Row(
        modifier.fillMaxSize()
            .clip(RoundedCornerShape(50))
            .border(LinkSize.border, fg.copy(alpha = if (mine) 0.35f else 0.22f), RoundedCornerShape(50))
            .background(fg.copy(alpha = if (mine) 0.16f else 0.05f), RoundedCornerShape(50))
            .then(gestures)
            .semantics { role = Role.Button; contentDescription = desc }
            .testTag(EXT_LINK_TAG)
            .padding(horizontal = LinkSize.padH),
        horizontalArrangement = Arrangement.spacedBy(LinkSize.gap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(info.kind.icon, tone, iconDp)
        BasicText(name, if (sub == null) Modifier.weight(1f, fill = false) else Modifier, style = small.copy(color = fg, fontWeight = FontWeight.Medium), maxLines = 1, overflow = TextOverflow.Ellipsis)
        // 真实域名不省略 (#1991): 名字与标题让位给它
        if (pillHost != null) BasicText(pillHost, if (shrinkHost) Modifier.weight(1f, fill = false) else Modifier, style = small.copy(color = fg.copy(alpha = if (mine) 0.78f else 0.62f), fontSize = size * LinkSize.SUB_EM), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (sub != null) BasicText(sub, Modifier.weight(1f, fill = false), style = small.copy(color = fg.copy(alpha = if (mine) 0.78f else 0.62f), fontSize = size * (if (title != null) LinkSize.TEXT_EM else LinkSize.SUB_EM)), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 胶囊里名字后面的补充: 本机标题, 没有就 URL 里的补充 (与灰字域名相同时不重复); 只有胶囊版式有。 */
private fun subOf(look: ExtLinkLook, title: ExtLinkTitle?, info: ExtLinkInfo, host: String?): String? =
    if (look != ExtLinkLook.Pill) null else title?.title?.let { ExtLinks.title(it) } ?: info.sub?.takeIf { it != host }

/** 长按卡 (切点 ui.chat.message.link.card, 同 Web 悬浮卡): 底部弹层里画 [KitExtLinkCard]。 */
@Composable
fun KitExtLinkSheet(info: ExtLinkInfo, title: ExtLinkTitle?, onOpen: () -> Unit, onClose: () -> Unit) {
    val clip = rememberKitCopy()
    KitOverlay(onClose, KitOverlayKind.Sheet) {
        KitExtLinkCard(info, title, onOpen = onOpen, onCopy = { clip(info.url); onClose() }, modifier = Modifier.padding(20.dp))
    }
}

/** 链接详情: 短名, 原 URL, 站点, 类型, 仓库或路径, 本机标题与来源 (没有就写只用网址里的字段); 打开 与 复制链接。 */
@Composable
fun KitExtLinkCard(info: ExtLinkInfo, title: ExtLinkTitle?, onOpen: () -> Unit, onCopy: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val text = TextStyle(fontSize = 13.sp, lineHeight = 19.sp)
    val rows = buildList {
        add("站点" to info.host)
        add("类型" to info.kind.text)
        if (info.repo != null) add("仓库" to info.repo) else if (info.path != "/") add("路径" to info.path)
        if (info.sub != null && info.repo?.endsWith(info.sub) != true) add("补充" to info.sub)
        if (title != null) add("标题" to title.title)
    }
    Column(modifier.fillMaxWidth().testTag(EXT_LINK_CARD_TAG), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(info.kind.icon, c.text, 16.dp)
            BasicText(info.short, style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = c.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        BasicText(info.url, style = text.copy(fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = c.textSecondary))
        rows.forEach { (k, v) ->
            Row {
                BasicText(k, Modifier.width(40.dp), style = text.copy(color = c.textSecondary))
                BasicText(v, style = text.copy(color = c.text))
            }
        }
        val note = when {
            title != null -> "标题来自: ${title.from}"
            info.kind == ExtLinkKind.Web -> "未知站点: 只有域名与路径"
            else -> "只用网址里的字段; 本机没有标题"
        }
        Text("$note · 不发请求", c.textSecondary, 12)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("打开", onOpen, size = HxButtonSize.Sm)
            HxButton("复制链接", onCopy, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
        }
    }
}

private fun key(h: ExtLinkHit) = "extlink:${h.info.url}\u0000${h.label ?: ""}"

/** 在正文里放一个胶囊占位 (原文作为替代文字, 复制与无障碍读原文)。 */
fun AnnotatedString.Builder.appendExtLink(h: ExtLinkHit, raw: String) = appendInlineContent(key(h), raw)

/** 能画成胶囊时给拆好的一处; 版式是原样网址, 或站内链接开关关了遇到本站链接时返回 null。 */
fun extLinkHit(url: String, label: String?, prefs: ExtLinkPrefs, self: List<String>): ExtLinkHit? {
    if (prefs.look == ExtLinkLook.Raw) return null
    val info = ExtLinks.of(url, if (prefs.site) self else emptyList()) ?: return null
    val bare = label == null || label == url || "https://$label" == url || "http://$label" == url || url.trimEnd('/') == label
    return ExtLinkHit(info, label.takeUnless { bare })
}

/** 胶囊占位的尺寸按 图标 + 短名 + 标题 量出来, 高度一行。 */
@Composable
fun rememberExtLinkInline(hits: List<ExtLinkHit>, style: TextStyle, fg: Color, mine: Boolean = false): Map<String, InlineTextContent> {
    if (hits.isEmpty()) return emptyMap()
    val src = LocalExtLinks.current
    val prefs = LocalExtLinkPrefs.current
    val uri = LocalUriHandler.current
    val topics = LocalTopicRefs.current
    val d = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val titles = hits.associate { h -> h to resolve(h, src, topics, prefs) }
    return remember(hits, titles, style, fg, d, prefs, mine) {
        val size = if (style.fontSize.isSpecified) style.fontSize else 15.sp
        val small = style.copy(fontSize = size * LinkSize.TEXT_EM)
        hits.distinctBy(::key).associate { raw ->
            val (h, title) = titles[raw]!!
            val icon = with(d) { (size * LinkSize.ICON_EM).toPx() }
            val name = h.label ?: h.info.short
            val host = ExtLinks.hostHint(h.info, h.label)?.takeUnless { prefs.look == ExtLinkLook.Pill && h.label == null && it == h.info.sub }
            val hw = with(d) { host?.let { measurer.measure(it, small.copy(fontSize = size * LinkSize.SUB_EM), maxLines = 1).size.width + LinkSize.gap.toPx() } ?: 0f }
            val w = with(d) {
                if (prefs.look == ExtLinkLook.Link) icon + LinkSize.linkGap.toPx() + measurer.measure(name, style.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width + hw
                else {
                    val nw = measurer.measure(name, small.copy(fontWeight = FontWeight.Medium), maxLines = 1).size.width + hw
                    val sub = subOf(prefs.look, title, h.info, host)
                    val sw = sub?.let { measurer.measure(it, small.copy(fontSize = size * (if (title != null) LinkSize.TEXT_EM else LinkSize.SUB_EM)), maxLines = 1).size.width + LinkSize.gap.toPx() } ?: 0f
                    (LinkSize.padH * 2 + LinkSize.gap + LinkSize.border * 2).toPx() + icon + nw + sw
                }.coerceAtMost(LinkSize.maxW.toPx()) + 2f
            }
            val hgt = with(d) { (size * LinkSize.LINE_EM).toPx() }
            key(raw) to InlineTextContent(Placeholder(with(d) { w.toSp() }, with(d) { hgt.toSp() }, PlaceholderVerticalAlign.TextCenter)) {
                val topic = h.info.topic?.let { topics?.info(it) }
                KitExtLink(h, title, style, fg, { if (topic != null) topics?.open(topic) else uri.openUri(h.info.url) }, look = prefs.look, mine = mine, card = prefs.card)
            }
        }
    }
}

/** 本机标题与本站名字: 群链接换成群名, 议题链接取议题标题, 其余问来源; 开关关了不带标题。 */
private fun resolve(h: ExtLinkHit, src: ExtLinkSource?, topics: TopicRefSource?, prefs: ExtLinkPrefs): Pair<ExtLinkHit, ExtLinkTitle?> {
    val info = h.info
    val renamed = when (info.kind) {
        ExtLinkKind.SiteChat -> info.room?.let { src?.roomName(it) }?.let { h.copy(info = info.copy(short = it)) }
        ExtLinkKind.SiteTopic -> info.topic?.let { topics?.info(it) }?.let { t -> return h to ExtLinkTitle(t.title, if (t.status == TopicRefStatus.Done) "merged" else null, "本机议题列表").takeIf { prefs.title } }
        else -> null
    } ?: h
    return renamed to (if (prefs.title) src?.title(info) else null)
}
