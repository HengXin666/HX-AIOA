package com.hengxin.aioa.kit

/** 一条待办, 对应协议 TodoItem; prio 1 急, 2 普通, 3 以后; gh* 是服务端从 GitHub 同步的 issue 状态。 */
data class TodoRow(
    val id: String,
    val title: String,
    val note: String?,
    val state: String,
    val prio: Int,
    val src: Long?,
    val updated: Long,
    val created: Long = 0,
    val doneAt: Long? = null,
    val repo: String? = null,
    val issue: Int? = null,
    val parent: String? = null,
    val ghOpen: Boolean? = null,
    val ghComments: Int = 0,
    val ghParent: Int? = null,
    // 所在的群 (pdata 行 id 的前缀); 看全部待办时写回要用
    val channel: String = "",
    // 分区, 截止 (毫秒), 提前几分钟提醒, 闹钟响铃, 星标, 周期 (单位 day/week/month/year, 每 n 个), 已完成几期 (#105)
    val area: String? = null,
    val due: Long? = null,
    val remind: Int? = null,
    val alarm: Boolean = false,
    val star: Boolean = false,
    val everyUnit: String? = null,
    val everyN: Int = 1,
    val runs: Int = 0,
    // 周期待办推期前的截止, 撤销上次完成时退回去
    val prevDue: Long? = null,
    // 派活看板 (#1062): 派活方 (派活的 Agent 名) 与它的令牌 id, 谁在做, 关联的 issue / PR 链接 (https)
    val lead: String? = null,
    val leadId: String? = null,
    val who: String? = null,
    val link: String? = null,
    // 先后依赖 (#1100): 同群前置待办的 id, 都结束了它才算 "接下来" 能做的
    val after: List<String> = emptyList(),
) {
    val finished: Boolean get() = state == STATE_DONE || state == STATE_DROPPED

    /** 提醒时刻: 有截止且设了提醒, 还没完成。 */
    val fireAt: Long? get() = if (due != null && remind != null && !finished) due - remind * MINUTE_MS else null

    /** 分区: 没填时关联了仓库的算 "开发", 其余 "未分区"。 */
    val areaKey: String get() = area ?: if (repo != null) AREA_DEV else AREA_NONE

    companion object {
        const val STATE_DONE = "done"
        const val STATE_DROPPED = "dropped"
        const val STATE_OPEN = "open"
        const val STATE_DOING = "doing"
        const val STATE_HOLD = "hold"
        const val STATE_NEEDS_VERIFY = "needs_verify"
        const val AREA_DEV = "开发"
        const val AREA_NONE = "未分区"
        const val MINUTE_MS = 60_000L
    }
}
