package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.ServerFrame
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

// 群流排行用的纯函数 (从 GroupRoom.kt 拆出, 文件行数棘轮): 时间分隔行, 一件事一张卡的入参

// 和组件库的自动分隔一样: 隔 5 分钟出一条时间
private const val GAP_MS = 5 * 60_000L

/**
 * 分隔行: 跨天写 "昨天 20:15" / "12月1日 20:15" (跨年带年份), 同一天隔 5 分钟写时间, 其余不画 ("")。
 * 组件库只认 "HH:mm", 群聊有多天历史, 所以由这里算好给 ChatMsg.divider。
 */
internal fun dividerOf(ts: Long, prev: Long?, now: Long, tz: TimeZone = TimeZone.getDefault(), still: Boolean = false): String {
    val day = { t: Long -> (t + tz.getOffset(t)) / DAY_MS }
    val time = fmt("HH:mm", tz).format(Date(ts))
    if (prev != null && day(prev) == day(ts)) return if (ts - prev >= (if (still) STILL_GAP_MS else GAP_MS)) time else ""
    val diff = day(now) - day(ts)
    if (still && prev == null && diff == 0L) return ""
    val year = { t: Long -> Calendar.getInstance(tz).apply { timeInMillis = t }.get(Calendar.YEAR) }
    return when {
        diff == 0L -> time
        diff == 1L -> "昨天 $time"
        year(now) == year(ts) -> fmt("M月d日 HH:mm", tz).format(Date(ts))
        else -> fmt("yyyy年M月d日 HH:mm", tz).format(Date(ts))
    }
}

private const val DAY_MS = 86_400_000L
// 静 (v5, #2567): 隔 30 分钟或跨天才出, 今天的首条不出
private const val STILL_GAP_MS = com.hengxin.aioa.kit.STILL_GAP_MIN * 60_000L
private fun fmt(p: String, tz: TimeZone) = SimpleDateFormat(p, Locale.CHINA).apply { timeZone = tz }

/** 一件事一张卡要的那几项 (#2340): 来源类型照服务端 (人那条 srcType 不存, 按 user: 前缀认), 回合卡的状态, 来源与插过的补充。 */
internal fun oneOf(m: ServerFrame.Msg, look: GroupLook): OneMsg {
    val sid = m.sid ?: m.src
    val card = cardOf(m)
    return OneMsg(
        seq = m.seq, ts = m.ts, srcId = sid,
        srcName = look.owners[m.sid]?.name?.takeIf { com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) } ?: Names.of(m),
        srcType = when {
            com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) -> "ctx"
            sid.startsWith(MentionOps.USER_PREFIX) -> "user"
            else -> m.srcType
        },
        text = m.text.trim(), mentions = m.mentions, replySeq = m.reply?.seq,
        cardState = card?.state?.ifEmpty { null }, cardSrc = card?.face?.src, cardIns = insOf(card),
        topic = topicOf(m)?.first, topicEnd = m.topicEnd, inTopic = m.topic, deleted = m.deleted != null,
        // 卡里对话气泡的整段正文 (#2340 二版, 同 OneCards.parse): 回合卡按 markdown 段, 否则正文去掉尾巴上的回执段
        body = OneCards.bodyOf(card?.parts?.filterIsInstance<com.hengxin.aioa.proto.MsgCardPart.Md>()?.joinToString("\n\n") { it.text.trim() }?.ifEmpty { null } ?: m.text),
    )
}
