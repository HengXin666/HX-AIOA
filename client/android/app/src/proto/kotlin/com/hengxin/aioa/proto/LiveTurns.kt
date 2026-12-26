package com.hengxin.aioa.proto

/**
 * 进行中的回合卡 (#22166, 同协议 `live-turn.ts` 与 Web `core/live-turns-model.ts`): 临时帧 `turn` / `turn_gone` 没有 seq, 不落库, 不按游标补拉,
 * 只在界面进程的内存里按群收着; 打开 (刷新) 群时 GET `chats/{channel}/turns` 取整份, 长连接连上时服务端补每个群一帧 `full`。
 * 主人定的口径: 回合首段在 ev 里插一行把位置定住 (同 id, 同去重键), 之后的段只走临时帧, 落定原地写那一行 (记 rev)。
 * 所以合并是: 临时卡对上已加载的那一行 (同 `<来源 id>|<去重键>` 或同 id) 就画在那一行的位置, 顶替它的内容, 直到那一行更新 (落定记了 rev, 卡已不在进行中, 撤回), 以 ev 为准;
 * 对不上的 (首段之前的开张卡) 按开张时间画在群流 (或议题) 最后。纯逻辑, App 与桌面单测共编; ev 的类型由调用方给 (App 是 Envelope)。
 */
data class LiveCard<E>(
    /** 与 ev 去重列同形: `<source.id>|<dedupeKey>`。 */
    val key: String,
    /** 落定 / 首段插进 ev 的那条会用同一个 id。 */
    val id: String,
    /** 开张时间, 排在最后的那几张按它排。 */
    val ts: Long,
    /** 这张卡上带的 rev (一般为 0): 已加载那一行的 rev 比它新就以那一行为准。 */
    val rev: Long,
    /** 发进议题的回合卡: 群流不画, 只在那个议题里画。 */
    val topic: Long?,
    /** 指标类不画 (同 Web liveShown 的 kind !== "metric")。 */
    val metric: Boolean,
    val ev: E,
)

/** 已加载的一行消息, 合并只看这些: id, 去重 key (`<来源 id>|<去重键>`, 本机库里读出的没有), rev, 是否已不在进行中 (卡已落定或撤回)。 */
data class LiveRow(val id: String?, val key: String?, val rev: Long = 0, val settled: Boolean = false)

/** 合并结果: inPlace 是第几行换成哪张临时卡 (行号是传入 rows 的下标); tail 画在最后 (按开张时间)。 */
data class LivePlan<E>(val inPlace: Map<Int, LiveCard<E>>, val tail: List<LiveCard<E>>) {
    val empty: Boolean get() = inPlace.isEmpty() && tail.isEmpty()
}

object LiveTurns {
    const val FRAME = "turn"
    const val GONE_FRAME = "turn_gone"
    const val PATH = ApiPaths.PATH_CHAT_TURNS
    const val KEY_TURNS = "turns"
    const val KEY_KEYS = "keys"
    const val KEY_FULL = "full"
    /** 回合卡 data.card.state 的进行中 (协议 MsgCard state); 已加载那一行不是它 (done / error) 就算落定了。 */
    const val GOING = "going"
    private const val CHANNEL_SLOT = "{channel}"

    /** GET 一个群进行中的卡的路径 (相对服务端根)。 */
    fun path(channel: String): String = PATH.replace(CHANNEL_SLOT, channel)

    /** 同一路径拆成三段 (群前, 群, 群后), 给按段编码的 REST 调用: 群 id 单独一段。 */
    fun segments(channel: String): List<String> =
        listOf(PATH.substringBefore("/$CHANNEL_SLOT"), channel, PATH.substringAfter("$CHANNEL_SLOT/"))

    /** 与 ev 去重列同形的 key (同协议 liveTurnKeyOf): 有去重键时 `<source.id>|<dedupeKey>`, 没有为 null。 */
    fun keyOf(sourceId: String?, dedupeKey: String?): String? =
        if (sourceId == null || dedupeKey.isNullOrEmpty()) null else "$sourceId|$dedupeKey"

    /** 一个群的临时卡收一帧 `turn` (同协议 liveTurnsApply): full 整份替换, 否则同 key 整张替换; 返回新表。 */
    fun <E> apply(cur: List<LiveCard<E>>, turns: List<LiveCard<E>>, full: Boolean): List<LiveCard<E>> {
        val keys = turns.mapTo(HashSet()) { it.key }
        val base = if (full) emptyList() else cur.filter { it.key !in keys }
        return base + turns
    }

    /** 收一帧 `turn_gone`: 删掉这些 key。 */
    fun <E> gone(cur: List<LiveCard<E>>, keys: Collection<String>): List<LiveCard<E>> {
        val drop = keys.toHashSet()
        return cur.filter { it.key !in drop }
    }

    /** 按群的表收一帧: 帧之后这个群一张都没有就去掉这个群 (同 Web liveFrame)。 */
    fun <E> applyTo(map: Map<String, List<LiveCard<E>>>, channel: String, next: (List<LiveCard<E>>) -> List<LiveCard<E>>): Map<String, List<LiveCard<E>>> {
        val list = next(map[channel].orEmpty())
        return if (list.isEmpty()) map - channel else map + (channel to list)
    }

    /**
     * 画哪些, 画在哪: topic 为 null 是群流 (发进议题的不画), 给了只要这个议题的; 指标类不画。
     * 对上已加载的行 (同 key 或同 id): 那一行已落定 (settled) 或 rev 比卡新时以 ev 为准, 卡不画; 否则卡画在那一行的位置。
     * 对不上的按开张时间 (再按 key) 画在最后。
     */
    fun <E> plan(turns: List<LiveCard<E>>?, rows: List<LiveRow>, topic: Long? = null): LivePlan<E> {
        if (turns.isNullOrEmpty()) return LivePlan(emptyMap(), emptyList())
        val byKey = HashMap<String, Int>()
        val byId = HashMap<String, Int>()
        rows.forEachIndexed { i, r ->
            r.key?.let { byKey[it] = i }
            r.id?.let { byId[it] = i }
        }
        val inPlace = LinkedHashMap<Int, LiveCard<E>>()
        val tail = ArrayList<LiveCard<E>>()
        for (t in turns) {
            if (t.metric || t.topic != topic) continue
            val at = byKey[t.key] ?: byId[t.id]
            if (at == null) {
                tail += t
                continue
            }
            val row = rows[at]
            if (row.settled || row.rev > t.rev) continue
            inPlace[at] = t
        }
        return LivePlan(inPlace, tail.sortedWith(compareBy<LiveCard<E>> { it.ts }.thenBy { it.key }))
    }
}
