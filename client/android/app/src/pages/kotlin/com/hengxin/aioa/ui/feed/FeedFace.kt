package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedQuote
import com.hengxin.aioa.proto.FeedSeries
import com.hengxin.aioa.proto.FeedVerdict
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// 信息流条目的数据与小件 (#666 起从 App 挪到 pages): 卡片, 过渡层, 聊天推送卡共用; 只依赖 kit 与 proto, 截图测试画的就是真件

/** 统一推送卡片的一条, 字段与 protocol/src/v1/feed.ts 一致; key 用于去重和本地标记。 */
data class FeedItem(
    val key: String,
    val title: String,
    val url: String?,
    val site: String?,
    val kind: String,
    val status: String?,
    val summary: String?,
    val todo: String?,
    val until: String?,
    val heat: Int?,
    val links: List<Pair<String, String>>,
    val source: String,
    val ts: Long,
    val seq: Long,
    // 旧格式推送的原 HTML 卡片, 没有链接时点开看它
    val html: String? = null,
    // 原帖发布时间, 0 = 推送方没给
    val at: Long = 0,
    // 点赞数, 评论数; 推送方拿不到就是 null, 界面不显示
    val likes: Int? = null,
    val replies: Int? = null,
    // 依据 (#666): 走势, 判词, 点开后的只读详情 (插件界面节点的 JSON 文本)
    val series: FeedSeries? = null,
    val verdict: FeedVerdict? = null,
    val detail: String? = null,
    // 按注意力分层 (#710, #663): 与你有关一句, 金句与出处, 注意力 (interrupt / glance / deep, 认不出为 null)
    val why: String? = null,
    val quote: FeedQuote? = null,
    val attention: String? = null,
    // 挂在主人哪件事上与依据 (#732), 有它时卡上画关联胶囊, 不画 why
    val rel: com.hengxin.aioa.proto.FeedRel? = null,
    // 封面图 (#874, 只收 https): 墙上卡片的封面与详情顶上的大图; 没有时墙上用走势或大字封面
    val cover: FeedCover? = null,
    // 文章形态 (#896, 同协议 form / body_md / reading_minutes / more): form 只认 article, 其余按短讯
    val form: String? = null,
    val bodyMd: String? = null,
    val readingMinutes: Int? = null,
    val more: String? = null,
) {
    /** 是文章且带正文才进阅读页 (同协议 feedIsArticle)。 */
    val isArticle: Boolean get() = form == FORM_ARTICLE && !bodyMd.isNullOrBlank()

    /** 显示用的时间: 发布时间, 没有就用消息的服务端时间。 */
    val time: Long get() = if (at > 0) at else ts

    /** 卡片样子 (同协议 feedShape): alert / trend / verdict / deep / brief。 */
    val shape: String get() = com.hengxin.aioa.proto.FeedDeep.shape(attention, series, verdict, detail)
}

/** 封面图 (同协议 FeedCover): 推送方给了宽高才有 w / h。 */
data class FeedCover(val url: String, val w: Int? = null, val h: Int? = null, val alt: String? = null)

const val FORM_ARTICLE = "article"
const val ST_OK = "ok"
const val ST_GO = "go"
const val ST_DOUBT = "doubt"
const val ST_DEAD = "dead"
val STATUS_LABEL = mapOf(ST_OK to "有效", ST_GO to "进行中", ST_DOUBT to "存疑", ST_DEAD to "失效")

// 本人的反馈信号 (#678, 协议 feed-signal.ts): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 二选一, 噪音可带一句理由
const val MARK_USED = "used"
const val MARK_DEAD = "dead"
const val MARK_STAR = "fav"
const val LABEL_USEFUL = "useful"
const val LABEL_NOISE = "noise"
val STATE_TEXT = mapOf(MARK_STAR to "收藏", MARK_USED to "用过", MARK_DEAD to "失效")
val LABEL_TEXT = mapOf(LABEL_USEFUL to "有用", LABEL_NOISE to "噪音")
const val MAX_FEED_NOTE = 120
private const val SAVE_FAILED = "保存失败"
// 标噪音后的提示, 同 Web NOISE_TOAST
const val NOISE_TOAST = "会少推这类"

