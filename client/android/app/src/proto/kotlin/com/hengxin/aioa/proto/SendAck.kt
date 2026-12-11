package com.hengxin.aioa.proto

/** 发送回执: 交给连接后这么久没等到服务端回显就算失败, 由用户点重发。 */
object SendAck {
    const val TIMEOUT_MS = 15_000L

    /** sentAt 为 0 表示还没交给连接 (上传中或直接失败), 不计时。 */
    fun expired(sentAt: Long, now: Long): Boolean = sentAt > 0 && now - sentAt >= TIMEOUT_MS
}
