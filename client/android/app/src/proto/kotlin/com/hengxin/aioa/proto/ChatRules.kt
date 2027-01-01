package com.hengxin.aioa.proto

// 群聊规则 (#528, 照协议 protocol/src/v1/chat-rules.ts 逐个移植, 规则全集 docs/design/chat-rules.md):
// 端上只调这里, 单测 ChatRulesTest 读协议同一批向量 protocol/test-vectors/chat/*.json
// 未读的三样 (SeenItem / UnreadGap / UnreadState) 定义在 Unread.kt

/** 打开群停在哪: 深链接定位的那条, 第一条未读 (画分隔线), 未读开头不在本地 (右上 "n 条未读" 往前取), 或底部 */
sealed interface OpenTarget {
    data class Focus(val seq: Long) : OpenTarget
    data class Unread(val seq: Long) : OpenTarget
    data class Fetch(val count: Int, val exact: Boolean) : OpenTarget
    data object Bottom : OpenTarget
}

/** 角标用的一条消息: deleted 为墓碑 (撤回或删除) */
data class BadgeMsg(val seq: Long, val by: String? = null, val deleted: Boolean = false, val mentions: List<String> = emptyList())

data class Badge(val unread: Int, val exact: Boolean, val mention: Boolean, val alerts: Int, val muted: Boolean)

/** 提醒判定的一条消息: 来源 id 与类型, 推送源的优先级, 发送人, @ 谁; remind 为事件带定时提醒 (data.remind) */
data class AlertMsg(val kind: String, val sourceId: String, val sourceType: String? = null, val priority: String? = null, val by: String? = null, val mentions: List<String>? = null, val remind: Boolean = false)

/** owner: 收件人是主账号 (只有主账号能接入 Agent, Agent 的发言算它自己的) */
data class AlertCtx(val channel: String, val domain: String? = null, val uid: String, val owner: Boolean, val prefs: NotifyPrefs)

enum class DeleteKind(val wire: String) { SERVER("server"), LOCAL("local") }

/** role: 我在这个群的身份 (owner / admin / member), 没加入或私聊为空; accountOwner: 主账号, 服务端把它当所有群的管理员 */
data class MsgPermsInput(val seq: Long, val ts: Long, val mine: Boolean, val hasFile: Boolean, val role: String? = null, val accountOwner: Boolean, val now: Long)

data class MsgPerms(val favorite: Boolean, val drive: Boolean, val recall: Boolean, val delete: DeleteKind)

/** 参与分组的一条: broken (撤回墓碑等) 下一条一定重新起头; card (回合卡) 它与下一条都起头 */
data class RunKey(val sender: String, val ts: Long, val broken: Boolean = false, val card: Boolean = false)

data class RowPreview(val at: Boolean, val draft: Boolean, val text: String)

object ChatRules {
    // 同协议 SOURCE_TYPE_USER / AGENT_SOURCE_TYPE / CTX_SOURCE_TYPE: 人, Agent 与外接机器人的发言, 提醒按 notifyOf
    const val SOURCE_USER = "user"
    const val SOURCE_AGENT = "agent"
    const val SOURCE_CTX = "ctx"
    val CHAT_SOURCES = setOf(SOURCE_USER, SOURCE_AGENT, SOURCE_CTX)
    const val KIND_EVENT = "event"
    const val UNREAD_COUNT_MAX = Unread.COUNT_MAX
    const val READ_FLUSH_MS = 1_000L
    const val RECALL_WINDOW_MS = 2 * 60_000L
    const val SEND_TIMEOUT_MS = 10_000L
    const val GROUP_GAP_MS = 5 * 60_000L
    const val DIVIDER_GAP_MS = 5 * 60_000L
    private const val DAY_MS = 86_400_000L
    private const val MIN_MS = 60_000L
    const val TXT_ROW_AT = "[有人@我]"
    const val TXT_ROW_DRAFT = "[草稿]"
    private const val ROLE_OWNER = "owner"
    private const val ROLE_ADMIN = "admin"

