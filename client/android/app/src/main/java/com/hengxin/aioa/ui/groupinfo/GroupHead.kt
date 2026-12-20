package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import com.hengxin.aioa.proto.placeLabel
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitAvatarEdit
import com.hengxin.aioa.kit.KitEntityHead
import com.hengxin.aioa.kit.KitPicked
import com.hengxin.aioa.kit.KitEntitySize
import com.hengxin.aioa.kit.LiveDot
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.AvatarJob
import com.hengxin.aioa.ui.chat.rememberGroupFace
import com.hengxin.aioa.ui.chat.PersonFace
import com.hengxin.aioa.ui.chat.rememberPlaceFace
import com.hengxin.aioa.ui.chat.groupPlace
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.RoomApi
import com.hengxin.aioa.ui.chat.RoomMember
import com.hengxin.aioa.ui.chat.digestLabel
import com.hengxin.aioa.ui.chat.PeopleOnline
import com.hengxin.aioa.ui.chat.roleLabel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val FACE = 52.dp
private const val STRIP = 10

fun viewLabel(meta: ChatMeta?): String = when {
    meta?.isMail == true -> "邮件"
    meta?.isFeed == true -> "信息流"
    else -> "聊天"
}

/** 头部: 头像 (可换), 名字, channel, 域 / 群类型标签; 同微信 / Telegram 群信息顶部不放计数, 人数在下面的群成员 (#506)。 */
@Composable
internal fun GroupHead(
    model: ChatModel, group: String, meta: ChatMeta?, job: AvatarJob?, onAvatar: (suspend (KitPicked) -> Unit)?, modifier: Modifier,
) {
    val pal = hxPalette()
    val dm = meta?.isDm == true
    val big = KitEntitySize.Page.face
    val place = if (dm) null else model.projects.view.collectAsState().value.placeLabel(group)
    val repo = if (dm) null else meta?.effectiveRepo
    val context = LocalContext.current
    KitEntityHead(meta?.title ?: group, modifier, sub = if (onAvatar != null) "$group · 长按头像更换" else group, size = KitEntitySize.Page, tags = {
        if (dm) SoftTag("单聊", pal.chart3)
        place?.let { SoftTag(it, pal.chart2) }
        digestLabel(meta?.digest)?.let { SoftTag(it, pal.chart3) }
        if (meta?.isFeed == true || meta?.isMail == true) SoftTag(viewLabel(meta), pal.chart4)
        // 群的 Git 仓库 (#845, 切点 ui.chat.header.repo, 同 Web 群信息头): 跟在位置后面, 点了用浏览器打开
        repo?.let { r -> com.hengxin.aioa.kit.Point(com.hengxin.aioa.proto.Repo.POINT_HEADER) { com.hengxin.aioa.kit.KitRepoChip(com.hengxin.aioa.proto.Repo.label(r.url), { com.hengxin.aioa.ui.openUrl(context, r.url) }) } }
    }) {
        // #535: 点开看大图, 能改时长按更换 (KitAvatarEdit, 必经 1:1 圆形裁剪); 上传在应用级续传, 回到页面接着看进度
        val kind = groupPlace(group)
        val face = if (kind != null) rememberPlaceFace(kind, job?.done ?: meta?.avatar) else rememberGroupFace(group, meta)
        KitAvatarEdit(face, big, if (dm) "头像" else "群头像", onSave = onAvatar, seed = group, progress = job?.takeIf { it.running }?.progress)
    }
}

/** 群成员横排: 前 10 个 (先显示缓存, 再带 ETag 问服务端) + 末尾的 + (邀请成员, 接入 Agent); 点 "全部" 进成员页。 */
@Composable
internal fun MemberStrip(
    group: String, meta: ChatMeta?, canInvite: Boolean, canAgents: Boolean, onAll: () -> Unit, onInvite: () -> Unit, onAgent: () -> Unit, modifier: Modifier,
) {
    val c = Aioa.colors
    val context = LocalContext.current.applicationContext
    val api = remember { RoomApi(context) }
    var list by remember(group) { mutableStateOf<List<RoomMember>>(emptyList()) }
    LaunchedEffect(group, meta?.updated, meta?.shared) {
        if (meta?.shared != true) return@LaunchedEffect
        withContext(Dispatchers.IO) { api.cached(group) }?.let { list = it.members }
        // 和成员页同一份第一页缓存 (同样的 limit, ETag 才对得上)
        api.page(group).onSuccess { list = it.members }
    }
    val presence = PeopleOnline.snapshot()
    val shown = if (meta?.shared == true) list.take(STRIP) else listOfNotNull(Me.uid?.let { RoomMember(it, it, "我", com.hengxin.aioa.ui.chat.ROLE_OWNER) })
    Column(modifier) {
        // 单聊里不叫 "群成员" (#139)
        SectionTitle(if (meta?.isDm == true) "成员" else "群成员", if (meta?.shared == true) meta.members else shown.size, action = "全部", onAction = onAll)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            shown.forEach { m ->
                Column(Modifier.width(60.dp).pointerTap(onAll), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box {
                        PersonFace(m.id, m.display, FACE, avatar = m.avatar)
                        if (m.id == Me.uid || presence.isOnline(m.id)) Box(Modifier.align(Alignment.BottomEnd)) { LiveDot(c.success, 8.dp) }
                    }
                    Text(if (m.id == Me.uid) "我" else m.display, c.text, 12)
                    if (m.role.isNotEmpty() && m.role != com.hengxin.aioa.ui.chat.ROLE_MEMBER) Text(roleLabel(m.role), c.textSecondary, 10)
                }
            }
            if (canInvite || canAgents) AddTile(canInvite, canAgents, onInvite, onAgent)
        }
    }
}