/** 本人对一条的反馈; rel 是 "关联错了" (#732, wrong 或 null); openedAt 只记第一次打开。 */
data class FeedFacts(val state: String? = null, val label: String? = null, val note: String? = null, val openedAt: Long? = null, val rel: String? = null)

/**
 * 本人的反馈信号: App 按群存服务端 (先显示再写, 失败退回), 截图用内存版。界面读 version 重组。
 * 改动都走 [change]: 成功 toast 带撤销, 失败 toast 原因 + 重试 (同 Web feed-actions.tsx)。
 */
interface FeedMarkStore {
    val version: Int
    fun facts(key: String): FeedFacts
    /** 写 state / label / note (null 清掉); done 拿到 null 是成功, 否则是失败原因, 此时已退回原值。 */
    fun set(key: String, to: FeedFacts, done: (String?) -> Unit)
    /** 打开过 (点开过渡层): 只记第一次, 不提示。 */
    fun opened(key: String) {}

    fun has(set: String, key: String): Boolean = facts(key).state == set

    /** 实际状态: 我标了失效就是失效, 否则用推送方给的。 */
    fun status(it: FeedItem): String? = if (has(MARK_DEAD, it.key)) ST_DEAD else it.status

    fun change(key: String, to: FeedFacts, ok: String) {
        val before = facts(key)
        val next = to.copy(note = if (to.label == LABEL_NOISE) to.note else null)
        if (next == before) return
        set(key, next) { err ->
            if (err == null) kitToast(ok, undo = { change(key, before, "已撤销") })
            else kitToast("$SAVE_FAILED: $err", error = true, retry = { change(key, next, ok) })
        }
    }

    /** 收藏 / 用过 / 失效: 已是这个就取消。 */
    fun toggle(set: String, key: String) {
        val f = facts(key)
        val on = f.state == set
        change(key, f.copy(state = if (on) null else set), "${if (on) "已取消" else "已标"}${STATE_TEXT[set]}")
    }

    /** 有用 / 噪音: 已是这个就取消; 标噪音走 [noise] 带理由。 */
    fun toggleLabel(label: String, key: String) {
        val f = facts(key)
        val on = f.label == label
        change(key, f.copy(label = if (on) null else label), "${if (on) "已取消" else "已标"}${LABEL_TEXT[label]}")
    }

    /** 关联错了 (#732, feed.signal.rel): 再点一次撤回; 和有用 / 噪音互不影响。 */
    fun toggleRel(key: String) {
        val f = facts(key)
        val on = f.rel == com.hengxin.aioa.proto.FeedRels.SIGNAL_WRONG
        if (!on) moved += key
        change(key, f.copy(rel = if (on) null else com.hengxin.aioa.proto.FeedRels.SIGNAL_WRONG), if (on) "已撤回${com.hengxin.aioa.proto.FeedRels.WRONG}" else REL_WRONG_TOAST)
    }

    fun relWrong(key: String): Boolean = facts(key).rel == com.hengxin.aioa.proto.FeedRels.SIGNAL_WRONG

    /** 这次打开里刚标了关联错了的 (首屏原组留一行 "已移到关系不大的 · 撤销"); App 进群时清空, 只读示例不记。 */
    val moved: MutableSet<String> get() = mutableSetOf()
    fun relMoved(key: String): Boolean = key in moved && relWrong(key)

    fun noise(key: String, note: String) =
        change(key, facts(key).copy(label = LABEL_NOISE, note = note.trim().take(MAX_FEED_NOTE).ifEmpty { null }), NOISE_TOAST)

    /** 在不在这个页签 (同 Web feedInTab): 收藏 / 用过按标记; 噪音只在噪音页, 今天与全部里移走 */
    fun inTab(it: FeedItem, tab: FeedTab, today: Long): Boolean {
        val f = facts(it.key)
        return when (tab) {
            FeedTab.NOISE -> f.label == LABEL_NOISE
            FeedTab.STAR -> f.state == MARK_STAR
            FeedTab.USED -> f.state == MARK_USED
            FeedTab.TODAY -> f.label != LABEL_NOISE && it.ts >= today
            FeedTab.ALL -> f.label != LABEL_NOISE
        }
    }
}

