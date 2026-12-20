package com.hengxin.aioa.proto

// 项目模型 (#259) 的协议类型与提醒判定, 照 protocol/src/v1/projects.ts 移植; 权限布尔只读服务端下发的, 客户端不推算
const val NOVICE_WORKSPACE_ID = "w:novice"
const val NOVICE_WORKSPACE_NAME = "新手村"
const val DM_PROJECT_ID = "j:dm"
const val DM_PROJECT_NAME = "私聊"
const val DOMAIN_TARGET_PREFIX = "d:"
const val MAX_PROJECT_STARS = 200
const val NOTIFY_ALL_SETTING = "notifyAll"
const val DM_PREFIX = "dm:"

fun domainTarget(domain: String): String = DOMAIN_TARGET_PREFIX + domain

/** 线上的字符串值; 不认识的值解码为 null。 */
interface Wire {
    val wire: String
}

inline fun <reified E> wireOf(s: String?): E? where E : Enum<E>, E : Wire = enumValues<E>().firstOrNull { it.wire == s }

enum class CreateProjectMode(override val wire: String) : Wire { ANYONE("anyone"), APPROVAL("approval"), ADMIN("admin"), NONE("none") }
enum class WorkspaceRole(override val wire: String) : Wire { ADMIN("admin"), MEMBER("member") }
enum class ProjectRole(override val wire: String) : Wire { ADMIN("admin"), MEMBER("member") }
enum class ProjectAccess(override val wire: String) : Wire { PUBLIC("public"), WORKSPACE("workspace"), INVITE("invite") }
enum class ProjectStatus(override val wire: String) : Wire { ACTIVE("active"), PENDING("pending") }
enum class NotifyMode(override val wire: String) : Wire { MUTE("mute"), ALL("all"), DEFAULT("default") }
enum class StarKind(override val wire: String) : Wire { PROJECT("project"), DOMAIN("domain"), CHAT("chat") }
/** 我点 "新建项目" 会怎样, 服务端算好。 */
enum class CreateOption(override val wire: String) : Wire { DIRECT("direct"), APPROVAL("approval"), NO("no") }

data class StarRef(val k: StarKind, val id: String)

/** createProject 只在 manage 时给; icon 是自选图标引用 (#399, 图标库名字 / img:<头像 id> / svg:<头像 id>), 没设为 null。 */
data class WorkspaceView(
    val id: String,
    val name: String,
    val builtin: Boolean,
    val ord: Int,
    val member: Boolean,
    val manage: Boolean,
    val create: CreateOption,
    val createProject: CreateProjectMode? = null,
    val icon: String? = null,
)

/** notify 没设为 null (跟上一级); 显式 default 也给。 */
data class DomainView(val id: String, val name: String, val ord: Int, val notify: NotifyMode? = null, val icon: String? = null)

/** title / avatar 只在我未加入时给。 */
data class PlaceView(val channel: String, val domain: String? = null, val ord: Int, val title: String? = null, val avatar: String? = null)

/** role 为 null = 未加入; builtin 只有私聊项目是 "dm"; icon 同工作区图标 (#411), 没设为 null。 */
data class ProjectView(
    val id: String,
    val workspace: String,
    val name: String,
    val access: ProjectAccess,
    val status: ProjectStatus,
    val createdBy: String,
    val created: Long,
    val ord: Int,
    val builtin: String? = null,
    val role: ProjectRole? = null,
    val manage: Boolean,
    val domains: List<DomainView>,
    val chats: List<PlaceView>,
    val icon: String? = null,
    /** 项目层映射的 hxoa 工作区的 GitHub 仓库 (#845), 服务端算好只读。 */
    val repoInherit: RepoRef? = null,
) {
    val joined get() = role != null
}

/** projects 帧与 GET /projects 同形, 按收帧人计算。 */
data class ProjectsView(val workspaces: List<WorkspaceView>, val projects: List<ProjectView>, val stars: List<StarRef>) {
    fun project(id: String): ProjectView? = projects.firstOrNull { it.id == id }

    /** 群所在的项目与位置; 单聊归私聊项目 (位置为 null), 视图里还没有的群为 null。 */
    fun placeOf(channel: String): Pair<ProjectView, PlaceView?>? {
        if (channel.startsWith(DM_PREFIX)) return project(DM_PROJECT_ID)?.let { it to null }
        for (p in projects) p.chats.firstOrNull { it.channel == channel }?.let { return p to it }
        return null
    }

    /** 群在哪个项目, 同协议 projectOfChat: 单聊为 j:dm, 视图里还没有的群为 null。 */
    fun projectOfChat(channel: String): String? = if (channel.startsWith(DM_PREFIX)) DM_PROJECT_ID else placeOf(channel)?.first?.id

    fun domainOf(channel: String): String? = placeOf(channel)?.second?.domain

    /** 成员才收提醒: 群在项目里要已加入, 单聊与视图里还没有的群看群成员 (收得到就是)。 */
    fun notifyMember(channel: String): Boolean = placeOf(channel)?.first?.let { it.id == DM_PROJECT_ID || it.joined } ?: true

    /** 按群的 ChatMeta.notify 与本视图的域设置拼出 notifyOf 的偏好。 */
    fun prefs(chatModes: Map<String, NotifyMode>, all: Boolean): NotifyPrefs {
        val domains = projects.flatMap { p -> p.domains.mapNotNull { d -> d.notify?.let { domainTarget(d.id) to it } } }
        return NotifyPrefs(all, domains.toMap() + chatModes)
    }