    // ---- 未读 (规则 1 2 3) ----

    fun seenOf(seq: Long, by: String?, deleted: Boolean, me: String?): SeenItem = SeenItem(seq, me != null && by == me, deleted)

    /** 别人发的, 没撤回也没删除, seq 大于已读位置 */
    fun isUnread(m: SeenItem, after: Long): Boolean = m.seq > after && !m.mine && !m.gone

    /** read: 已读 seq; more: 服务端还有更早的页; gap: 服务端报的页前未读, 只认按同一个已读位置数的 */
    fun unreadState(items: List<SeenItem>, read: Long, more: Boolean, gap: UnreadGap? = null): UnreadState {
        val fresh = items.filter { isUnread(it, read) }
        val loaded = !more || (items.firstOrNull()?.seq ?: Long.MAX_VALUE) <= read
        if (loaded) return UnreadState(fresh.size, fresh.firstOrNull()?.seq, loaded = true, exact = true)
        val known = gap?.takeIf { it.after == read }?.n
        return UnreadState(fresh.size + (known ?: 0), null, loaded = false, exact = known != null && known < UNREAD_COUNT_MAX)
    }

    /** 往上翻时 "n 条新消息": 离开底部时看到的最新 seq 之后别人发的, 撤回的不算 */
    fun newSince(items: List<SeenItem>, seen: Long): Int = items.count { isUnread(it, seen) }

    /** 上屏的消息推进已读位置: 只往前走 */
    fun readAfterView(read: Long, onScreen: List<Long>): Long = onScreen.fold(read) { a, s -> maxOf(a, s) }

    fun openTarget(st: UnreadState, focus: Long? = null): OpenTarget = when {
        focus != null -> OpenTarget.Focus(focus)
        st.count == 0 -> OpenTarget.Bottom
        st.first != null -> OpenTarget.Unread(st.first)
        else -> OpenTarget.Fetch(st.count, st.exact)
    }

    // ---- 角标 (规则 6): 免打扰的群也数未读, 画成灰色, 不计入总数 ----

    fun mentionsUser(mentions: List<String>?, uid: String?): Boolean = mentions.orEmpty().any { it == Mentions.ALL || (uid != null && it == uid) }

    fun badgeOf(msgs: List<BadgeMsg>, read: Long, me: String?, mode: NotifyMode, alert: (BadgeMsg) -> Boolean, more: Boolean = false, gap: UnreadGap? = null): Badge {
        val seen = msgs.map { seenOf(it.seq, it.by, it.deleted, me) }
        val fresh = msgs.filterIndexed { i, _ -> isUnread(seen[i], read) }
        val st = unreadState(seen, read, more, gap)
        return Badge(st.count, st.exact, fresh.any { mentionsUser(it.mentions, me) }, fresh.count(alert), mode == NotifyMode.MUTE)
    }

    /** 总数 (安卓底栏, 桌面图标): 只加没免打扰的 */
    fun badgeTotal(badges: Iterable<Pair<Int, Boolean>>): Int = badges.sumOf { (unread, muted) -> if (muted) 0 else unread }

    // ---- 提醒 (规则 5 6): 人, Agent 与外接机器人的发言按 notifyOf, 其余来源 (告警, 数据, 邮件) 按 pushNotifies ----

    fun isChatSource(type: String?): Boolean = type in CHAT_SOURCES

    /** 这条消息要不要提醒这个人 (响铃, 横幅, 角标的提醒数同一个判定); 是不是群成员由调用方先判 */
    fun alertOf(m: AlertMsg, c: AlertCtx): Boolean {
        if (!isChatSource(m.sourceType)) return pushNotifies(PushNotifyMsg(c.channel, c.domain, m.priority, m.kind == KIND_EVENT && m.remind), c.prefs)
        val agents = if (c.owner && m.sourceType == SOURCE_AGENT) setOf(m.sourceId) else emptySet()
        return notifyOf(NotifyMsg(c.channel, c.domain, m.by, m.sourceId, m.mentions.orEmpty()), NotifyMe(c.uid, agents), c.prefs)
    }

