// HX-UI: Dialog / Sheet。弹窗与抽屉唯一入口 (#535 #536, docs/design/ui-spec/patterns/overlay-nav.md), 与 Web KitOverlay 同义。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/** 居中对话框或底部弹层; Web 的 drawer 在手机上就是底部弹层。 */
enum class KitOverlayKind { Dialog, Sheet }

/**
 * 叠加层: 返回键, 点遮罩, 下滑 (弹层) 都关, 关闭先放退场动画再调 onClose。
 * xOnly 只给误触代价高的流程 (#534 接入 Agent): 返回键与遮罩都不关, 只能点内容里的关闭。
 */
@Composable
fun KitOverlay(
    onClose: () -> Unit,
    kind: KitOverlayKind = KitOverlayKind.Dialog,
    modifier: Modifier = Modifier,
    xOnly: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    when (kind) {
        KitOverlayKind.Dialog -> GlassDialog(onClose, modifier, dismissible = !xOnly, content = content)
        KitOverlayKind.Sheet -> Sheet(onClose, modifier, content = content)
    }
}
