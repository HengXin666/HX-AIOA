package com.hengxin.aioa.data

import android.content.Context
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.FaceAsk
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * 本机没记下的真人头像按批问服务端 (#465), 记进 [AvatarIndex]: 界面的 SenderFace 攒一小会儿成一批 ([of]),
 * :link 进程的通知一次问完一条通知里缺的人 ([ask], #468)。不加载 UI 类, 只在后台线程调用。
 */
object UserFaces {
    // 同一屏的头像差不多同时要, 等这么久凑成一批
    private const val GATHER_MS = 60L
    private val ask = FaceAsk()
    private val gate = Mutex()

    /** 真人发送者的头像 id; 服务端也没有时 null。 */
    suspend fun of(context: Context, sid: String): String? {
        if (!FaceAsk.isUser(sid)) return null
        ask.want(sid)
        delay(GATHER_MS)
        gate.withLock { flush(context) }
        return AvatarIndex.sender(context, sid)
    }

    /** 这些发送者一起问一次 (阻塞)。 */
    fun ask(context: Context, sids: Collection<String>) {
        sids.forEach(ask::want)
        flush(context)
    }

    private fun flush(context: Context) {
        val batch = ask.take()
        if (batch.isEmpty()) return
        val body = Api.call(context, "GET", listOf(FaceAsk.PATH), query = mapOf(FaceAsk.QUERY to batch.joinToString(","))).body
        if (body == null) ask.failed(batch) else AvatarIndex.addMembers(context, FaceAsk.decode(body))
    }
}
