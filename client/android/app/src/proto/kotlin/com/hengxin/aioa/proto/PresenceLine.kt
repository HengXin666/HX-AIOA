package com.hengxin.aioa.proto

/** 群顶状态行 (同 Web bot-presence.ts typingLine): 本地 Agent 写 "X 处理中", 人写 "Y 正在输入", 同时有用 " · " 连; 没人输入才写 "Z 正在监听"。 */
object PresenceLine {
    private const val MAX_NAMES = 2

    /** typing / listening 是已去掉自己与过期的 (id, 名字); 都没有给 null。 */
    fun of(typing: List<Pair<String, String>>, listening: List<Pair<String, String>>): String? {
        val (bots, people) = typing.partition { it.first.startsWith(CtxKeys.MENTION_PREFIX) }
        val parts = listOfNotNull(names(bots)?.let { "$it 处理中" }, names(people)?.let { "$it 正在输入" })
        if (parts.isNotEmpty()) return parts.joinToString(" · ")
        return names(listening)?.let { "$it 正在监听" }
    }

    private fun names(list: List<Pair<String, String>>): String? {
        val n = list.map { it.second }.distinct()
        return when {
            n.isEmpty() -> null
            n.size <= MAX_NAMES -> n.joinToString(", ")
            else -> "${n.take(MAX_NAMES).joinToString(", ")} 等 ${n.size} 个"
        }
    }
}
