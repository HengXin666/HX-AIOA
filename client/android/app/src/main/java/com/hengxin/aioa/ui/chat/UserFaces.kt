package com.hengxin.aioa.ui.chat

import android.content.Context
import com.hengxin.aioa.data.AvatarIndex
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.FaceAsk
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * [SenderFace] 的最后一道 (#465): 打开群时没记下的人 (搜索, 收藏, 转发, @ 里没开过的群), 攒一小会儿成一批问服务端,
 * 记进 [AvatarIndex], 通知也跟着用得上。只在后台线程调用。
 */
object UserFaces {
    // 同一屏的头像差不多同时要, 等这么久凑成一批
    private const val GATHER_MS = 60L
    private val ask = FaceAsk()
    private val gate = Mutex()

    /** 真人发送者的头像 id; 服务端也没有时 null。 */
    suspend fun of(context: Context, sid: String): String? {
        if (!sid.startsWith(MentionOps.USER_PREFIX)) return null
        ask.want(sid)
        delay(GATHER_MS)
        gate.withLock {
            val batch = ask.take()
            if (batch.isNotEmpty()) {
                val body = Api.call(context, "GET", listOf(FaceAsk.PATH), query = mapOf(FaceAsk.QUERY to batch.joinToString(","))).body
                if (body == null) ask.failed(batch) else AvatarIndex.addMembers(context, FaceAsk.decode(body))
            }
        }
        return AvatarIndex.sender(context, sid)
    }
}
