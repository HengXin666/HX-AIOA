package com.hengxin.aioa.proto

import org.json.JSONObject

// 回执监听 (#1222, 同协议 turn-receipt.ts 与 Web ReceiptStats.tsx): 解码与表格文字; 口径与能看哪些 Agent 都在服务端切点 receipt.stats.read, 这里只照协议排字
data class ReceiptListener(val id: String, val name: String, val via: String, val receipts: Int)
data class ReceiptAgentStats(val agent: String, val name: String, val room: String, val roomName: String, val turns: Int, val receipts: Int, val missed: List<Long>, val savedMs: Long, val live: Int, val listeners: List<ReceiptListener>)
// totals / quant (#1736): 服务端合计与可比结论, 两端与 CLI 同一口径; 老服务端没有时为 null / 空
data class ReceiptStatsData(val since: Long, val now: Long, val windowMs: Long, val agents: List<ReceiptAgentStats>, val totals: ReceiptTotals? = null, val quant: List<QuantLine> = emptyList())
// unjudged (#1736 二期): 落定早于判定记录的回合, 不计入, 只在合计后写明
data class ReceiptTotals(val receipts: Int, val turns: Int, val savedMs: Long, val live: Int, val listeners: Int, val unjudged: Int = 0)

object ReceiptStats {
    // 同协议 PATH_RECEIPT_STATS (相对服务端根)
    const val PATH = ApiPaths.PATH_RECEIPT_STATS
    const val TITLE = "回执监听"
    // 同 Web ReceiptStats.tsx EMPTY / NOTE
    const val EMPTY = "近 3 天没有应回执的桥接回合, 也没有挂着的订阅。"
    const val NOTE = "桥接回合落定时, 服务端已 @ 回起回合的人; 下面是谁在听这些 Agent, 应回执的回合 (落定那一刻判定并记下: 起回合的是 Agent 且它当时没挂订阅, 回执自己引起的不算; 之后订阅断开重连, 部署重启都不改) 收了多少回执, 省下多少挂着订阅干等的时间。"
    const val SUB = "sub"
    // 同协议 RECEIPT_STATS_COLUMNS
    val COLUMNS = listOf("listeners" to "谁在听", "receipts" to "回执", "turns" to "应回执", "savedMs" to "省下等待", "live" to "在线订阅")
    // 同 Web 表头: Agent, 群, 再是协议列
    val HEADERS = listOf("Agent", "群") + COLUMNS.map { it.second }

    private const val MINUTE_MS = 60_000.0
    private const val HOUR_MIN = 60L

    fun parse(o: JSONObject): ReceiptStatsData {
        val arr = o.optJSONArray("agents")
        val agents = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            arr!!.optJSONObject(i)?.let { a ->
                val ls = a.optJSONArray("listeners")
                val listeners = (0 until (ls?.length() ?: 0)).mapNotNull { j ->
                    ls!!.optJSONObject(j)?.let { l -> ReceiptListener(l.optString("id"), l.optString("name"), l.optString("via"), l.optInt("receipts")) }
                }
                val ms = a.optJSONArray("missed")
                val missed = (0 until (ms?.length() ?: 0)).map { j -> ms!!.optLong(j) }
                ReceiptAgentStats(a.optString("agent"), a.optString("name"), a.optString("room"), a.optString("roomName"), a.optInt("turns"), a.optInt("receipts"), missed, a.optLong("savedMs"), a.optInt("live"), listeners)
            }
        }
        val t = o.optJSONObject("totals")?.let { ReceiptTotals(it.optInt("receipts"), it.optInt("turns"), it.optLong("savedMs"), it.optInt("live"), it.optInt("listeners"), it.optInt("unjudged")) }
        return ReceiptStatsData(o.optLong("since"), o.optLong("now"), o.optLong("windowMs"), agents, t, Quant.parse(o.optJSONArray("quant")))
    }

    /** 同协议 receiptSavedText: 不到 1 小时写分, 否则写 X 时 Y 分 (四舍五入到分, 同 JS Math.round)。 */
    fun savedText(ms: Long): String {
        val m = Math.floor(ms / MINUTE_MS + 0.5).toLong()
        return if (m < HOUR_MIN) "$m 分" else "${m / HOUR_MIN} 时 ${m % HOUR_MIN} 分"
    }

    /** 同协议 receiptListenersText: 名字 (回执数), 在线订阅的标 "订阅中"; 没人写 "-"。 */
    fun listenersText(list: List<ReceiptListener>): String =
        list.joinToString(", ") { if (it.via == SUB) "${it.name} (订阅中)" else "${it.name} (${it.receipts})" }.ifEmpty { "-" }

    /** 同协议 receiptTotals: 回执, 应回执回合, 省下等待, 在线订阅相加, 听的人按 id 去重。 */
    fun totals(agents: List<ReceiptAgentStats>): ReceiptTotals =
        ReceiptTotals(agents.sumOf { it.receipts }, agents.sumOf { it.turns }, agents.sumOf { it.savedMs }, agents.sumOf { it.live }, agents.flatMap { a -> a.listeners.map { it.id } }.toSet().size)

    /** 同 Web cellOf: 回执格有漏发写 "N (漏 M)"。 */
    private fun cell(a: ReceiptAgentStats, key: String): String = when (key) {
        "listeners" -> listenersText(a.listeners)
        "savedMs" -> savedText(a.savedMs)
        "receipts" -> if (a.missed.isNotEmpty()) "${a.receipts} (漏 ${a.missed.size})" else a.receipts.toString()
        "turns" -> a.turns.toString()
        else -> a.live.toString()
    }

    fun rows(s: ReceiptStatsData): List<List<String>> = s.agents.map { a -> listOf(a.name, a.roomName) + COLUMNS.map { cell(a, it.first) } }

    /** 同协议 receiptTotalText: 用服务端给的 totals, 老服务端没有时才本地合计。 */
    fun totalText(s: ReceiptStatsData): String = totalText(s.agents, s.totals)

    fun totalText(agents: List<ReceiptAgentStats>, given: ReceiptTotals? = null): String {
        val t = given ?: totals(agents)
        return "合计: ${t.listeners} 个在听 · 回执 ${t.receipts} / 应回执 ${t.turns} · 省下等待 ${savedText(t.savedMs)} · 在线订阅 ${t.live}${unjudgedText(t.unjudged)}"
    }

    /** 同协议 receiptUnjudgedText: 有落定早于判定记录的回合就写明不计。 */
    fun unjudgedText(n: Int): String = if (n > 0) " · 另有 $n 回合落定早于判定记录, 不计" else ""

    /** 同协议 receiptUnjudgedEmptyText: 窗口里只剩没记判定的回合时的空态, 不说 "没有回合"。 */
    fun emptyText(d: ReceiptStatsData): String = d.totals?.unjudged?.takeIf { it > 0 }?.let { "近 3 天的 $it 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。" } ?: EMPTY
}
