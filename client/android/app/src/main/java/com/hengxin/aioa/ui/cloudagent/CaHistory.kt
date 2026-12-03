package com.hengxin.aioa.ui.cloudagent

import org.json.JSONObject

// 往上翻历史 (与 Web history.ts 同一套): 最新一页由对话页定时重取, 更早的页单独存在 CaOlder 里, 显示时拼在最新一页前面 (按 id 去重)。
// 游标是上游给的 nextBefore (不透明); 还没翻过时跟着最新一页走, 翻过以后以最早那页为准。上游不给 hasMore (旧云端) 就不翻
internal const val TXT_CA_NO_OLDER = "没有更早的消息"
internal const val NO_OLDER_ID = "no-older"
private val CURSOR = Regex("^[A-Za-z0-9_-]{1,512}$")

/** 一页会话消息; hasMore 为 null = 旧云端不支持往前翻。 */
internal data class CaPage(val messages: List<CaMessage>, val hasMore: Boolean? = null, val nextBefore: String? = null)

/** 上游一页的翻页字段: 没有 hasMore 就什么都不给, 游标不合法当没有更早的。 */
internal fun pageOf(o: JSONObject, messages: List<CaMessage>): CaPage {
    val more = o.opt("hasMore") as? Boolean ?: return CaPage(messages)
    val next = (o.opt("nextBefore") as? String)?.takeIf { CURSOR.matches(it) }
    return CaPage(messages, more && next != null, next)
}

/** latest 记上一次的最新一页: 翻过以后又来了新消息, 被挤出最新一页的那几条并进 items, 不会在中间断档。 */
internal data class CaOlder(val items: List<CaMessage> = emptyList(), val next: String? = null, val more: Boolean? = null, val latest: List<CaMessage> = emptyList())

/** 最新一页到了: 没翻过就换游标; 翻过的游标不动, 只接住被挤出最新一页的。 */
internal fun seenLatest(o: CaOlder, page: CaPage): CaOlder {
    if (o.items.isEmpty()) return CaOlder(emptyList(), page.nextBefore, page.hasMore, page.messages)
    val now = page.messages.mapTo(HashSet()) { it.id }
    val have = o.items.mapTo(HashSet()) { it.id }
    val out = o.latest.filter { it.id !in now && it.id !in have }
    return o.copy(items = o.items + out, latest = page.messages)
}

/** 更早的一页接到最前面; 已有的 id 不重复。 */
internal fun addOlder(o: CaOlder, page: CaPage): CaOlder {
    val have = o.items.mapTo(HashSet()) { it.id }
    return o.copy(items = page.messages.filter { it.id !in have } + o.items, next = page.nextBefore, more = page.hasMore == true)
}

/** 显示用: 更早的页 (去掉最新一页里已有的) + 最新一页。 */
internal fun withOlder(older: List<CaMessage>, latest: List<CaMessage>): List<CaMessage> {
    if (older.isEmpty()) return latest
    val ids = latest.mapTo(HashSet()) { it.id }
    return older.filter { it.id !in ids } + latest
}

/** 该不该再取上一页: 上游说还有且给了游标。 */
internal fun CaOlder.canLoad(): Boolean = more == true && next != null
