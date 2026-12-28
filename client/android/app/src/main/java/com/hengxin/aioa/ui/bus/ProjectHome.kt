package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.hxItem
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.LiuliHeading
import com.hengxin.hxui.PAGE_MARGIN
import com.hengxin.aioa.kit.PinPos
import com.hengxin.aioa.kit.PlaceKind
import com.hengxin.aioa.kit.WsFace
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.PlaceView
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.sections
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.ChatMeta

// 域标题前的域头像 (#457), 与 Web 侧栏域行同大小
private val DOMAIN_FACE = 16.dp

/** 我还没有资料的群 (未加入的项目里): 用 PlaceView 下发的名字与头像画一行。 */
private fun placeRow(p: PlaceView, meta: ChatMeta?): GroupRowData =
    GroupRowData(p.channel, meta ?: ChatMeta(p.channel, p.title, p.avatar, false, 0, null, emptyList(), 0), null, 0)

/**
 * 进入项目后的首页 (#309): 先是平铺在项目下的群, 再每个域一段 (标题可收起) 列它的群。
 * rows 是我有的会话 (有消息与未读), metas 是群资料; 都没有时用 PlaceView 的名字; hide 是插件空间接管了的群 (#2284), 不列。
 */
internal fun LazyListScope.projectSections(
    p: ProjectView,
    rows: Map<String, GroupRowData>,
    metas: Map<String, ChatMeta>,
    closed: Set<String>,
    hide: Set<String>,
    onToggle: (String) -> Unit,
    conv: @Composable (GroupRowData, Int, PinPos?) -> Unit,
    onDomainLong: ((DomainView) -> Unit)? = null,
) {
    var i = 0
    p.sections().forEach { s ->
        val d = s.domain
        val chats = s.chats.filter { it.channel !in hide }
        if (d != null) item(key = "dom:${d.id}") {
            LiuliHeading("${d.name} · ${chats.size}", d.id !in closed, { onToggle(d.id) }, hxItem().padding(horizontal = PAGE_MARGIN), lead = { WsFace(d.icon.orEmpty(), d.name, DOMAIN_FACE, PlaceKind.DOMAIN) }, onLong = onDomainLong?.let { l -> { l(d) } })
        }
        if (d == null || d.id !in closed) chats.forEach { place ->
            val n = i++
            item(key = "c:${place.channel}") { Box(hxItem()) { conv(rows[place.channel] ?: placeRow(place, metas[place.channel]), n, null) } }
        }
    }
}
