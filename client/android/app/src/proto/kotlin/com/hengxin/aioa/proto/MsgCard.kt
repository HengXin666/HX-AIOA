package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

// 聚合卡片 (#685, 切点 ui.message.card): 消息 data.card 的解码, 照协议 chat-ext.ts 的 parseMsgCard 移植 (服务端已校验, 这里只丢认不出的部件),
// 与 Web 读同一份样例 protocol/fixtures/msg-card/cards.json 与 turns.json (MsgCardTest)
// 时间 (#712, 同协议 MsgCardTimes): at 第一次出现在卡上, upd 之后原地改动的最近时间; 服务端 turnApply 盖, 两端只读
data class MsgCardTimes(val at: Long? = null, val upd: Long? = null)

data class MsgCardStep(val name: String, val status: String, val summary: String? = null)

/** 存进本群的文件 (同协议 FileRef), App 照群文件卡画。 */
data class MsgCardFile(val id: String, val name: String, val size: Long, val mime: String)

// 回合卡 (#687) 另有: id 是来源里这个附件的键, file 是存进本群的文件, wait 是还在取, caption 是图前的一行短说明 (协议 turnApply 收的)
data class MsgCardMedia(
    val kind: String,
    val name: String? = null,
    val url: String? = null,
    val mime: String? = null,
    val size: Long? = null,
    val id: String? = null,
    val file: MsgCardFile? = null,
    val wait: Boolean = false,
    val caption: String? = null,
) {
    val image get() = kind == MsgCards.IMAGE
}

/** 这一回合送进的网关会话 (#2120 一, 同协议 MsgCardConv): 回合开始时服务端盖上, 换号 / 改目标后旧卡仍回这段; grant 是裸令牌 id (不带 ctx: 前缀)。 */
data class MsgCardConv(val grant: String, val gateway: String, val accountId: String, val projectId: String? = null)

/** 看对话定位 (#2120 一, 同协议 turnFocus): 命中的行 id, 要往前翻一页, 或停在底部。 */
sealed interface TurnFocus {
    data class Row(val id: String) : TurnFocus
    data object Older : TurnFocus
    data object None : TurnFocus
}

/** 回合卡的显示模型 (#687): 服务端按协议 turnFace 算好, 两端只读; upd 卡上内容最近变的时间, live 上游此刻在做什么, liveAt 它变的时间, src 发起这回合的 @ 的 seq (#712)。 */
data class MsgCardFace(
    val title: String,
    val label: String,
    val tone: String,
    val series: Int,
    val live: String?,
    val facts: List<Pair<String, String>>,
    val at: Long = 0L,
    val upd: Long? = null,
    val liveAt: Long? = null,
    val src: Long? = null,
    val conv: MsgCardConv? = null,
)

