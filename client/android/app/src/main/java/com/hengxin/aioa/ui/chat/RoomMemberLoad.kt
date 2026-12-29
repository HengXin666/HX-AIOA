package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext

/** 群成员 (@ 候选与资料卡要认得全群, #139): 群资料版本变了 (有人进出, 改身份, 改头像) 重拉, 按页拉完, 第一页走 ETag; 群聊与议题内页共用。 */
@Composable
internal fun rememberRoomMembers(group: String, meta: ChatMeta?): List<RoomMember> {
    val context = LocalContext.current
    val members by produceState(emptyList<RoomMember>(), group, meta?.shared, meta?.updated) {
        if (meta?.shared == true) {
            val api = RoomApi(context)
            val all = mutableListOf<RoomMember>()
            var cursor: String? = null
            for (i in 0 until MENTION_PAGES) {
                val p = api.page(group, cursor = cursor).getOrNull() ?: break
                all += p.members
                value = all.distinctBy { it.id }
                cursor = p.next ?: break
            }
        }
    }
    return members
}

private const val MENTION_PAGES = 20
