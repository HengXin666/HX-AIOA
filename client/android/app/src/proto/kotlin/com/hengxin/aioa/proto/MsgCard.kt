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
)

sealed interface MsgCardPart {
    val t: MsgCardTimes
    data class Md(val text: String, val fold: Boolean = false, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    data class Steps(val steps: List<MsgCardStep>, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    data class Media(val media: List<MsgCardMedia>, override val t: MsgCardTimes = MsgCardTimes()) : MsgCardPart
    // ins / by (#805): 主人在回合进行中的补充, ins 是那条补充消息的 seq, 时间线上高亮
    data class Note(val danger: Boolean, val text: String, override val t: MsgCardTimes = MsgCardTimes(), val ins: Long? = null, val by: String? = null) : MsgCardPart
}

// 执行记录 (#712, 同协议 TurnRecord): GET chats/{ch}/turns/{seq}/record; mine 是这一回合内的
data class TurnRecordItem(val id: String, val user: Boolean, val text: String, val at: Long, val steps: List<MsgCardStep>, val live: String?, val mine: Boolean)
data class TurnRecord(val agent: String, val owner: String, val items: List<TurnRecordItem>, val note: String?)

// 一段对话 (#861): 我那条 (user) 与 Agent 每条回复 (assistant) 各一段; 旧卡片没有段, 照 parts 画
data class MsgCardSeg(val id: String, val role: String, val who: String?, val at: Long?, val parts: List<MsgCardPart>) {
    val user get() = role == MsgCards.USER
}
data class MsgCard(val state: String, val parts: List<MsgCardPart>, val face: MsgCardFace? = null, val segs: List<MsgCardSeg> = emptyList())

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
    // #712 的文案与路径, 同协议 TURN_UPDATED / TURN_JUST / TURN_RECORD_*
    const val UPDATED = "更新于"
    const val JUST = "刚刚"
    const val RECORD = "执行记录"
    const val RECORD_NONE = "它没有经网关的对话, 没有执行记录"
    const val RECORD_DENIED = "只有接入它的人与能 @ 它的群成员能看执行记录"
    const val RECORD_OWNER = "接入人"
    const val RECORD_TURN = "这一回合"
    // Multica 排法收起的过程 (#797, 同 Web MsgCard.tsx SUB_REPLY / SUB_LABEL / TURN_FOLD_CLOSE)
    const val SUB_REPLY = "回复"
    const val SUB_STEPS = "操作"
    const val SUB_MEDIA = "附件"
    const val SUB_NOTE = "提示"
    const val TURN_FOLD_CLOSE = "收起过程"
    const val SEG_TURNS = "turns"
    const val SEG_RECORD = "record"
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

    /** 执行记录的解码。 */
    fun record(o: JSONObject): TurnRecord = TurnRecord(
        str(o, "agent").orEmpty(), str(o, "owner").orEmpty(),
        objs(o.optJSONArray("items")).map { x ->
            val steps = objs(x.optJSONArray("steps")).mapNotNull { s -> str(s, "name")?.let { MsgCardStep(it, str(s, "status")?.takeIf { st -> st in STEP_STATUSES } ?: "done", str(s, "summary")) } }
            TurnRecordItem(x.optString("id"), x.optString("role") == "user", x.optString("text"), x.optLong("at"), steps, str(x, "live"), x.optBoolean("mine"))
        },
        str(o, "note"),
    )

    private fun face(f: JSONObject?): MsgCardFace? {
        if (f == null) return null
        val title = str(f, "title") ?: return null
        val st = f.optJSONObject("state")
        val label = str(st, "label") ?: return null
        val series = (f.opt("series") as? Number)?.toInt() ?: return null
        if (f.opt("at") !is Number) return null
        val facts = objs(f.optJSONArray("facts")).mapNotNull { x -> str(x, "label")?.let { l -> str(x, "value")?.let { l to it } } }
        return MsgCardFace(title, label, str(st, "tone") ?: "default", series, str(f, "live"), facts, (f.opt("at") as Number).toLong(), stamp(f, "upd"), stamp(f, "liveAt"), stamp(f, "src"))
    }

    private fun part(p: JSONObject): MsgCardPart? = when (p.optString("type")) {
        "markdown" -> (p.opt("text") as? String)?.takeIf { it.isNotBlank() }?.let { MsgCardPart.Md(it, p.opt("fold") == true, times(p)) }
        "note" -> str(p, "text")?.let { MsgCardPart.Note(p.optString("tone") == "danger", it, times(p), p.optLong("ins").takeIf { n -> n > 0 }, str(p, "by")) }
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
        return MsgCard(state, objs(parts).mapNotNull(::part), face(o.optJSONObject("face")), objs(o.optJSONArray("segs")).mapNotNull(::seg))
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