    // ---- 撤回与消息操作 (规则 4) ----

    fun withinRecall(ts: Long, now: Long): Boolean = now - ts <= RECALL_WINDOW_MS

    fun isGroupAdmin(role: String?, accountOwner: Boolean): Boolean = accountOwner || role == ROLE_OWNER || role == ROLE_ADMIN

    fun canRecall(seq: Long, ts: Long, mine: Boolean, role: String?, accountOwner: Boolean, now: Long): Boolean =
        seq > 0 && (isGroupAdmin(role, accountOwner) || (mine && withinRecall(ts, now)))

    fun deleteKind(role: String?, accountOwner: Boolean): DeleteKind = if (isGroupAdmin(role, accountOwner)) DeleteKind.SERVER else DeleteKind.LOCAL

    fun canFavorite(): Boolean = true

    fun msgPerms(p: MsgPermsInput): MsgPerms =
        MsgPerms(canFavorite(), p.hasFile, canRecall(p.seq, p.ts, p.mine, p.role, p.accountOwner, p.now), deleteKind(p.role, p.accountOwner))

    // ---- @ (提醒的输入): "@小明" 不能算进 "@小明的助手", 后面得是空白或结尾 ----

    fun hasTag(text: String, tag: String): Boolean {
        if (tag.isEmpty()) return false
        var i = text.indexOf(tag)
        while (i >= 0) {
            val end = i + tag.length
            if (end >= text.length || text[end].isWhitespace()) return true
            i = text.indexOf(tag, i + 1)
        }
        return false
    }

    /** 发出去的 mentions: picked 是 "@名字" → 目标 id (按选的先后), 只带正文里还留着的, 去重 */
    fun sentMentions(text: String, picked: List<Pair<String, String>>): List<String> =
        picked.filter { (tag, _) -> hasTag(text, tag) }.map { it.second }.distinct()

    // ---- 发送: 这么久没收到 sent 就标失败; 重试沿用原 cid, 服务端按 cid 去重 ----

    /** sentAt 为 0 表示还没交给连接 (上传中或直接失败), 不计时 */
    fun sendExpired(sentAt: Long, now: Long): Boolean = sentAt > 0 && now - sentAt >= SEND_TIMEOUT_MS

    fun retryCid(cid: String): String = cid

    // ---- 分组与时间分隔行 ----

    fun startsRun(prev: RunKey?, cur: RunKey): Boolean =
        prev == null || prev.broken || prev.card || cur.card || prev.sender != cur.sender || cur.ts - prev.ts > GROUP_GAP_MS

    /** tzMin 是看的人所在时区比 UTC 快几分钟 (东八区 480) */
    fun dividerBefore(prevTs: Long?, ts: Long, tzMin: Int): Boolean {
        if (prevTs == null) return true
        fun day(t: Long) = Math.floorDiv(t + tzMin * MIN_MS, DAY_MS)
        return ts - prevTs > DIVIDER_GAP_MS || day(ts) != day(prevTs)
    }

    // ---- 会话列表行 (规则 7) ----

    /** group: 群聊写发送人, 单聊与来源群只写内容; mention 为有未读的 @ 我或 @全体 */
    fun rowPreview(mention: Boolean, draft: String?, sender: String?, text: String, group: Boolean): RowPreview {
        val d = draft?.trim().orEmpty()
        val body = when {
            d.isNotEmpty() -> d
            group && !sender.isNullOrEmpty() -> "$sender: $text"
            else -> text
        }
        return RowPreview(mention, d.isNotEmpty(), body)
    }
}
