package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageBar

/**
 * 二级页顶栏 (域, 合并转发详情): 就是 kit 的 [PageBar] (返回 48 方块, 标题左对齐, 右上至多一颗圆钮),
 * 与站, 设置, 聊天页的页头同一套几何, 不再单独画居中标题和底线。
 */
@Composable
fun SubBar(title: String, sub: String, onBack: () -> Unit, right: String? = null, onRight: () -> Unit = {}) =
    PageBar(title, onBack, sub = sub, action = right?.let { PageAction(it, it, onClick = onRight) })

/** 点按与长按 (列表行, 头像, 气泡); 不带水波纹, 和 kit 的 pointerTap 一致。 */
fun Modifier.tapHold(onTap: () -> Unit, onLong: (() -> Unit)?): Modifier = this.then(
    Modifier.pointerInput(onTap, onLong) {
        detectTapGestures(onTap = { onTap() }, onLongPress = onLong?.let { l -> { l() } })
    },
)
