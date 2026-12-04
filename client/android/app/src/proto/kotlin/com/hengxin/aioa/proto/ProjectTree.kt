package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.WsGroup
import com.hengxin.aioa.kit.WsProject
import com.hengxin.aioa.kit.WsTree

// 切换弹层的项目树与进入项目后的首页分组 (#309), 只读 ProjectsView, 不推算权限; App 与截图共用
// 项目之间绝对隔离 (#334): 首页永远在一个项目里 (私聊, 未归类或 ProjectsView 的项目), 没有跨项目的全部会话
const val UNCLASSIFIED_ID = "j:unclassified"
const val UNCLASSIFIED_NAME = "未归类"
private const val OTHER_WORKSPACE = "其它"
private const val ICON_DM = "message-circle"
private const val ICON_LOOSE = "inbox"
// 文件夹只代表工作区, 项目用 layers
private const val ICON_PROJECT = "layers"

fun accessLabel(a: ProjectAccess): String = when (a) {
    ProjectAccess.PUBLIC -> "公开"
    ProjectAccess.WORKSPACE -> "工作区"
    ProjectAccess.INVITE -> "邀请制"
}

/** 打开 App 停在哪: 上次进入的项目还在就回它, 否则私聊; 视图还没到时先信上次的。 */
fun ProjectsView.landing(last: String?): String = when {
    last == null -> DM_PROJECT_ID
    projects.isEmpty() -> last
    last == DM_PROJECT_ID || last == UNCLASSIFIED_ID || project(last) != null -> last
    else -> DM_PROJECT_ID
}

/** 主岛与顶栏写的名字; 不认识的 id 当私聊 (landing 会把它换掉)。 */
fun ProjectsView.titleOf(id: String): String = when (id) {
    UNCLASSIFIED_ID -> UNCLASSIFIED_NAME
    else -> project(id)?.name ?: DM_PROJECT_NAME
}

/** 顶栏项目名上方的小字: 普通项目写所在工作区, 私聊与未归类不属于工作区。 */
fun ProjectsView.workspaceOf(id: String): String? = project(id)?.takeIf { it.id != DM_PROJECT_ID }?.let { p -> workspaces.firstOrNull { it.id == p.workspace }?.name }

/** 会话属不属于这个项目: 私聊只有单聊, 未归类只有不在任何项目里的群, 普通项目只有它 chats 里的群。 */
fun ProjectsView.inScope(id: String, channel: String): Boolean = when (id) {
    UNCLASSIFIED_ID -> projectOfChat(channel) == null
    else -> projectOfChat(channel) == id
}

/** 进行中与需要我的一条归不归这个项目: 有会话的按会话; 没有会话的 (Agent 任务) 归私聊, 与 Agent 单聊同处。 */
fun ProjectsView.ownsActivity(id: String, channel: String?): Boolean = if (channel == null) id == DM_PROJECT_ID else inScope(id, channel)

/** 首页列表里的会话: 普通项目是它的 chats (按 域 → 群 的顺序), 私聊与未归类是我有的会话里属于它的。 */
fun ProjectsView.homeChannels(id: String, mine: Collection<String>): List<String> =
    project(id)?.takeIf { it.id != DM_PROJECT_ID }?.sections()?.flatMap { s -> s.chats.map { it.channel } } ?: mine.filter { inScope(id, it) }

/**
 * 切换树: 固定行 私聊, 未归类 (有才出); 工作区按 ord, 其下项目按 ord, 私聊不进工作区。没有跨项目的 "全部会话" 行。
 * latest 是我的群 channel -> 最近一条的时间; current 是当前项目 id。
 */
fun ProjectsView.switchTree(latest: Map<String, Long>, current: String): WsTree {
    val starred = stars.filter { it.k == StarKind.PROJECT }.map { it.id }.toSet()
    val dms = latest.filterKeys { it.startsWith(DM_PREFIX) }
    val loose = unclassified(latest.keys.filter { !it.startsWith(DM_PREFIX) })
    val fixed = buildList {
        add(WsProject(DM_PROJECT_ID, titleOf(DM_PROJECT_ID), ICON_DM, "${dms.size} 个单聊", starred = DM_PROJECT_ID in starred, current = current == DM_PROJECT_ID, latest = dms.values.maxOrNull() ?: 0L))
        if (loose.isNotEmpty()) add(WsProject(UNCLASSIFIED_ID, UNCLASSIFIED_NAME, ICON_LOOSE, "${loose.size} 个群", starable = false, current = current == UNCLASSIFIED_ID, latest = loose.maxOf { latest[it] ?: 0L }))
    }
    fun row(p: ProjectView) = WsProject(
        p.id, p.name, ICON_PROJECT,
        "${p.chats.size} 个群" + if (p.joined) "" else " · 未加入",
        tag = accessLabel(p.access).takeIf { p.access != ProjectAccess.WORKSPACE },
        pending = p.status == ProjectStatus.PENDING,
        joined = p.joined,
        starred = p.id in starred,
        current = p.id == current,
        latest = p.chats.maxOfOrNull { latest[it.channel] ?: 0L } ?: 0L,
    )
    val byWs = projects.filter { it.id != DM_PROJECT_ID }.sortedBy { it.ord }.groupBy { it.workspace }
    val known = workspaces.sortedBy { it.ord }.mapNotNull { w -> byWs[w.id]?.let { WsGroup(w.id, w.name, it.map(::row)) } }
    val have = workspaces.map { it.id }.toSet()
    val orphans = byWs.filterKeys { it !in have }.values.flatten()
    val groups = if (orphans.isEmpty()) known else known + WsGroup(OTHER_WORKSPACE, OTHER_WORKSPACE, orphans.map(::row))
    return WsTree(fixed, groups)
}

/** 进入项目后首页的一段: domain 为空是平铺在项目下的群 (排在最前); chats 按 ord。 */
data class ProjectSection(val domain: DomainView?, val chats: List<PlaceView>)

/** 项目首页的 域 → 群: 先是不在域里的群, 再按域 ord 每个域一段 (空域也列, 方便看出结构)。 */
fun ProjectView.sections(): List<ProjectSection> {
    val loose = chats.filter { it.domain == null || domains.none { d -> d.id == it.domain } }.sortedBy { it.ord }
    val inDomains = domains.sortedBy { it.ord }.map { d -> ProjectSection(d, chats.filter { it.domain == d.id }.sortedBy { it.ord }) }
    return listOfNotNull(loose.takeIf { it.isNotEmpty() }?.let { ProjectSection(null, it) }) + inDomains
}

/** 群在哪: "项目 · 域" (不在域里只写项目); 未归类为 null。 */
fun ProjectsView.placeLabel(channel: String): String? {
    val (p, place) = placeOf(channel) ?: return null
    val domain = place?.domain?.let { id -> p.domains.firstOrNull { it.id == id }?.name }
    return listOfNotNull(p.name, domain).joinToString(" · ")
}
