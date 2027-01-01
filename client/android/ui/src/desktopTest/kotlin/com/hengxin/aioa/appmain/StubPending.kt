// 同 App 主源码 ui/ChatPending.kt, 只把附件的 Uri 换成 Any
package com.hengxin.aioa.ui

import com.hengxin.aioa.proto.MsgRef
import com.hengxin.aioa.proto.ChatRules

/**
 * 还没回执的本机消息 (乐观上屏); group 为所在群, 离开群也留到本次运行结束。
 * upload 非空表示带附件, progress 为上传进度, error 为上传失败原因; sentAt 为交给连接的时刻, 0 表示还没交出。
 */
data class Pending(
    val cid: String,
    val group: String,
    val text: String,
    val ts: Long,
    val reply: MsgRef?,
    val failed: Boolean = false,
    // 真件是 android.net.Uri
    val upload: Any? = null,
    val progress: Float? = null,
    val error: String? = null,
    val mentions: List<String> = emptyList(),
    val sentAt: Long = 0L,
    // 发到议题 (#833): 带 topic 的待发只在议题内页显示
    val topic: Long? = null,
)

/** 交出后超时还没回显的标为失败, 界面显示 "!" 可点重发。 */
fun MutableList<Pending>.expire(now: Long) {
    for (i in indices) {
        val p = this[i]
        if (!p.failed && ChatRules.sendExpired(p.sentAt, now)) this[i] = p.copy(failed = true)
    }
}
