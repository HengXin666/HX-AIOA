package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.WsGroup
import com.hengxin.aioa.kit.WsProject
import com.hengxin.aioa.kit.WsTree

// 切换弹层的项目树与进入项目后的首页分组 (#309), 只读 ProjectsView, 不推算权限; App 与截图共用
const val ALL_PROJECT_ID = ""
const val ALL_PROJECT_NAME = "总线"
const val UNCLASSIFIED_ID = "j:unclassified"
const val UNCLASSIFIED_NAME = "未归类"
private const val OTHER_WORKSPACE = "其它"
private const val ICON_ALL = "layers"
private const val ICON_DM = "message-circle"
private const val ICON_LOOSE = "inbox"
private const val ICON_PROJECT = "folder"

fun accessLabel(a: ProjectAccess): String = when (a) {
    ProjectAccess.PUBLIC -> "公开"
    ProjectAccess.WORKSPACE -> "工作区"
    ProjectAccess.INVITE -> "邀请制"
}

/** 主岛上写的名字; 不认识的 id 当总线。 */
fun ProjectsView.titleOf(id: String?): String = when (id) {
    null, ALL_PROJECT_ID -> ALL_PROJECT_NAME
    UNCLASSIFIED_ID -> UNCLASSIFIED_NAME
    DM_PROJECT_ID -> project(id)?.name ?: DM_PROJECT_NAME
    else -> project(id)?.name ?: ALL_PROJECT_NAME
}

/** 首页按项目筛的口径: 群属不属于这个项目 (总线是全部, 私聊是单聊, 未归类是不在任何项目里的)。 */
fun ProjectsView.inScope(id: String?, channel: String): Boolean = when (id) {
    null, ALL_PROJECT_ID -> true
    UNCLASSIFIED_ID -> projectOfChat(channel) == null
    else -> projectOfChat(channel) == id
}

/**
 * 切换树: 固定行 总线, 私聊, 未归类 (有才出); 工作区按 ord, 其下项目按 ord, 私聊不进工作区。
 * latest 是我的群 channel -> 最近一条的时间; current 是当前项目 id (null 为总线)。
 */
fun ProjectsView.switchTree(latest: Map<String, Long>, current: String?): WsTree {
    val starred = stars.filter { it.k == StarKind.PROJECT }.map { it.id }.toSet()
    val cur = current ?: ALL_PROJECT_ID
    val dms = latest.filterKeys { it.startsWith(DM_PREFIX) }
    val loose = unclassified(latest.keys.filter { !it.startsWith(DM_PREFIX) })
    val fixed = buildList {
        add(WsProject(ALL_PROJECT_ID, ALL_PROJECT_NAME, ICON_ALL, "${latest.size} 个会话", starable = false, current = cur == ALL_PROJECT_ID, latest = latest.values.maxOrNull() ?: 0L))
        add(WsProject(DM_PROJECT_ID, titleOf(DM_PROJECT_ID), ICON_DM, "${dms.size} 个单聊", starred = DM_PROJECT_ID in starred, current = cur == DM_PROJECT_ID, latest = dms.values.maxOrNull() ?: 0L))
        if (loose.isNotEmpty()) add(WsProject(UNCLASSIFIED_ID, UNCLASSIFIED_NAME, ICON_LOOSE, "${loose.size} 个群", starable = false, current = cur == UNCLASSIFIED_ID, latest = loose.maxOf { latest[it] ?: 0L }))
    }
    fun row(p: ProjectView) = WsProject(
        p.id, p.name, ICON_PROJECT,
        "${p.chats.size} 个群" + if (p.joined) "" else " · 未加入",
        tag = accessLabel(p.access),
        pending = p.status == ProjectStatus.PENDING,
        joined = p.joined,
        starred = p.id in starred,
        current = p.id == cur,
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
