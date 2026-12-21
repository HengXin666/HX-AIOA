package com.hengxin.aioa.proto

// 两端列 Agent 的行的次行 (#877 盲审, 切点 ui.chat.agents.line): 照协议 agent-line.ts 移植, "接入人 · 类型 · 触发方式" (再接组头没写的分组段),
// 状态只在行尾一个胶囊, 额度在下面一行 (QUOTA_LINES); AgentLineTest 与 Web 同样的样子
object AgentLine {
    const val POINT = "ui.chat.agents.line"
    const val SEP = " · "
    const val OWNER = "群主"
    const val ME = "我"
    // 外接令牌按接入方式: 桥接 (经网关收 @), @ 触发 (自己监听), 只读 (不收 @); 同协议 AGENT_TRIGGER_LABEL
    val TRIGGER = linkedMapOf("bridge" to "桥接", "readwrite" to "@ 触发", "readonly" to "只读")
    // 额度在行下面只占一行 (同协议 AGENT_QUOTA_LINES)
    const val QUOTA_LINES = 1

    /** 切点 ui.chat.agents.line 的 core: "小红 接入 · 云 Agent · 桥接 · 主账号"。 */
    fun of(who: String, kind: AgentKind?, trigger: String, more: String? = null): String =
        listOf("$who 接入", AgentKinds.familyLabel(kind), trigger, more.orEmpty()).filter { it.isNotEmpty() }.joinToString(SEP)

    /** 外接令牌的触发方式; 没给 mode 时按能不能 @ 推。 */
    fun botTrigger(mode: String?, canMention: Boolean): String = TRIGGER[mode] ?: TRIGGER.getValue(if (canMention) "readwrite" else "readonly")

    /** 定时巡群的触发方式: "定时巡群 · 即时收 @" / "定时巡群 · 定时收 @"。 */
    fun pollTrigger(relays: Boolean): String = "${CloudMode.POLL.tab}$SEP${AgentKinds.pollAtNote(relays)}"
}
