package com.hengxin.aioa.proto

import org.json.JSONObject

/**
 * 本机没记下的真人头像攒成一批问服务端 GET users/faces (#465): 没打开过的群里的人也画得出真头像。
 * 每个 uid 一次进程只问一遍 (没头像的人不反复问), 请求失败的退回去下次再问。
 */
class FaceAsk(private val max: Int = MAX) {
    private val asked = HashSet<String>()
    private val queue = LinkedHashSet<String>()

    /** 真人发送者 (user:<uid>) 且没问过时排进下一批。 */
    @Synchronized
    fun want(sid: String): Boolean {
        if (!isUser(sid)) return false
        val uid = sid.removePrefix(USER)
        return uid !in asked && queue.add(uid)
    }

    /** 取出下一批 uid, 取出即算问过。 */
    @Synchronized
    fun take(): List<String> {
        val batch = queue.take(max)
        queue.removeAll(batch.toSet())
        asked += batch
        return batch
    }

    @Synchronized
    fun failed(uids: List<String>) {
        asked -= uids.toSet()
    }

    companion object {
        const val MAX = 100
        const val PATH = ApiPaths.PATH_USER_FACES
        const val QUERY = "ids"
        const val USER = "user:"

        /** 真人发送者 id (user:<uid>)。 */
        fun isUser(sid: String?): Boolean = sid != null && sid.length > USER.length && sid.startsWith(USER)

        /** 回包 { faces: { uid: 头像 id } } -> 发送者 id (user:<uid>) -> 头像 id。 */
        fun decode(o: JSONObject): Map<String, String> {
            val f = o.optJSONObject("faces") ?: return emptyMap()
            return f.keys().asSequence().mapNotNull { k -> f.optString(k).takeIf { it.isNotEmpty() }?.let { USER + k to it } }.toMap()
        }
    }
}