/** 信息流的页签, 顺序同 Web FEED_TABS */
enum class FeedTab(val label: String) { TODAY("今天"), ALL("全部"), STAR("收藏"), USED("用过"), NOISE("噪音") }

/** 站点图标: App 给网站 favicon (MailAvatar), 截图与没给时用 Kit 头像。 */
val LocalFeedSiteIcon = staticCompositionLocalOf<@Composable (site: String, size: Dp, fill: Boolean) -> Unit> {
    { site, size, _ -> KitAvatar(site, size, Face.Other()) }
}

/** 文章正文渲染: App 给聊天同一份 MarkdownText (在 app/src/main, pages 引不到), 截图与没给时纯文本段落。 */
val LocalFeedArticleBody = staticCompositionLocalOf<@Composable (md: String) -> Unit> {
    { md -> Paragraph(md, Aioa.colors.text, 15) }
}

private val TAG = RoundedCornerShape(AioaShape.tag)

@Composable
fun statusColor(st: String): Color = Aioa.colors.let { c ->
    when (st) { ST_OK -> c.success; ST_GO -> c.accent; ST_DOUBT -> c.warning; else -> c.textSecondary }
}

// 类别是有色淡底 (同 Web secondary Badge 的分组感), 状态与判词是中性胶囊 + 语义色圆点 (list-row #600, 同 Web Badge outline dot)
@Composable
fun SoftTag(text: String, color: Color) = com.hengxin.aioa.kit.SoftTag(text, color)

@Composable
fun FeedStatusTag(st: String) = KitTagChip(KitTag(STATUS_LABEL.getValue(st)), statusColor(st))

@Composable
fun LinkChip(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(modifier.clip(TAG).clickable(onClick = onClick).padding(vertical = 1.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon("link", c.accent, 13.dp)
        Spacer(Modifier.width(3.dp))
        KText(label, c.accent, 12)
    }
}

/** 时间, 热度, 点赞, 评论, 截止; 卡片和过渡层共用, 没有的字段不画。 */
@Composable
fun FeedMetas(it: FeedItem, pushedToo: Boolean = false, time: Boolean = true, quiet: Boolean = false, until: Boolean = true) {
    if (time) Meta("clock", feedTime(it.time))
    if (pushedToo && it.at > 0 && it.at != it.ts) Meta("send", "推送 ${feedTime(it.ts)}")
    // 卡片上热度 / 点赞 / 评论是次要信息 (#710, 同 Web opacity-70)
    val dim = if (quiet) Modifier.alpha(QUIET_ALPHA) else Modifier
    it.heat?.takeIf { h -> h > 0 }?.let { h -> Meta("flame", countText(h), dim) }
    it.likes?.let { n -> Meta("thumbs-up", countText(n), dim) }
    it.replies?.let { n -> Meta("message-circle", countText(n), dim) }
    if (until) it.until?.let { u -> Meta("calendar-days", "截止 $u") }
}

private const val QUIET_ALPHA = 0.7f

private const val WAN = 10_000

/** 一万以下原样, 以上写 "1.2万" (同 Web countText)。 */
fun countText(n: Int): String = if (n < WAN) "$n" else "%.1f万".format(n / WAN.toFloat()).replace(".0万", "万")

/** 今年内 "11-25 14:03", 往年带年份。 */
fun feedTime(ms: Long, now: Long = System.currentTimeMillis()): String {
    val year = { t: Long -> Calendar.getInstance().apply { timeInMillis = t }.get(Calendar.YEAR) }
    val fmt = if (year(ms) == year(now)) "MM-dd HH:mm" else "yyyy-MM-dd HH:mm"
    return SimpleDateFormat(fmt, Locale.ROOT).format(Date(ms))
}

/** 卡片底部站点行的时间 (#727, 同 Web cardTime): 今天只写 "14:03", 今年内跨天只写 "11-25", 往年 "2025-11-25"; 完整时刻在过渡层。 */
fun feedCardTime(ms: Long, now: Long = System.currentTimeMillis()): String {
    val cal = { t: Long -> Calendar.getInstance().apply { timeInMillis = t } }
    val a = cal(ms)
    val b = cal(now)
    val fmt = when {
        a.get(Calendar.YEAR) != b.get(Calendar.YEAR) -> "yyyy-MM-dd"
        a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR) -> "HH:mm"
        else -> "MM-dd"
    }
    return SimpleDateFormat(fmt, Locale.ROOT).format(Date(ms))
}

