package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxAttach
import com.hengxin.aioa.proto.CtxBundleCard
import com.hengxin.aioa.proto.CtxBundleItem
import com.hengxin.aioa.proto.CtxMsg
import com.hengxin.aioa.proto.CtxMsgKind
import com.hengxin.aioa.proto.CtxQuote
import com.hengxin.aioa.proto.ServerFrame
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

private const val USER_PREFIX = "user:"
private const val IMAGE_MIME = "image/"
private const val CLIP = "…"
private const val PREVIEW_CHARS = 120
private const val BOT_MARK = "[bot]"
// 与服务端渲染同一时区 (CTX_TZ_OFFSET_MIN = 480)
private val TZ: TimeZone = TimeZone.getTimeZone("GMT+08:00")
private val SPACE = Regex("\\s+")

private fun strip(id: String) = id.removePrefix(USER_PREFIX)

/** 本机消息 -> 对外形状 (照 protocol ctx-msg.ts 的 ctxFromEnvelope, 只为预览); 撤回的不出现。 */
fun ctxOf(m: ServerFrame.Msg, room: String, roomName: String?, name: String): CtxMsg? {
    if (m.deleted != null) return null
    val sid = m.sid ?: m.src
    val base = CtxMsg(
        seq = m.seq, ts = m.ts, room = room, from = strip(sid), name = name, kind = CtxMsgKind.TEXT, text = m.text,
        roomName = roomName, bot = !sid.startsWith(USER_PREFIX), mentions = m.mentions,
        quote = m.reply?.let { CtxQuote(it.seq, strip(it.src), it.src, it.text) },
    )
    val b = m.bundle
    val f = m.file
    return when {
        b != null -> base.copy(kind = CtxMsgKind.BUNDLE, text = "", bundle = CtxBundleCard(b.count, b.head.map { CtxBundleItem(strip(it.src), it.src, it.text) }, b.from))
        f != null -> {
            val image = f.mime.startsWith(IMAGE_MIME)
            // 文件的说明 (data.summary) 留作正文, 本机占位 "[文件] 名字" 不算
            val caption = m.text.takeUnless { it.startsWith(com.hengxin.aioa.ui.FILE_TEXT_PREFIX) }.orEmpty()
            base.copy(kind = if (image) CtxMsgKind.IMAGE else CtxMsgKind.FILE, text = caption, attach = CtxAttach(if (image) "图片" else "文件", f.name, "file:${f.id}"))
        }
        m.feed != null -> base.copy(kind = CtxMsgKind.FEED, text = "", attach = CtxAttach("推送", m.text.lineSequence().firstOrNull().orEmpty(), "feed:${m.seq}"))
        m.html != null -> base.copy(kind = CtxMsgKind.CARD, text = "", attach = CtxAttach("卡片", m.text.lineSequence().firstOrNull().orEmpty(), "card:${m.seq}"))
        else -> base
    }
}

// 按码点截, 同 ctxClip, 不把 emoji 截成半个
private fun clip(s: String, max: Int) = if (s.codePointCount(0, s.length) > max) s.substring(0, s.offsetByCodePoints(0, max)) + CLIP else s

/** 一行, 与 CLI 读到的同形: "#seq HH:MM 名字 [bot] ↩#q「摘要」: 正文"。 */
fun ctxLine(m: CtxMsg): String {
    val hm = SimpleDateFormat("HH:mm", Locale.CHINA).apply { timeZone = TZ }.format(Date(m.ts))
    val bot = if (m.bot) " $BOT_MARK" else ""
    val quote = m.quote?.let { " ↩#${it.seq}「${clip(it.text.replace(SPACE, " ").trim(), Ctx.QUOTE_CHARS)}」" }.orEmpty()
    val parts = mutableListOf<String>()
    m.bundle?.let { b ->
        val head = b.head.firstOrNull()?.let { ", 首条 \"${clip(it.text.replace(SPACE, " ").trim(), Ctx.QUOTE_CHARS)}\"" }.orEmpty()
        parts += "[聊天记录 ${b.count} 条$head bundle:${m.seq}]"
    } ?: m.attach?.let { parts += "[${it.type} ${it.summary.replace(SPACE, " ").trim()} ${it.handle}]" }
    if (m.text.isNotBlank()) parts += clip(m.text.trim(), PREVIEW_CHARS).replace("\n", "\n  ")
    return "#${m.seq} $hm ${m.name}$bot$quote: ${parts.joinToString(" ")}"
}