sealed interface MsgCardPart {
    val t: MsgCardTimes
    data class Md(val text: String, val fold: Boolean = false, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    data class Steps(val steps: List<MsgCardStep>, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    data class Media(val media: List<MsgCardMedia>, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    // ins / by (#805): 主人在回合进行中的补充, ins 是那条补充消息的 seq, 时间线上高亮; uid 是补充人, 卡里气泡画他的头像 (#29821)
    data class Note(val danger: Boolean, val text: String, override val t: MsgCardTimes = MsgCardTimes(), val ins: Long? = null, val by: String? = null, val uid: String? = null) : MsgCardPart
}

// 卡尾小字 (#1835, 同协议 MsgCardTail / parseCardTail): 原来单发的通知 (已回复 / 出错 / 收到补充) 续在卡尾; at 是那件事的时间, tone 为 info / success / danger 或 null
data class MsgCardTail(val at: Long, val text: String, val tone: String? = null)

// 一段对话 (#861): 我那条 (user) 与 Agent 每条回复 (assistant) 各一段; 旧卡片没有段, 照 parts 画
data class MsgCardSeg(val id: String, val role: String, val who: String?, val at: Long?, val parts: List<MsgCardPart>) {
    val user get() = role == MsgCards.USER
}
data class MsgCard(val state: String, val parts: List<MsgCardPart>, val face: MsgCardFace? = null, val segs: List<MsgCardSeg> = emptyList(), val tail: List<MsgCardTail> = emptyList())

object MsgCards {
    const val POINT = "ui.message.card"
    // 回合卡里的多段回复与补充 (同协议 POINT_TURN_THREAD)
    const val POINT_THREAD = "ui.chat.turn.thread"
    const val IMAGE = "image"
    const val RUNNING = "running"
    const val ERROR = "error"
    const val USER = "user"
    private val ROLES = setOf(USER, "assistant")
    // 回合卡 (#687) 的文案, 同 Web MsgCard.tsx
    const val MEDIA_WAIT = "正在取"
    const val MEDIA_GONE = "没取到"
    const val FOLD_OPEN = "展开全文"
    const val FOLD_CLOSE = "收起"
    // 卡尾一块 (#1835, 同协议 TURN_TAIL_POINT / TURN_JUST)
    const val POINT_TAIL = "ui.chat.turn.tail"
    // 看对话 (#2120 一, 同协议 TURN_CONV_TITLE / TURN_CONV_STALE, 切点 ui.chat.turn.open-conv)
    const val POINT_OPEN_CONV = "ui.chat.turn.open-conv"
    const val CONV_TITLE = "看对话"
    const val CONV_STALE = "这是换号前的对话, 它现在在别的会话里干活"
    const val CONV_OTHER = "这段对话在接入人的网关账号里, 只有接入人能看"
    // 卡在第一段回复转回群时开张 (face.at), 这一回合送进网关的那句在它之前; 宽 5 秒, 最多往前翻 10 页 (同协议 TURN_FOCUS_SLACK_MS / TURN_FOCUS_PAGES)
    const val TURN_FOCUS_SLACK_MS = 5_000L
    const val TURN_FOCUS_PAGES = 10

    /** 已加载的行 (id, 时间, 是不是我发的) 里找这一回合的起点: 更早的页只会更早, 命中就是它; 没命中还能翻给 Older, 到头给 None。 */
    fun turnFocus(rows: List<Triple<String, Long, Boolean>>, at: Long, more: Boolean): TurnFocus =
        rows.lastOrNull { (_, ts, mine) -> mine && ts <= at + TURN_FOCUS_SLACK_MS }?.let { TurnFocus.Row(it.first) } ?: if (more) TurnFocus.Older else TurnFocus.None
    const val JUST = "刚刚"
    private const val MAX_TAIL = 8
    private const val TAIL_TEXT_MAX = 200
    private val TAIL_TONES = setOf("info", "success", "danger")
    // Multica 排法收起的过程 (#797, 同 Web MsgCard.tsx SUB_REPLY / SUB_LABEL / TURN_FOLD_CLOSE)
    const val SUB_REPLY = "回复"
    const val SUB_STEPS = "操作"
    const val SUB_MEDIA = "附件"
    const val SUB_NOTE = "提示"
    const val TURN_FOLD_CLOSE = "收起过程"
    private const val MINUTE = 60_000L
    private const val HOUR = 60 * MINUTE
    private val STATES = setOf("going", "done", ERROR)
    private val STEP_STATUSES = setOf(RUNNING, "done", ERROR)
    private val URL = Regex("^(https?://|/(?!/))", RegexOption.IGNORE_CASE)

    private fun str(o: JSONObject?, k: String): String? = (o?.opt(k) as? String)?.trim()?.ifEmpty { null }
    private fun objs(a: JSONArray?): List<JSONObject> = a?.let { (0 until it.length()).mapNotNull(it::optJSONObject) }.orEmpty()

    private fun file(f: JSONObject?): MsgCardFile? {
        if (f == null) return null
        val id = str(f, "id") ?: return null
        val name = f.opt("name") as? String ?: return null
        val mime = f.opt("mime") as? String ?: return null
        val size = (f.opt("size") as? Number)?.toLong() ?: return null
        return MsgCardFile(id, name, size, mime)
    }

    private fun media(m: JSONObject): MsgCardMedia? {
        val url = str(m, "url")?.takeIf { URL.containsMatchIn(it) }
        val name = str(m, "name")
        val file = file(m.optJSONObject("file"))
        if (url == null && name == null && file == null) return null
        val size = (m.opt("size") as? Number)?.toLong()?.takeIf { it >= 0 }
        return MsgCardMedia(if (str(m, "kind") == IMAGE) IMAGE else "file", name, url, str(m, "mime"), size, str(m, "id"), file, m.opt("wait") == true, str(m, "caption"))
    }

    private fun stamp(o: JSONObject?, k: String): Long? = (o?.opt(k) as? Number)?.toLong()?.takeIf { it > 0 }
    private fun times(o: JSONObject): MsgCardTimes = MsgCardTimes(stamp(o, "at"), stamp(o, "upd"))

    /** Multica 排法收起的过程一行 (同 Web turnFoldSummary): 回复 N 段 · 操作 N 步 · 附件 · 提示, 没有的不写。 */
    fun turnFoldSummary(parts: List<MsgCardPart>): String {
        val replies = parts.count { it is MsgCardPart.Md }
        val steps = parts.sumOf { (it as? MsgCardPart.Steps)?.steps?.size ?: 0 }
        return listOfNotNull(
            "$SUB_REPLY $replies 段".takeIf { replies > 0 },
            "$SUB_STEPS $steps 步".takeIf { steps > 0 },
            SUB_MEDIA.takeIf { parts.any { it is MsgCardPart.Media } },
            SUB_NOTE.takeIf { parts.any { it is MsgCardPart.Note } },
        ).joinToString(" · ")
    }

    /** 相对时间 (同协议 turnAgo): 1 分钟内 "刚刚", 1 小时内 "N 分钟前", 更久 null。 */
    fun ago(at: Long, now: Long): String? {
        val d = maxOf(0L, now - at)
        return when {
            d < MINUTE -> JUST
            d < HOUR -> "${d / MINUTE} 分钟前"
            else -> null
        }
    }

    /** 卡上的时间 (同 Web MsgCard.tsx turnTime): 1 小时内相对, 更久 HH:mm, 跨天 月/日 HH:mm。 */
    fun timeText(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String = ago(at, now) ?: run {
        val t = Instant.ofEpochMilli(at).atZone(zone)
        val hm = "%02d:%02d".format(Locale.ROOT, t.hour, t.minute)
        if (t.toLocalDate() == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()) hm else "${t.monthValue}/${t.dayOfMonth} $hm"
    }

    /** 同协议 turnEdited: 改动与出现不在同一分钟才写 "更新 X"。 */
    fun edited(t: MsgCardTimes): Boolean = t.at != null && t.upd != null && t.upd / MINUTE != t.at / MINUTE

    /** 一段左上角的时间: 第一次出现, 改过 (不在同一分钟) 且写法不同再加 " · 更新 X"; 没有时间 null。 */
    fun partTime(t: MsgCardTimes, now: Long, zone: ZoneId = ZoneId.systemDefault()): String? {
        val at = t.at ?: return null
        val a = timeText(at, now, zone)
        val u = t.upd?.takeIf { edited(t) }?.let { timeText(it, now, zone) } ?: a
        return if (u == a) a else "$a · 更新 $u"
    }

    /** 卡尾小字 (同协议 parseCardTail): 只留认得的项, 最多 8 条 (新的在后)。 */
    fun tail(a: JSONArray?): List<MsgCardTail> = objs(a).mapNotNull { x ->
        val at = (x.opt("at") as? Number)?.toLong() ?: return@mapNotNull null
        val text = (x.opt("text") as? String)?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        MsgCardTail(at, text.take(TAIL_TEXT_MAX), str(x, "tone")?.takeIf { it in TAIL_TONES })
    }.takeLast(MAX_TAIL)

    private fun face(f: JSONObject?): MsgCardFace? {
        if (f == null) return null
        val title = str(f, "title") ?: return null
        val st = f.optJSONObject("state")
        val label = str(st, "label") ?: return null
        val series = (f.opt("series") as? Number)?.toInt() ?: return null
        if (f.opt("at") !is Number) return null
        val facts = objs(f.optJSONArray("facts")).mapNotNull { x -> str(x, "label")?.let { l -> str(x, "value")?.let { l to it } } }
        return MsgCardFace(title, label, str(st, "tone") ?: "default", series, str(f, "live"), facts, (f.opt("at") as Number).toLong(), stamp(f, "upd"), stamp(f, "liveAt"), stamp(f, "src"), conv(f.optJSONObject("conv")))
    }

    // 看对话 (#2120 一): 缺任一必填就当没盖, 不出键 (同协议 parseMsgCard)
    private fun conv(c: JSONObject?): MsgCardConv? {
        if (c == null) return null
        val grant = str(c, "grant") ?: return null
        val gateway = str(c, "gateway") ?: return null
        val account = str(c, "accountId") ?: return null
        return MsgCardConv(grant, gateway, account, str(c, "projectId"))
    }

    private fun part(p: JSONObject): MsgCardPart? = when (p.optString("type")) {
        "markdown" -> (p.opt("text") as? String)?.takeIf { it.isNotBlank() }?.let { MsgCardPart.Md(it, p.opt("fold") == true, times(p)) }
        "note" -> str(p, "text")?.let { MsgCardPart.Note(p.optString("tone") == "danger", it, times(p), p.optLong("ins").takeIf { n -> n > 0 }, str(p, "by"), str(p, "uid")) }
        "steps" -> objs(p.optJSONArray("steps")).mapNotNull { s ->
            str(s, "name")?.let { MsgCardStep(it, str(s, "status")?.takeIf { st -> st in STEP_STATUSES } ?: "done", str(s, "summary")) }
        }.ifEmpty { null }?.let { MsgCardPart.Steps(it, times(p)) }
        "media" -> objs(p.optJSONArray("media")).mapNotNull(::media).ifEmpty { null }?.let { MsgCardPart.Media(it, times(p)) }
        else -> null
    }

    private fun seg(s: JSONObject): MsgCardSeg? {
        val id = str(s, "id") ?: return null
        val role = str(s, "role")?.takeIf { it in ROLES } ?: return null
        val parts = s.optJSONArray("parts") ?: return null
        return MsgCardSeg(id, role, str(s.optJSONObject("who"), "name"), (s.opt("at") as? Number)?.toLong(), objs(parts).mapNotNull(::part))
    }

    /** 读 data.card: 形状不对给 null (退回普通消息), 认不出的部件与段丢掉。 */
    fun parse(o: JSONObject?): MsgCard? {
        val state = str(o, "state")?.takeIf { it in STATES } ?: return null
        val parts = o?.optJSONArray("parts") ?: return null
        return MsgCard(state, objs(parts).mapNotNull(::part), face(o.optJSONObject("face")), objs(o.optJSONArray("segs")).mapNotNull(::seg), tail(o.optJSONArray("tail")))
    }

    /** 一个附件部件按顺序切段 (同 Web MsgCard.tsx mediaRuns): 连着的图成一段 (两张以上画宫格), 文件各自一段。 */
    fun runs(media: List<MsgCardMedia>): List<List<MsgCardMedia>> {
        val out = mutableListOf<MutableList<MsgCardMedia>>()
        for (m in media) {
            val last = out.lastOrNull()
            if (m.image && last?.first()?.image == true) last.add(m) else out.add(mutableListOf(m))
        }
        return out
    }

    /** 折叠的操作组标题, 同 Web MsgCard.tsx。 */
    fun stepsTitle(steps: List<MsgCardStep>): String = "${steps.size} 步操作"

    /** 折叠时的次行: 有进行中写几步进行中, 否则有出错写几步出错, 都没有不写。 */
    fun stepsSummary(steps: List<MsgCardStep>): String? {
        val running = steps.count { it.status == RUNNING }
        val failed = steps.count { it.status == ERROR }
        return when {
            running > 0 -> "$running 步进行中"
            failed > 0 -> "$failed 步出错"
            else -> null
        }
    }
}

private const val KB = 1024L
private val SIZE_UNITS = listOf(Triple(KB * KB * KB, "GB", 2), Triple(KB * KB, "MB", 1), Triple(KB, "KB", 1))

/** 文件大小的写法 (卡上与群文件卡共用), 照协议 files.ts fileSizeText, 两端同一套: "512 B", "1.5 KB", "1.1 MB", "2.00 GB"。 */
fun fileSizeText(bytes: Long): String = SIZE_UNITS.firstOrNull { bytes >= it.first }?.let { (b, unit, digits) -> "%.${digits}f %s".format(Locale.ROOT, bytes.toDouble() / b, unit) } ?: "$bytes B"
