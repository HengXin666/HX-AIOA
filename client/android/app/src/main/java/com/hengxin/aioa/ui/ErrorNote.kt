package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxButtonSize
import androidx.compose.foundation.clickable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.net.ErrKind


/**
 * 分类显示的错误条 (#110): 网络, 超时, 服务端用警告色并给重试; 登录, 权限, 参数与其他用危险色。
 * 点文字收起; kind 不给时按文字猜。
 */
@Composable
fun ErrorNote(text: String, modifier: Modifier = Modifier, kind: ErrKind = ErrKind.guess(text), onRetry: (() -> Unit)? = null, onDismiss: (() -> Unit)? = null) {
    val tone = when (kind) {
        ErrKind.TIMEOUT, ErrKind.NETWORK, ErrKind.SERVER -> KitTone.Warning
        ErrKind.AUTH, ErrKind.DENIED, ErrKind.INPUT, ErrKind.OTHER -> KitTone.Danger
    }
    // Kit 提示卡: 语义色只在图标上, 点卡片收起, 可重试的给重试键
    val retry = onRetry?.takeIf { kind.retry }
    KitNotice(
        text, tone, onDismiss?.let { modifier.clickable(onClick = it) } ?: modifier,
        action = if (retry == null) null else ({ HxButton("重试", retry, variant = HxButtonVariant.Link, size = HxButtonSize.Sm) }),
    )
}
