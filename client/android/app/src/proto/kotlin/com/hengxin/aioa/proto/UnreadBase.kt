package com.hengxin.aioa.proto

/**
 * 服务端未读基线 (#529, 同 Web core/chats.ts 的 base): GET /chats 每群按看的人带 unread (≤1000) / mention, head 是算的那一刻的最新 seq
 * read 是基线按的已读位置; 群资料或本机的已读往前走了就不再用, 退回本机库数
 */
data class UnreadBase(val read: Long, val head: Long, val unread: Int, val mention: Boolean)

object UnreadBases {
    /** 还能用: 基线按的已读位置就是现在群资料的, 本机也没读到更后面 */
    fun usable(b: UnreadBase?, metaRead: Long, localRead: Long): Boolean = b != null && b.read == metaRead && localRead <= b.read

    /** 基线加上之后收到的 (seq > head, 别人发的没撤回的, 由调用方按协议 isUnread 数好), 封顶 UNREAD_COUNT_MAX */
    fun total(b: UnreadBase, afterHead: Int): Int = minOf(ChatRules.UNREAD_COUNT_MAX, b.unread + afterHead)

    /** 之后收到的从哪个 seq 起数: head 与已读位置的较大者 */
    fun from(b: UnreadBase): Long = maxOf(b.head, b.read)
}
