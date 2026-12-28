package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.ui.ChatGroups
import com.hengxin.aioa.ui.carrierOf
import com.hengxin.aioa.ui.rememberAllMounts

/** 邮件插件空间整页 (#2284, 原生页 mail.space): 同一个邮件视图, 刷新信号仍取邮件群最新一条; 群不进列表, 看着这页时群里的聚合卡算读过。 */
@Composable
fun MailSpace(g: ChatGroups, modifier: Modifier = Modifier) {
    val row = g.rows().firstOrNull { it.meta?.isMail == true }
    val head = row?.last?.let { "${it.seq}:${it.text}" }
    LaunchedEffect(row?.key, head) { row?.takeIf { it.unread > 0 }?.let { g.readAll(listOf(it.key)) } }
    MailView(head, modifier)
}

/** 群里的邮件页: 邮件插件空间接管了邮件群时改去插件页 (旧入口, 推送, 搜索进群都经这里)。 */
@Composable
fun MailRoom(g: ChatGroups, head: String?, modifier: Modifier = Modifier) {
    val carrier = carrierOf(VIEW_MAIL, rememberAllMounts())
    LaunchedEffect(carrier) {
        if (carrier == null) return@LaunchedEffect
        g.close()
        NavRouter.open(NavTarget.Plugin(carrier))
    }
    MailView(head, modifier)
}
