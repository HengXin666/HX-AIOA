package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

// 聚合卡片 (#685, 切点 ui.message.card): 消息 data.card 的解码, 照协议 chat-ext.ts 的 parseMsgCard 移植 (服务端已校验, 这里只丢认不出的部件),
// 与 Web 读同一份样例 protocol/fixtures/msg-card/cards.json 与 turns.json (MsgCardTest)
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

/** 回合卡的显示模型 (#687): 服务端按协议 turnFace 算好, 两端只读。 */
data class MsgCardFace(val title: String, val label: String, val tone: String, val series: Int, val live: String?, val facts: List<Pair<String, String>>)

sealed interface MsgCardPart {
    data class Md(val text: String, val fold: Boolean = false) : MsgCardPart
    data class Steps(val steps: List<MsgCardStep>) : MsgCardPart
    data class Media(val media: List<MsgCardMedia>) : MsgCardPart
    data class Note(val danger: Boolean, val text: String) : MsgCardPart
}

data class MsgCard(val state: String, val parts: List<MsgCardPart>, val face: MsgCardFace? = null)

object MsgCards {
    const val POINT = "ui.message.card"
    const val IMAGE = "image"
    const val RUNNING = "running"
    const val ERROR = "error"
    // 回合卡 (#687) 的文案, 同 Web MsgCard.tsx
    const val MEDIA_WAIT = "正在取"
    const val MEDIA_GONE = "没取到"
    const val FOLD_OPEN = "展开全文"
    const val FOLD_CLOSE = "收起"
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

    private fun face(f: JSONObject?): MsgCardFace? {
        if (f == null) return null
        val title = str(f, "title") ?: return null
        val st = f.optJSONObject("state")
        val label = str(st, "label") ?: return null
        val series = (f.opt("series") as? Number)?.toInt() ?: return null
        if (f.opt("at") !is Number) return null
        val facts = objs(f.optJSONArray("facts")).mapNotNull { x -> str(x, "label")?.let { l -> str(x, "value")?.let { l to it } } }
        return MsgCardFace(title, label, str(st, "tone") ?: "default", series, str(f, "live"), facts)
    }

    private fun part(p: JSONObject): MsgCardPart? = when (p.optString("type")) {
        "markdown" -> (p.opt("text") as? String)?.takeIf { it.isNotBlank() }?.let { MsgCardPart.Md(it, p.opt("fold") == true) }
        "note" -> str(p, "text")?.let { MsgCardPart.Note(p.optString("tone") == "danger", it) }
        "steps" -> objs(p.optJSONArray("steps")).mapNotNull { s ->
            str(s, "name")?.let { MsgCardStep(it, str(s, "status")?.takeIf { st -> st in STEP_STATUSES } ?: "done", str(s, "summary")) }
        }.ifEmpty { null }?.let { MsgCardPart.Steps(it) }
        "media" -> objs(p.optJSONArray("media")).mapNotNull(::media).ifEmpty { null }?.let { MsgCardPart.Media(it) }
        else -> null
    }

    /** 读 data.card: 形状不对给 null (退回普通消息), 认不出的部件丢掉。 */
    fun parse(o: JSONObject?): MsgCard? {
        val state = str(o, "state")?.takeIf { it in STATES } ?: return null
        val parts = o?.optJSONArray("parts") ?: return null
        return MsgCard(state, objs(parts).mapNotNull(::part), face(o.optJSONObject("face")))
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
