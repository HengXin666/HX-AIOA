package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import com.hengxin.aioa.proto.CtxPlace
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.CtxScopeKind
import com.hengxin.aioa.proto.DM_PREFIX
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.ProjectStatus
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ChatMeta

/** 工作区 / 项目 / 域来自项目视图 (#259), 待审批的项目不列; 服务端仍会核对看不看得到。 */
fun projectOptions(v: ProjectsView): List<CtxScopeOption> {
    val ws = v.workspaces.associate { it.id to it.name }
    val projects = v.projects.filter { it.status == ProjectStatus.ACTIVE }.sortedBy { it.ord }
    return v.workspaces.sortedBy { it.ord }.map { CtxScopeOption(CtxScope.Workspace(it.id), it.name) } +
        projects.map { p -> CtxScopeOption(CtxScope.Project(p.id), p.name, "${scopeKindLabel(CtxScopeKind.WORKSPACE)} ${ws[p.workspace] ?: p.workspace}") } +
        projects.flatMap { p ->
            p.domains.sortedBy { it.ord }.map { d -> CtxScopeOption(CtxScope.Domain(CtxScopeKind.DOMAIN.prefix + d.id), d.name, "${scopeKindLabel(CtxScopeKind.PROJECT)} ${p.name}") }
        }
}

/** 单群选项来自会话列表 (含单聊), 删掉的群不列。 */
fun roomOptions(metas: Collection<ChatMeta>): List<CtxScopeOption> =
    metas.filter { it.deleted == 0L }
        .sortedByDescending { it.updated }
        .map { m -> CtxScopeOption(CtxScope.Room(m.channel), m.title ?: m.channel, if (m.isDm) "单聊" else if (m.shared) "${m.members} 人" else "") }

/** 颁发时可选的范围。 */
@Composable
fun rememberScopeOptions(chat: ChatModel): List<CtxScopeOption> {
    val metas = chat.groups.directory.metas
    val view by chat.projects.view.collectAsState()
    return remember(metas, view) { projectOptions(view) + roomOptions(metas.values) }
}

/** 一个群在层级里的位置, 用来判定令牌范围盖不盖住它; 单聊归 "私聊" 项目。 */
fun placeOf(chat: ChatModel, channel: String): CtxPlace {
    val v = chat.projects.view.value
    val (project, place) = v.placeOf(channel) ?: return CtxPlace(channel, project = if (channel.startsWith(DM_PREFIX)) DM_PROJECT_ID else null)
    return CtxPlace(channel, project.workspace, project.id, place?.domain)
}
