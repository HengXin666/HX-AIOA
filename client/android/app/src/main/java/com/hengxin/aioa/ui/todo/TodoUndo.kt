package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.kit.liuli
import com.hengxin.aioa.kit.liuliShadow
import com.hengxin.aioa.kit.LiuliWeight
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text as KText
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.ui.SpacesState
import kotlinx.coroutines.delay

// 撤销条停留多久
private const val UNDO_SHOW_MS = 6_000L

/** 刚勾完成后出现的 "撤销" 条: 周期待办提示已排到下一期; 点撤销退回, 几秒后自动消失。 */
@Composable
fun UndoBar(spaces: SpacesState, modifier: Modifier = Modifier) {
    val r = spaces.undo ?: return
    val c = Aioa.colors
    LaunchedEffect(r) {
        delay(UNDO_SHOW_MS)
        if (spaces.undo == r) spaces.undo = null
    }
    val text = if (r.everyUnit != null) "已完成, 排到下一期: ${r.title}" else "已完成: ${r.title}"
    // 浮在列表上的条: 琉璃浮层 (投影 + 材质), 不再自己铺反色实底
    val shape = RoundedCornerShape(AioaShape.control)
    Row(modifier.liuliShadow(shape, float = true).liuli(shape, LiuliWeight.Heavy).padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon("square-check", c.success, 16.dp)
        KText(text, c.text, 13, Modifier.padding(start = 8.dp).weight(1f, fill = false))
        HxButton("撤销", { spaces.undoDone() }, Modifier.padding(start = 8.dp), variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
    }
}
