package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.ui.ctx.AgentReplaceSheet
import com.hengxin.aioa.ui.ctx.CtxBotManage
import com.hengxin.aioa.ui.ctx.rememberConnectTargets

/**
 * 群会话里的 Agent 弹层 (#1252 #2153): 管理弹层里点 替换为… 先关管理再开替换弹窗, 不叠第二层。
 * 单独一个文件, 让 GroupRoomPage 不超行数棘轮。
 */
@Composable
internal fun GroupRoomCtxSheets(
    managing: CtxChatBot?,
    replacing: CtxChatBot?,
    owners: Map<String, CtxChatBot>,
    featured: AgentFeatured,
    onManage: (CtxChatBot?) -> Unit,
    onReplace: (CtxChatBot?) -> Unit,
    onChanged: () -> Unit,
) {
    managing?.let { b ->
        CtxBotManage(
            owners[b.id] ?: b,
            rememberConnectTargets(true).values.toList(),
            featured = featured,
            onReplace = { onManage(null); onReplace(owners[b.id] ?: b) },
            onClose = { onManage(null) },
            onChanged = onChanged,
        )
    }
    replacing?.let { b ->
        AgentReplaceSheet(
            owners[b.id] ?: b,
            rememberConnectTargets(true).values.toList(),
            featured = featured,
            onClose = { onReplace(null) },
            onChanged = onChanged,
        )
    }
}