    /**
     * 客户端版的服务端 notifies: 不是成员不推, 非聊天来源 (告警, 数据, 邮件) 按 pushNotifies, 其余按 notifyOf。
     * msg.domain 不用填, 从本视图取。
     */
    fun notifies(msg: NotifyMsg, me: NotifyMe, chatModes: Map<String, NotifyMode>, all: Boolean, chatSource: Boolean = true, priority: String? = null, remind: Boolean = false): Boolean {
        if (!notifyMember(msg.channel)) return false
        val domain = domainOf(msg.channel)
        if (!chatSource) return pushNotifies(PushNotifyMsg(msg.channel, domain, priority, remind), prefs(chatModes, all))
        return notifyOf(msg.copy(domain = domain), me, prefs(chatModes, all))
    }

    companion object {
        val EMPTY = ProjectsView(emptyList(), emptyList(), emptyList())
    }
}

/** 连接, 重连与 resync 推整份; 之后按项目增量, 项目内任何变化整条重发, 失去可见性 = remove。 */
sealed interface ProjectsFrame {
    data class Full(val view: ProjectsView) : ProjectsFrame
    data class Delta(
        val upsertWorkspaces: List<WorkspaceView> = emptyList(),
        val upsertProjects: List<ProjectView> = emptyList(),
        val removeWorkspaces: List<String> = emptyList(),
        val removeProjects: List<String> = emptyList(),
        val stars: List<StarRef>? = null,
    ) : ProjectsFrame
}

/** 合帧: 整份替换; 增量按 id 整条替换 (新的追加在后), remove 删掉, stars 整份替换。 */
fun ProjectsView.apply(frame: ProjectsFrame): ProjectsView = when (frame) {
    is ProjectsFrame.Full -> frame.view
    is ProjectsFrame.Delta -> ProjectsView(
        upsertById(workspaces, frame.upsertWorkspaces, frame.removeWorkspaces) { it.id },
        upsertById(projects, frame.upsertProjects, frame.removeProjects) { it.id },
        frame.stars ?: stars,
    )
}

private fun <T> upsertById(old: List<T>, upsert: List<T>, remove: List<String>, id: (T) -> String): List<T> {
    val next = upsert.associateBy(id)
    val gone = remove.toSet()
    val kept = old.filter { id(it) !in gone }.map { next[id(it)] ?: it }
    val have = kept.map(id).toSet()
    return kept + upsert.filter { id(it) !in have && id(it) !in gone }
}

// 提醒 (#259): 与协议 effectiveNotify / notifyModeOf / notifyOf 同一规则
data class NotifyMsg(val channel: String, val domain: String? = null, val by: String? = null, val src: String? = null, val mentions: List<String> = emptyList())

/** agents 为我创建的 Agent 的来源 id。 */
data class NotifyMe(val uid: String, val agents: Set<String> = emptySet())

/** modes 是 notify_pref 的 target (群 channel 或 d:<域>) -> mode, all 为个人设置 "所有消息都提醒"。 */
data class NotifyPrefs(val all: Boolean = false, val modes: Map<String, NotifyMode> = emptyMap())

/** 生效的模式: 群 > 域 > 全局; 显式写了 default 也会盖住上一级, 没设才跟上一级。 */
fun effectiveNotify(chat: NotifyMode?, domain: NotifyMode?, all: Boolean): NotifyMode =
    chat ?: domain ?: if (all) NotifyMode.ALL else NotifyMode.DEFAULT

fun notifyModeOf(msg: NotifyMsg, prefs: NotifyPrefs): NotifyMode =
    effectiveNotify(prefs.modes[msg.channel], msg.domain?.let { prefs.modes[domainTarget(it)] }, prefs.all)

private fun mentionsMe(msg: NotifyMsg, uid: String) = msg.mentions.any { it == uid || it == Mentions.ALL }

const val PRIORITY_NEED_ME = "need_me"

/** 推送源 (告警, 数据, 邮件) 在群里的消息: 不会 @ 人, need_me 就是它的 @ 我, remind 为定时提醒。 */
data class PushNotifyMsg(val channel: String, val domain: String? = null, val priority: String? = null, val remind: Boolean = false)

/** 同协议 pushNotifies 的表: 全部提醒都推, 默认推 need_me 与定时提醒, 免打扰只推定时提醒。 */
fun pushNotifies(msg: PushNotifyMsg, prefs: NotifyPrefs): Boolean = when (notifyModeOf(NotifyMsg(msg.channel, msg.domain), prefs)) {
    NotifyMode.ALL -> true
    NotifyMode.DEFAULT -> msg.priority == PRIORITY_NEED_ME || msg.remind
    NotifyMode.MUTE -> msg.remind
}

/** 要不要提醒我; 自己发的不提醒, 单聊没免打扰时每条都提醒, 免打扰时 (含单聊) 什么都不提醒, @ 我与 @全体也不。 */
fun notifyOf(msg: NotifyMsg, me: NotifyMe, prefs: NotifyPrefs): Boolean {
    if (msg.by == me.uid) return false
    return when (notifyModeOf(msg, prefs)) {
        NotifyMode.ALL -> true
        NotifyMode.DEFAULT -> msg.channel.startsWith(DM_PREFIX) || mentionsMe(msg, me.uid) || (msg.src != null && msg.src in me.agents)
        NotifyMode.MUTE -> false
    }
}
