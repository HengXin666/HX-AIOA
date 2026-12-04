package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.hengxin.aioa.proto.CtxPlace
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ChatMeta

/** 单群选项来自会话列表 (含单聊), 删掉的群不列。 */
fun roomOptions(metas: Collection<ChatMeta>): List<CtxScopeOption> =
    metas.filter { it.deleted == 0L }
        .sortedByDescending { it.updated }
        .map { m -> CtxScopeOption(CtxScope.Room(m.channel), m.title ?: m.channel, if (m.isDm) "单聊" else if (m.shared) "${m.members} 人" else "") }

/** 颁发时可选的范围。 */
@Composable
fun rememberScopeOptions(chat: ChatModel): List<CtxScopeOption> {
    val metas = chat.groups.directory.metas
    return remember(metas) { roomOptions(metas.values) }
}

/** 一个群在层级里的位置, 用来判定令牌范围盖不盖住它。 */
fun placeOf(@Suppress("UNUSED_PARAMETER") chat: ChatModel, channel: String): CtxPlace = CtxPlace(channel)
