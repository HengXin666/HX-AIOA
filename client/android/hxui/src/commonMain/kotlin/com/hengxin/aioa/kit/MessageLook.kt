package com.hengxin.aioa.kit

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.channels.Channel

// 从 ChatModel.kt 搬来 (#1107 仓内划界)
/**
 * 群聊消息行的排法 (#797, 同 Web core/appearance-model 的 CHAT_LOOKS, key 同值同序): Qq (默认, #803 主人要 QQ 那种左右布局, 有群聊氛围) 是琉璃气泡 (#417);
 * Multica 是可选的时间线 (头像 28 与 "名字 时间" 同一行, 正文不套气泡, 所有人靠左)。由外观 ([Appearance.chat]) 经 [AioaTheme] 下发, 皮肤可在外面再盖一层 [LocalChatLook] 改排法 (#578)。
 */
enum class ChatLook(val key: String, val label: String) {
    Qq("qq", "QQ"),
    Multica("multica", "Multica");

    companion object {
        val DEFAULT = Qq

        /** 存下的 key 认不出或没有时按默认。 */
        fun of(key: String?): ChatLook = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

// 从 ChatModel.kt 搬来 (#1107 仓内划界)
val LocalChatLook = staticCompositionLocalOf { ChatLook.DEFAULT }
