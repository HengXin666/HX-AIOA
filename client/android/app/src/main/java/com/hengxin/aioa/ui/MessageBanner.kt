package com.hengxin.aioa.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.overlaySkin
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.plainPreview

private val AVATAR = 32.dp
private val HEIGHT = 64.dp
private val EDGE = 12.dp

/**
 * 应用内横幅 (布局 v2 S16): 顶部 statusBars + 8, 左右 12, 高 64 的 T4 浮层; 头像 32 + 名 + 一行。
 * 点 = 进会话; ✕ 或 4 秒后自己消失 (ChatModel.BANNER_SHOW_MS), 不靠上滑关; 横幅上不放批准键。
 */
@Composable
fun MessageBanner(chat: ChatModel, onOpen: () -> Unit) {
    val msg = chat.banner
    // 退场动画期间保留最后一条的内容
    var last by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    if (msg != null) last = msg
    Box(Modifier.fillMaxWidth().statusBarsPadding().padding(top = 8.dp), contentAlignment = Alignment.TopCenter) {
        AnimatedVisibility(
            visible = msg != null,
            enter = slideInVertically { -it } + fadeIn(),
            exit = slideOutVertically { -it } + fadeOut(),
        ) {
            val shown = last ?: return@AnimatedVisibility
            val key = shown.groupKey()
            val c = Aioa.colors
            val shape = RoundedCornerShape(AioaShape.overlay)
            Row(
                Modifier.padding(horizontal = EDGE).fillMaxWidth().height(HEIGHT).overlaySkin(shape, AioaShape.overlay).pointerTap(onOpen).padding(start = EDGE),
                horizontalArrangement = Arrangement.spacedBy(EDGE),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GroupAvatar(key, chat.groups.directory.metas[key], AVATAR)
                Column(Modifier.weight(1f)) {
                    Text(chat.groups.directory.title(key), c.text, 15, weight = FontWeight.SemiBold)
                    Text(plainPreview(shown.text.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty()), c.textSecondary, 13)
                }
                Box(Modifier.size(44.dp).pointerTap { chat.banner = null }, contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 18.dp) }
            }
        }
    }
}
