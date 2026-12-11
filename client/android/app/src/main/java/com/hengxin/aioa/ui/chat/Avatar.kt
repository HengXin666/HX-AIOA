package com.hengxin.aioa.ui.chat

import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.kit.keyTint

/** 按名字或 id 取固定配色 (标签, 图例, 发言人色); 头像不用它, 头像一律 kit 的 KitAvatar (#394)。 */
fun colorOf(key: String): Color = keyTint(key)
