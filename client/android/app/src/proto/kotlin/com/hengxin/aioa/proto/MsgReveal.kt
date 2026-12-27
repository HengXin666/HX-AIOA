package com.hengxin.aioa.proto

/** 看的地方 (同协议 RevealPlace): 群流 (topic 为 null) 或群里的某个议题。 */
data class RevealPlace(val channel: String, val topic: Long? = null)

/** 本地这个地方已加载到哪 (同协议 RevealLocal): has 原消息已在本地, more 还能往前翻, oldest 最早一条的 seq, cleared 群的清空点。 */
data class RevealLocal(val has: Boolean, val more: Boolean, val oldest: Long? = null, val cleared: Long? = null)

/** 下一步 (同协议 RevealStep)。 */
sealed interface RevealStep {
    object Flash : RevealStep
    data class Go(val to: RevealPlace) : RevealStep
    data class Page(val limit: Int) : RevealStep
    object Limit : RevealStep
    data class Gone(val why: String) : RevealStep
}

/**
 * 点引用 / 定位到某条消息 (#2118 #2126, 切点 ui.chat.message.reveal, 照协议 msg-reveal.ts 移植, 单测 MsgRevealTest 与 Web 读同一份样例 protocol/fixtures/msg-reveal/cases.json):
 * 本地有就高亮; 原消息在别的群或议题就换过去; 在这里就从最早一条往前取到它 (一次按差值取, 不留缺口); 连取 MAX_PAGES 页停下; 取不到说清是清空了还是撤回删除读不到。
 */
object MsgReveal {
    const val POINT = "ui.chat.message.reveal"
    const val MAX_PAGES = 10
    const val PAGE = 100
    const val MARGIN = 20
    const val CAP_ROOM = 500
    const val CAP_TOPIC = 200
    const val GONE = "gone"
    const val CLEARED = "cleared"
    // 同协议 REVEAL_TEXT
    const val LOADING = "正在往前加载原消息…"
    const val FAILED = "没取到原消息"
    const val MORE = "原消息在更早的记录里"
    const val AGAIN = "继续加载"
    val TEXT = mapOf(GONE to "原消息已撤回或删除, 或你看不到它所在的群", CLEARED to "原消息在已清空的聊天记录里, 无法查看")

    /** 往前取多少条能一次到目标: seq 全局递增, 差值是这里条数的上界; 不少于一页, 不超过服务端上限。 */
    fun limit(oldest: Long?, target: Long, cap: Int): Int =
        if (oldest == null) PAGE else (oldest - target + MARGIN).coerceIn(PAGE.toLong(), cap.toLong()).toInt()

    fun step(here: RevealPlace, at: RevealPlace?, local: RevealLocal, target: Long, pages: Int): RevealStep {
        val gone = RevealStep.Gone(if (local.cleared != null && target <= local.cleared) CLEARED else GONE)
        return when {
            at == null -> gone
            at != here -> RevealStep.Go(at)
            local.has -> RevealStep.Flash
            !local.more -> gone
            pages >= MAX_PAGES -> RevealStep.Limit
            else -> RevealStep.Page(limit(local.oldest, target, if (here.topic == null) CAP_ROOM else CAP_TOPIC))
        }
    }
}
