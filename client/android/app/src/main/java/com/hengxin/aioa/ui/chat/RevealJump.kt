package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.MsgReveal
import com.hengxin.aioa.proto.RevealLocal
import com.hengxin.aioa.proto.RevealPlace
import com.hengxin.aioa.proto.RevealStep
import com.hengxin.aioa.ui.ChatGroups
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** 一次跳转的结果: 原消息已在本地 / 在别处 / 取不到 (text 是原因, retry 为真时能再试)。 */
sealed interface RevealEnd {
    object Here : RevealEnd
    data class Elsewhere(val to: RevealPlace) : RevealEnd
    data class Miss(val text: String, val retry: Boolean) : RevealEnd
    /** 原消息换了新 seq (#2143): 按 seq 再定位一次 */
    data class Moved(val seq: Long) : RevealEnd
}

/** 服务端找到的原消息: 在哪, 现在的 seq。 */
data class RevealHit(val at: RevealPlace, val seq: Long)

/**
 * 切点 ui.chat.message.reveal 的执行 (#2126, 同 Web ui/chat/reveal.ts): 每一步问 MsgReveal.step; 本地有直接返回, 否则先探原消息在哪,
 * 在这里就从最早一条往前取 (fetch 取完才返回) 直到它到本地; 连取到上限或取不到给原因。
 */
suspend fun runReveal(here: RevealPlace, target: Long, local: () -> RevealLocal, probe: suspend () -> Result<RevealHit?>, fetch: suspend (Int) -> Unit): RevealEnd {
    if (local().has) return RevealEnd.Here
    val hit = probe().getOrElse { return RevealEnd.Miss("${MsgReveal.FAILED}: ${it.message}", true) }
    if (hit != null && hit.seq != target) return RevealEnd.Moved(hit.seq)
    val at = hit?.at
    var pages = 0
    while (true) {
        when (val s = MsgReveal.step(here, at, local(), target, pages)) {
            RevealStep.Flash -> return RevealEnd.Here
            is RevealStep.Go -> return RevealEnd.Elsewhere(s.to)
            RevealStep.Limit -> return RevealEnd.Miss(MsgReveal.MORE, true)
            is RevealStep.Gone -> return RevealEnd.Miss(MsgReveal.TEXT.getValue(s.why), false)
            is RevealStep.Page -> {
                if (pages == 0) kitToast(MsgReveal.LOADING)
                fetch(s.limit)
                pages++
            }
        }
    }
}

/** 群流里跳到 seq (ChatGroups.jumpTo): 本地有就交给会话页滚过去高亮 (jump), 没加载就往前取, 在别处换过去, 取不到给原因。 */
internal suspend fun ChatGroups.revealIn(key: String, seq: Long, id: String? = null) {
    val local = { RevealLocal(messages.any { it.seq == seq }, hasMore, messages.firstOrNull()?.seq, directory.metas[key]?.cleared?.takeIf { it > 0 }) }
    val end = runReveal(RevealPlace(key), seq, local, { withContext(Dispatchers.IO) { history.probe(seq, id) } }) { limit ->
        loadOlder(limit)
        while (loadingOlder) delay(POLL_MS)
    }
    if (open != key) return
    when (end) {
        RevealEnd.Here -> jump = seq
        is RevealEnd.Elsewhere -> revealAt(end.to, seq)
        is RevealEnd.Miss -> revealMiss(end) { jumpTo(seq, id) }
        is RevealEnd.Moved -> revealIn(key, end.seq)
    }
}

/** 点引用时引用快照里原消息的 id (#2143), 原消息换了新 seq 时靠它找。 */
internal fun ChatGroups.replyIdOf(seq: Long): String? = messages.firstNotNullOfOrNull { m -> m.reply?.takeIf { it.seq == seq }?.id }

private const val POLL_MS = 30L

/** 原消息在别处: 议题里就打开那个议题并交给它定位, 群流里就回群 (或换群) 再定位。 */
fun ChatGroups.revealAt(to: RevealPlace, seq: Long) {
    val id = to.topic
    if (id != null) {
        if (open != to.channel) openAt(to.channel, 0)
        topics.show(to.channel, id)
        topics.focus = seq
        return
    }
    topics.close()
    page = ChatPage.CHAT
    if (open == to.channel) jumpTo(seq) else openAt(to.channel, seq)
}

/** 取不到时的提示: 原因 + 能再试的带 "重试" (同 Web 的重试 / 继续加载)。 */
fun revealMiss(end: RevealEnd.Miss, again: () -> Unit) {
    if (end.retry) kitToast(end.text, error = true, retry = again) else kitToast(end.text, error = true)
}
