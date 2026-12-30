package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.hxItem
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import com.hengxin.aioa.kit.PinPos
import com.hengxin.aioa.proto.PlaceView
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.sections
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.ChatMeta

/** 我还没有资料的群 (未加入的项目里): 用 PlaceView 下发的名字与头像画一行。 */
private fun placeRow(p: PlaceView, meta: ChatMeta?): GroupRowData =
    GroupRowData(p.channel, meta ?: ChatMeta(p.channel, p.title, p.avatar, false, 0, null, emptyList(), 0), null, 0)

/**
 * 进入项目后的首页 (#309): 项目里的群平铺成一列 (#2426 起域并入项目, 导航不再分域段; 同 Web chat-list/layout.ts)。
 * rows 是我有的会话 (有消息与未读), metas 是群资料; 都没有时用 PlaceView 的名字; hide 是插件空间接管了的群 (#2284), 不列。
 */
internal fun LazyListScope.projectSections(
    p: ProjectView,
    rows: Map<String, GroupRowData>,
    metas: Map<String, ChatMeta>,
    hide: Set<String>,
    conv: @Composable (GroupRowData, Int, PinPos?) -> Unit,
) {
    p.sections().flatMap { it.chats }.filter { it.channel !in hide }.forEachIndexed { n, place ->
        item(key = "c:${place.channel}") { Box(hxItem()) { conv(rows[place.channel] ?: placeRow(place, metas[place.channel]), n, null) } }
    }
}
