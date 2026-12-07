package com.hengxin.aioa.proto

import org.json.JSONObject

/**
 * 通知头像补图 (#468): 通知先用人形弹出, 本地没图的真人发送者后台问服务端并下图, 有人的图到了才静默重发同一条;
 * 换头像时服务端推 chat_sync topic=faces, 这里解成要记下的头像。
 */
object FaceFill {
    const val TOPIC = "faces"

    /** 通知里本地没有图的真人发送者, 去重保序; has 为本地已有图 (索引里有 id 且磁盘上有文件)。 */
    fun missing(sids: Iterable<String?>, has: (String) -> Boolean): List<String> =
        sids.filterNotNull().filter { FaceAsk.isUser(it) && !has(it) }.distinct()

    /** 问完后要不要重发: 原先缺图的人里至少一个现在有图了; 都没有就不动, 不再打扰。 */
    fun repost(missing: List<String>, has: (String) -> Boolean): Boolean = missing.any(has)

    /** chat_sync topic=faces 帧的 faces { uid: 头像 id } -> 发送者 id (user:<uid>) -> 头像 id, 空串是去掉了。 */
    fun changes(frame: JSONObject): Map<String, String> {
        val f = frame.optJSONObject(TOPIC) ?: return emptyMap()
        return f.keys().asSequence().filter { it.isNotEmpty() }.associate { FaceAsk.USER + it to f.optString(it) }
    }
}
