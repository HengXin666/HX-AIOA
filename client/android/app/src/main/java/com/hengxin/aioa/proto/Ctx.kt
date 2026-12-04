package com.hengxin.aioa.proto

// 外接令牌 (#266): 照 protocol/src/v1/ctx.ts 移植, 只放客户端用到的类型与常量
object Ctx {
    const val TOKEN_PREFIX = "hxc_"
    const val ID_PREFIX = "ctx_"
    const val MENTION_PREFIX = "ctx:"
    const val SOURCE_TYPE = "ctx"
    const val MASK_TEXT = "[已屏蔽]"
    const val REDACT_TEXT = "***"
    const val ALIAS_PREFIX = "alias:"
    const val TTL_DEFAULT_DAYS = 90
    const val TTL_MAX_DAYS = 365
    const val SETTING_TTL = "ctxTtlDays"
    const val NAME_MAX = 32
    const val QUOTE_CHARS = 20

    const val PATH_GRANTS = "api/v1/ctx-grants"
    const val PATH_FILTERS = "api/v1/ctx-filters"
    const val SEG_GRANTS = "ctx-grants"
    const val SEG_FILTERS = "ctx-filters"

    fun mention(id: String) = MENTION_PREFIX + id

    /** 机器人回帖的来源 id 与 @ 目标同形。 */
    fun sourceId(id: String) = mention(id)

    fun isCtxSource(sid: String?) = sid?.startsWith(MENTION_PREFIX) == true
}

/** 范围跟 #259 的层级走: 工作区 w:, 项目 j:, 域 d:, 单群 channel。 */
sealed class CtxScope(val kind: CtxScopeKind) {
    data class Workspace(val id: String) : CtxScope(CtxScopeKind.WORKSPACE)
    data class Project(val id: String) : CtxScope(CtxScopeKind.PROJECT)
    data class Domain(val id: String) : CtxScope(CtxScopeKind.DOMAIN)
    data class Room(val channel: String) : CtxScope(CtxScopeKind.ROOM)

    /** 工作区 / 项目 / 域给 id, 单群给 channel。 */
    val target: String get() = when (this) {
        is Workspace -> id
        is Project -> id
        is Domain -> id
        is Room -> channel
    }

    companion object {
        fun of(kind: CtxScopeKind, target: String): CtxScope = when (kind) {
            CtxScopeKind.WORKSPACE -> Workspace(target)
            CtxScopeKind.PROJECT -> Project(target)
            CtxScopeKind.DOMAIN -> Domain(target)
            CtxScopeKind.ROOM -> Room(target)
        }
    }
}

enum class CtxScopeKind(val wire: String, val prefix: String) {
    WORKSPACE("workspace", "w:"),
    PROJECT("project", "j:"),
    DOMAIN("domain", "d:"),
    ROOM("room", "");

    companion object {
        fun of(wire: String?): CtxScopeKind? = entries.firstOrNull { it.wire == wire }
    }
}

enum class CtxPerm(val wire: String) {
    READ("read"), LISTEN("listen"), SEND("send");

    companion object {
        fun of(wire: String?): CtxPerm? = entries.firstOrNull { it.wire == wire }
    }
}

const val CTX_TRIGGER_MENTION = "mention"

data class CtxGrant(
    val id: String,
    val name: String,
    val uid: String,
    val scope: CtxScope,
    val perms: List<CtxPerm>,
    val triggers: List<String>,
    val filter: String? = null,
    val prefix: String,
    val created: Long,
    val expires: Long,
    val used: Long? = null,
    val client: String? = null,
) {
    fun expired(now: Long) = expires <= now
}

/** 一个群在 #259 层级里的位置; 域给原始 id (不带 d:)。 */
data class CtxPlace(val channel: String, val workspace: String? = null, val project: String? = null, val domain: String? = null)

/** 令牌范围是否盖住这个群 (服务端实时展开, 这里只给本地展示与 @ 候选用)。 */
fun CtxScope.covers(place: CtxPlace): Boolean = when (this) {
    is CtxScope.Room -> channel == place.channel
    is CtxScope.Workspace -> place.workspace != null && id == place.workspace
    is CtxScope.Project -> place.project != null && id == place.project
    is CtxScope.Domain -> place.domain != null && id == CtxScopeKind.DOMAIN.prefix + place.domain
}

// 过滤器: 账号在设置里声明, 令牌引用, Agent 看不到; drop / mask 命中即停, redact / alias 可叠加
enum class CtxMatchKind(val wire: String) {
    TEXT("text"), FILE("file"), CARD("card"), BUNDLE("bundle");

    companion object {
        fun of(wire: String?): CtxMatchKind? = entries.firstOrNull { it.wire == wire }
    }
}

data class CtxMatch(
    val from: List<String>? = null,
    val rooms: List<String>? = null,
    val kinds: List<CtxMatchKind>? = null,
    val text: String? = null,
)

sealed class CtxRule(val action: CtxRuleAction) {
    abstract val `when`: CtxMatch

    data class Drop(override val `when`: CtxMatch) : CtxRule(CtxRuleAction.DROP)
    data class Mask(override val `when`: CtxMatch, val with: String? = null) : CtxRule(CtxRuleAction.MASK)
    data class Redact(override val `when`: CtxMatch, val pattern: String, val with: String? = null) : CtxRule(CtxRuleAction.REDACT)
    data class Alias(override val `when`: CtxMatch, val `as`: String) : CtxRule(CtxRuleAction.ALIAS)
}

enum class CtxRuleAction(val wire: String) {
    DROP("drop"), MASK("mask"), REDACT("redact"), ALIAS("alias");

    companion object {
        fun of(wire: String?): CtxRuleAction? = entries.firstOrNull { it.wire == wire }
    }
}

data class CtxFilter(val id: String, val name: String, val rules: List<CtxRule>, val v: Int = 1)

// 对外的消息形状: 过滤与预览都只看它
enum class CtxMsgKind(val wire: String, val match: CtxMatchKind) {
    TEXT("text", CtxMatchKind.TEXT),
    IMAGE("image", CtxMatchKind.FILE),
    FILE("file", CtxMatchKind.FILE),
    CARD("card", CtxMatchKind.CARD),
    FEED("feed", CtxMatchKind.CARD),
    MAIL("mail", CtxMatchKind.CARD),
    BUNDLE("bundle", CtxMatchKind.BUNDLE),
}

data class CtxQuote(val seq: Long, val from: String, val name: String, val text: String)
data class CtxAttach(val type: String, val summary: String, val handle: String)
data class CtxBundleItem(val from: String, val name: String, val text: String)
data class CtxBundleCard(val count: Int, val head: List<CtxBundleItem>, val room: String? = null)

data class CtxMsg(
    val seq: Long,
    val ts: Long,
    val room: String,
    val from: String,
    val name: String,
    val kind: CtxMsgKind,
    val text: String,
    val roomName: String? = null,
    val bot: Boolean = false,
    val masked: Boolean = false,
    val gone: Boolean = false,
    val quote: CtxQuote? = null,
    val attach: CtxAttach? = null,
    val bundle: CtxBundleCard? = null,
    val mentions: List<String> = emptyList(),
)

// 颁发 / 列表 / 吊销 (账号登录态)
data class CtxGrantCreate(
    val name: String,
    val scope: CtxScope,
    val perms: List<CtxPerm>,
    val triggers: List<String>? = null,
    val filter: String? = null,
    val ttlDays: Int? = null,
)

data class CtxGrantIssued(val grant: CtxGrant, val token: String, val prompt: String)
