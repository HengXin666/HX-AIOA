package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.ROLE_OWNER

// 照 protocol ctxRoomKey: 本群 GET ctx 只随外接开关, 范围读开关与定时巡群名单变, 游标 / 报到 / lastRun 这类记账不重读 (#1471)
// 安卓 ChatAgent 没有 product 与 task, 名单只取 name, sourceId, plugin 与是否接了网关对话; 成员视图没有 agents, 服务端只在真改资料时推给成员, 成员仍按 updated 重读
object CtxRoomKey {
    fun of(meta: ChatMeta?): List<Any?> = listOf(
        meta?.ctx != false,
        meta?.scopeRead != false,
        meta?.agents.orEmpty().map { listOf(it.name, it.sourceId, it.plugin, it.target?.let { t -> t.accountId != null && t.projectId != null } == true) },
        meta?.takeIf { it.role != null && it.role != ROLE_OWNER }?.updated,
    )
}
