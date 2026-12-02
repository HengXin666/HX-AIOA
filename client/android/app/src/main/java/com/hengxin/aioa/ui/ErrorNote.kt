package com.hengxin.aioa.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.ErrKind

private const val SOFT = 0.12f
private val SHAPE = RoundedCornerShape(AioaShape.control)
private val TAP = RoundedCornerShape(AioaShape.tag)

/**
 * 分类显示的错误条 (#110): 网络, 超时, 服务端用警告色并给重试; 登录, 权限, 参数与其他用危险色。
 * 点文字收起; kind 不给时按文字猜。
 */
@Composable
fun ErrorNote(text: String, modifier: Modifier = Modifier, kind: ErrKind = ErrKind.guess(text), onRetry: (() -> Unit)? = null, onDismiss: (() -> Unit)? = null) {
    val c = Aioa.colors
    val tint: Color = when (kind) {
        ErrKind.TIMEOUT, ErrKind.NETWORK, ErrKind.SERVER -> c.warning
        ErrKind.AUTH, ErrKind.DENIED, ErrKind.INPUT, ErrKind.OTHER -> c.danger
    }
    Row(
        modifier.clip(SHAPE).background(tint.copy(alpha = SOFT)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(kind.icon, tint, 16.dp)
        Paragraph(text, c.text, 13, maxLines = 3, modifier = Modifier.weight(1f).let { m -> onDismiss?.let { m.clickable(onClick = it) } ?: m })
        if (onRetry != null && kind.retry) {
            Text("重试", tint, 13, Modifier.clip(TAP).clickable(onClick = onRetry).padding(horizontal = 6.dp, vertical = 2.dp), weight = FontWeight.SemiBold)
        }
    }
}
