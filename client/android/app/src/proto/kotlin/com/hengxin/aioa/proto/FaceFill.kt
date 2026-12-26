package com.hengxin.aioa.proto

import org.json.JSONObject

/**
 * 通知头像补图 (#468): 通知先用兜底弹出, 本地没图的真人与知道图 id 的发送者后台问服务端并下图, 有人的图到了才静默重发同一条;
 * 换头像时服务端推 chat_sync topic=faces, 这里解成要记下的头像。没设图的 Agent 画与 App 内同一张内置二次元头像 (#1839)。
 */
object FaceFill {
    const val TOPIC = "faces"
    // 与协议 ANIME_AVATAR_COUNT, kit AnimeFace 同值; 图是 kit 的 composeResources, 打进 APK assets, :link 直接读不经 Compose
    const val ANIME_COUNT = 61
    private const val ANIME_ASSET = "composeResources/com.hengxin.aioa.kit.res/drawable/anime_avatar_%02d.webp"
    private const val CTX_PREFIX = "ctx:"
    private const val FNV_OFFSET = 0x811C9DC5.toInt()
    private const val FNV_PRIME = 16777619
    private const val U32 = 0xFFFFFFFFL

    /** 通知里本地没有图的发送者, 去重保序: 真人, 以及索引里有图 id (known) 却还没下到本机的; has 为本地已有图 (索引里有 id 且磁盘上有文件)。 */
    fun missing(sids: Iterable<String?>, known: (String) -> Boolean = { false }, has: (String) -> Boolean): List<String> =
        sids.filterNotNull().filter { (FaceAsk.isUser(it) || known(it)) && !has(it) }.distinct()

    /** 问完后要不要重发: 原先缺图的人里至少一个现在有图了; 都没有就不动, 不再打扰。 */
    fun repost(missing: List<String>, has: (String) -> Boolean): Boolean = missing.any(has)

    /** chat_sync topic=faces 帧的 faces { uid: 头像 id } -> 发送者 id (user:<uid>) -> 头像 id, 空串是去掉了。 */
    fun changes(frame: JSONObject): Map<String, String> {
        val f = frame.optJSONObject(TOPIC) ?: return emptyMap()
        return f.keys().asSequence().filter { it.isNotEmpty() }.associate { FaceAsk.USER + it to f.optString(it) }
    }

    /** 发送者是不是 Agent (外接令牌或定时巡群): 来源类型 (服务端盖的) 或 ctx: 来源 id。 */
    fun isAgent(srcType: String?, sid: String?): Boolean =
        srcType == AgentKinds.SOURCE_AGENT || srcType == AgentKinds.SOURCE_CTX || sid?.startsWith(CTX_PREFIX) == true

    /** 种子 -> 第几张内置二次元头像 (0 起), 同协议 animeAvatarIndex (FNV-1a)。 */
    fun animeIndex(seed: String): Int {
        var h = FNV_OFFSET
        for (ch in seed) h = (h xor ch.code) * FNV_PRIME
        return ((h.toLong() and U32) % ANIME_COUNT).toInt()
    }

    /** 没设图的 Agent 的兜底图在 APK assets 里的路径; seed 是它生成的种子, 没有用来源 id (同 App 内 KitAvatar)。 */
    fun animeAsset(seed: String): String = ANIME_ASSET.format(animeIndex(seed) + 1)
}
