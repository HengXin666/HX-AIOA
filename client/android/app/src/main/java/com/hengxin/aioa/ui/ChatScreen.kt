package com.hengxin.aioa.ui

import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.KitDepth
import com.hengxin.hxui.KitPages
import com.hengxin.hxui.Aioa
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import com.hengxin.hxui.Text as KitText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.R
import com.hengxin.hxui.Icon
import com.hengxin.aioa.ui.chat.GroupRoomPage

internal val PAD = 12.dp
private const val BACK_ROTATE = 90f

/** 消息栏当前在看什么: 群的消息 / 群设置 / 议题列表 (#833)。 */
enum class ChatPage { CHAT, SETTINGS, TOPICS }

/** 消息栏: 群列表 / 收藏 / 某个群的消息 / 群设置。 */
@Composable
fun ChatScreen(model: ChatModel, onOpenPlugins: () -> Unit = {}) {
    // 正文里 议题#号 画成胶囊 (#1782): 消息栏里各页 (群聊, 议题内页, 收藏) 共用一份查号与跳转
    androidx.compose.runtime.CompositionLocalProvider(com.hengxin.aioa.kit.LocalTopicRefs provides model.groups.topicRefs) { ChatScreenBody(model, onOpenPlugins) }
}

@Composable
private fun ChatScreenBody(model: ChatModel, onOpenPlugins: () -> Unit) {
    val g = model.groups
    if (g.favoritesOpen) {
        BackHandler { g.favoritesOpen = false }
        KeepState("chat:fav") { FavoritesPage(model) { g.favoritesOpen = false } }
        return
    }
    val open = g.open
    if (open == null) {
        KeepState("chat:list") { GroupList(model) }
        return
    }
    // 群里的整页 (群设置, 议题列表, 议题内页) 盖在群聊上, 推入返回同一套转场 (#1107)
    val topic = g.topics.openIn(open)
    val layer = when {
        g.page == ChatPage.SETTINGS -> RoomLayer.Settings
        topic != null -> RoomLayer.Topic(topic)
        g.page == ChatPage.TOPICS -> RoomLayer.Topics
        else -> RoomLayer.Room
    }
    KitPages(layer, Modifier.fillMaxSize(), label = "room:$open") { l ->
        when (l) {
            RoomLayer.Settings -> {
                BackHandler { g.page = ChatPage.CHAT }
                KeepState("chat:set:$open") { GroupSettingsPage(model, open, { g.page = ChatPage.CHAT }, onOpenPlugins) }
            }
            // 议题 (#833): 列表与议题内页都是群里的整页; 内页盖在来处上 (从列表进的返回回列表, 从群流进的回群聊)
            is RoomLayer.Topic -> {
                BackHandler { g.topics.close() }
                com.hengxin.aioa.ui.chat.TopicRoomPage(model, open, l.id)
            }
            RoomLayer.Topics -> {
                BackHandler { g.page = ChatPage.CHAT }
                KeepState("chat:topics:$open") { com.hengxin.aioa.ui.chat.TopicListPage(model, open, { g.page = ChatPage.CHAT }, onOpened = {}) }
            }
            RoomLayer.Room -> {
                BackHandler { g.close() }
                // 会话页是组件库整页聊天 ChatRoom, 适配在 chat/GroupRoomPage.kt (#230)
                GroupRoomPage(model, open)
            }
        }
    }
}

/** 群里的一层: 群聊为底, 设置与议题列表推入一层, 议题内页再深一层。 */
private sealed class RoomLayer(override val depth: Int) : KitDepth {
    data object Room : RoomLayer(0)
    data object Settings : RoomLayer(1)
    data object Topics : RoomLayer(1)
    data class Topic(val id: Long) : RoomLayer(2)
}

/** 普通页面标题行 (群列表等在用)。 */
@Composable
internal fun Header(title: String, online: Boolean, onBack: (() -> Unit)? = null, action: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) BackButton(onBack)
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Box(Modifier.padding(start = 8.dp).size(8.dp).background(if (online) Aioa.colors.success else Aioa.colors.warning, CircleShape))
        KitText(stringResource(if (online) R.string.status_online else R.string.status_offline), MaterialTheme.colorScheme.outline, 12, Modifier.padding(start = 4.dp).weight(1f), maxLines = Int.MAX_VALUE)
        action?.invoke()
    }
}

@Composable
internal fun BackButton(onBack: () -> Unit) {
    Box(Modifier.size(36.dp).kitClickable(onClick = onBack), contentAlignment = Alignment.Center) {
        Icon("chevron-down", MaterialTheme.colorScheme.onSurface, 22.dp, Modifier.rotate(BACK_ROTATE))
    }
}
