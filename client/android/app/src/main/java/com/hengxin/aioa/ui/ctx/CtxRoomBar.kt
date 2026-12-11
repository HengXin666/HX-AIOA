package com.hengxin.aioa.ui.ctx

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text

/** 群顶一行: 本群在读的本地 Agent, 所有人颁发的都列 (来自 GET chats/{群}/ctx, 服务端已按可见与群开关筛过)。 */
@Composable
fun CtxReadersBar(line: String) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(CTX_ICON, c.textSecondary, 14.dp)
        Text(line, c.textSecondary, 12, Modifier.weight(1f), maxLines = 1)
    }
}