@Composable
fun Meta(icon: String, text: String, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, c.textSecondary, 13.dp)
        Spacer(Modifier.width(3.dp))
        Paragraph(text, c.textSecondary, 12)
    }
}

// 标题档位: 卡片 15, 详情 18; 行高 +6 (同 kit Paragraph)
internal const val CARD_TITLE_SP = 15
internal const val PEEK_TITLE_SP = 18

/** 条目标题: kit 字体与字距, 可换行, 失效的条目划掉 (kit Text 没有删除线, 这里用 BasicText)。 */
@Composable
internal fun FeedTitle(text: String, sizeSp: Int, dead: Boolean, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE) {
    androidx.compose.foundation.text.BasicText(
        text,
        modifier,
        style = androidx.compose.ui.text.TextStyle(
            color = Aioa.colors.text,
            fontSize = sizeSp.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = (sizeSp + 6).sp,
            textDecoration = if (dead) TextDecoration.LineThrough else null,
        ),
        overflow = TextOverflow.Ellipsis,
        maxLines = maxLines,
    )
}

private fun org.json.JSONObject.s(k: String) = optString(k).trim().ifEmpty { null }
private fun org.json.JSONObject.count(k: String): Int? = if (has(k)) optDouble(k).takeIf { it.isFinite() && it >= 0 }?.toInt() else null

/** data.feed.items 里的一条; 没有标题的跳过。 */
fun feedItemOf(o: org.json.JSONObject, source: String, ts: Long, seq: Long): FeedItem? {
    val title = o.s("title") ?: return null
    val url = o.s("url")
    val links = o.optJSONArray("links")?.let { a -> (0 until a.length()).mapNotNull { j -> a.optJSONObject(j)?.let { l -> l.s("label")?.let { lb -> l.s("url")?.let { u -> lb to u } } } } }.orEmpty()
    return FeedItem(
        key = o.s("id") ?: url ?: "$source:$title",
        title = title, url = url, site = o.s("site"),
        kind = o.s("kind") ?: TAG_OTHER,
        status = o.s("status")?.takeIf { it in STATUS_LABEL },
        summary = o.s("summary"), todo = o.s("todo"), until = o.s("until"),
        heat = if (o.has("heat")) o.optDouble("heat").toInt() else null,
        links = links, source = source, ts = ts, seq = seq, at = o.optLong("at"),
        likes = o.count("likes"), replies = o.count("replies"),
        series = com.hengxin.aioa.proto.FeedDeep.series(o.optJSONObject("series")),
        verdict = com.hengxin.aioa.proto.FeedDeep.verdict(o.optJSONObject("verdict")),
        detail = com.hengxin.aioa.proto.FeedDeep.detail(o.optJSONArray("detail")),
        why = o.s("why"),
        quote = com.hengxin.aioa.proto.FeedDeep.quote(o.optJSONObject("quote")),
        attention = com.hengxin.aioa.proto.FeedDeep.attention(o.s("attention")),
        rel = com.hengxin.aioa.proto.FeedRels.rel(o.optJSONObject("rel")),
        cover = coverOf(o.optJSONObject("cover")),
        form = o.s("form")?.takeIf { it == FORM_ARTICLE },
        bodyMd = o.s("body_md")?.takeIf { o.s("form") == FORM_ARTICLE },
        readingMinutes = o.count("reading_minutes")?.takeIf { it > 0 },
        more = o.s("more"),
    )
}

/** cover 字段 (同协议 parseCover): 只收 https 图; 宽高都是正整数才留。 */
fun coverOf(o: org.json.JSONObject?): FeedCover? {
    if (o == null) return null
    val url = o.s("url")?.takeIf { it.startsWith("https://") } ?: return null
    val w = o.optInt("w").takeIf { it > 0 }
    val h = o.optInt("h").takeIf { it > 0 }
    return FeedCover(url, w?.takeIf { h != null }, h?.takeIf { w != null }, o.s("alt"))
}
