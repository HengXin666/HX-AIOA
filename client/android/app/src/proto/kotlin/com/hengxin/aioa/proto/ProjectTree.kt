package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.WsGroup
import com.hengxin.aioa.kit.WsProject
import com.hengxin.aioa.kit.WsTree

// 切换弹层的项目树与进入项目后的首页分组 (#309), 只读 ProjectsView, 不推算权限; App 与截图共用
// 项目之间绝对隔离 (#334): 首页永远在一个项目里 (私聊或 ProjectsView 的项目), 没有跨项目的全部会话
// 没有未归类 (#354): 服务端把没位置的群收进我的项目, 客户端不再单列
private const val OTHER_WORKSPACE = "其它"
// 工作区 (#399) 与项目 (#411) 都用协议里的 icon, 没设是空引用, 行上画吉祥物; 私聊行没有图标
private const val NO_ICON = ""

fun accessLabel(a: ProjectAccess): String = when (a) {
    ProjectAccess.PUBLIC -> "公开"
    ProjectAccess.WORKSPACE -> "工作区"
    ProjectAccess.INVITE -> "邀请制"
}

/** 打开 App 停在哪: 上次进入的项目还在就回它, 否则私聊; 视图还没到时先信上次的。 */
fun ProjectsView.landing(last: String?): String = when {
    last == null -> DM_PROJECT_ID
    projects.isEmpty() -> last
    last == DM_PROJECT_ID || project(last) != null -> last
    else -> DM_PROJECT_ID
}

/** 主岛与顶栏写的名字; 不认识的 id 当私聊 (landing 会把它换掉)。 */
fun ProjectsView.titleOf(id: String): String = project(id)?.name ?: DM_PROJECT_NAME

/** 顶栏项目名上方的小字: 普通项目写所在工作区, 私聊不属于工作区。 */
fun ProjectsView.workspaceOf(id: String): String? = project(id)?.takeIf { it.id != DM_PROJECT_ID }?.let { p -> workspaces.firstOrNull { it.id == p.workspace }?.name }

/** 会话属不属于这个项目: 私聊只有单聊, 普通项目只有它 chats 里的群。 */
fun ProjectsView.inScope(id: String, channel: String): Boolean = projectOfChat(channel) == id

/** 在这个项目的首页新建群: 服务端给了 manage 才带上项目 id (#354, 带 project 要能管理该项目); 私聊里或不能管理时不带, 服务端收进我的项目。 */
fun ProjectsView.newGroupProject(current: String): String? = project(current)?.takeIf { it.manage && it.id != DM_PROJECT_ID }?.id

/** 在这个项目的首页建域, 往域里建群与挪群 (#461): 服务端给了 manage 且已通过审批 (服务端加域要 active); 私聊没有域。 */
fun ProjectsView.manageHere(current: String): ProjectView? = project(current)?.takeIf { it.manage && it.id != DM_PROJECT_ID && it.status == ProjectStatus.ACTIVE }

/** 铃铛 (需要我) 的一条归不归这个项目: 有会话的按会话; 没有会话的 Agent 任务归私聊, 要我回答的事不能丢。 */
fun ProjectsView.ownsActivity(id: String, channel: String?): Boolean = if (channel == null) id == DM_PROJECT_ID else inScope(id, channel)

/** 进行中折叠条的一条 (#334): 只放会话属于本项目的; 没有会话的 Agent 任务不进任何项目, 在 Agent 任务页看。 */
fun ProjectsView.inFold(id: String, channel: String?): Boolean = channel != null && inScope(id, channel)

/** 首页列表里的会话: 普通项目是它的 chats (按 域 → 群 的顺序), 私聊是我有的单聊。 */
fun ProjectsView.homeChannels(id: String, mine: Collection<String>): List<String> =
    project(id)?.takeIf { it.id != DM_PROJECT_ID }?.sections()?.flatMap { s -> s.chats.map { it.channel } } ?: mine.filter { inScope(id, it) }

/**
 * 切换树: 固定行 私聊; 工作区按 ord, 其下项目按 ord, 私聊不进工作区。没有跨项目的 "全部会话" 行。
 * latest 是我的群 channel -> 最近一条的时间; unread 是 channel -> 未读数 (项目里合计); current 是当前项目 id。
 */
fun ProjectsView.switchTree(latest: Map<String, Long>, current: String, unread: Map<String, Int> = emptyMap()): WsTree {
    val starred = stars.filter { it.k == StarKind.PROJECT }.map { it.id }.toSet()
    val dms = latest.filterKeys { it.startsWith(DM_PREFIX) }
    val fixed = listOf(WsProject(DM_PROJECT_ID, titleOf(DM_PROJECT_ID), NO_ICON, "${dms.size} 个单聊", starred = DM_PROJECT_ID in starred, current = current == DM_PROJECT_ID, latest = dms.values.maxOrNull() ?: 0L, unread = dms.keys.sumOf { unread[it] ?: 0 }))
    fun row(p: ProjectView) = WsProject(
        p.id, p.name, p.icon.orEmpty(),
        "${p.chats.size} 个群" + if (p.joined) "" else " · 未加入",
        tag = accessLabel(p.access).takeIf { p.access != ProjectAccess.WORKSPACE },
        pending = p.status == ProjectStatus.PENDING,
        joined = p.joined,
        starred = p.id in starred,
        current = p.id == current,
        latest = p.chats.maxOfOrNull { latest[it.channel] ?: 0L } ?: 0L,
        unread = p.chats.sumOf { unread[it.channel] ?: 0 },
    )
    val byWs = projects.filter { it.id != DM_PROJECT_ID }.sortedBy { it.ord }.groupBy { it.workspace }
    val known = workspaces.sortedBy { it.ord }.mapNotNull { w -> byWs[w.id]?.let { WsGroup(w.id, w.name, it.map(::row), w.icon.orEmpty(), w.manage) } }
    val have = workspaces.map { it.id }.toSet()
    val orphans = byWs.filterKeys { it !in have }.values.flatten()
    val groups = if (orphans.isEmpty()) known else known + WsGroup(OTHER_WORKSPACE, OTHER_WORKSPACE, orphans.map(::row))
    return WsTree(fixed, groups)
}

/** 进入项目后首页的一段: 域并入项目 (#2426), 导航里不再分域, domain 恒为空 (留着字段给旧调用方降级显示)。 */
data class ProjectSection(val domain: DomainView?, val chats: List<PlaceView>)

/** 项目首页: 一段平铺全部群, 先是原来不在域里的, 再按原域序接上原域里的 (同 Web chat-list/layout.ts 不再分域)。 */
fun ProjectView.sections(): List<ProjectSection> {
    val loose = chats.filter { it.domain == null || domains.none { d -> d.id == it.domain } }.sortedBy { it.ord }
    val inDomains = domains.sortedBy { it.ord }.flatMap { d -> chats.filter { it.domain == d.id }.sortedBy { it.ord } }
    return listOf(loose + inDomains).filter { it.isNotEmpty() }.map { ProjectSection(null, it) }
}

/** 群在哪: "项目 · 域" (不在域里只写项目); 视图里还没有这个群时为 null。 */
fun ProjectsView.placeLabel(channel: String): String? {
    val (p, place) = placeOf(channel) ?: return null
    val domain = place?.domain?.let { id -> p.domains.firstOrNull { it.id == id }?.name }
    return listOfNotNull(p.name, domain).joinToString(" · ")
}
