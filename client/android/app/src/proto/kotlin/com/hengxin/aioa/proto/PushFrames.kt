package com.hengxin.aioa.proto

/**
 * 推送代替轮询 (#1169, 同协议 frames.ts / plugin-cloud-agent.ts 与 Web core/push-sync.ts): 新帧的名字与收到后要不要重取的判定。
 * 解码在 Frames.kt, 分发在 ui/PushBus.kt; 纯数据, App 与桌面单测共编。
 */
object PushFrames {
    const val MENTION_STATUS = "mention_status"
    const val CTX_GRANT = "ctx_grant"
    const val WORKSPACE_UPDATE = "workspace_update"
    const val CA_REPLY = "ca_reply"

    // 没有推送源时才兜底慢读, 且只在前台 (同 Web ConnectLive FALLBACK_MS 与 WORKSPACE_FALLBACK_MS)
    const val CONNECT_FALLBACK_MS = 30_000L
    const val WORKSPACE_FALLBACK_MS = 60_000L

    // 云端状态词 (同 Web ConnectLive 的 setStatus): 忙写 working, 闲写 idle, 有未读的闲下来仍是 unread
    const val WORKING = "working"
    const val IDLE = "idle"
    const val UNREAD = "unread"

    /** 接入窗口的授权要重读 (同 Web ConnectLive): agent_joined 的 ref 或 ctx_grant 的 id 对上这条授权。 */
    fun grantHit(id: String, joinedRef: String? = null, openedId: String? = null): Boolean = id.isNotEmpty() && (joinedRef == id || openedId == id)

    /** 事件流里的忙闲换成状态词, 不再重读 (#1169)。 */
    fun busyStatus(was: String?, busy: Boolean): String = if (busy) WORKING else if (was == UNREAD) UNREAD else IDLE

    /** 事件里的 Agent 是不是接入的这个: 两边都带了账号才比账号 (同 Web ConnectLive)。 */
    fun sameTarget(agentId: String?, accountId: String?, targetAgent: String, targetAccount: String?): Boolean =
        agentId == targetAgent && (targetAccount == null || accountId == null || accountId == targetAccount)

    /** workspace_update 的连接命中本群映射的任一绑定才重取 (同 Web useChatWorkspace); 没映射不取。 */
    fun workspaceHit(mapping: WsMapping?, conn: String): Boolean = conn.isNotEmpty() && mapping?.binds?.any { it.conn == conn } == true
}
