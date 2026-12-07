package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.WorkspaceRole
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.people.peopleOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val DELETE = "DELETE"
private const val MEMBERS = "members"
private const val ROLE = "role"
private const val NAME = "name"
private const val ACTIVE = "active"
private const val PUT = "PUT"
private const val DOMAINS = "domains"
private const val ICON = "icon"

/** 工作区与项目的管理接口 (docs/api/projects.md 第 5 节); 结果另随 projects 增量帧回来, 这里只带回报错。 */
object ProjectApi {
    private suspend fun call(c: Context, method: String, segs: List<String>, body: JSONObject? = null): ApiReply =
        withContext(Dispatchers.IO) { Api.call(c, method, segs, body) }

    private fun project(id: String, vararg rest: String) = listOf(Constants.PROJECTS_PATH, id) + rest

    suspend fun create(c: Context, workspace: String, name: String, access: ProjectAccess) =
        call(c, POST, listOf(Constants.PROJECTS_PATH), JSONObject().put("workspace", workspace).put(NAME, name).put("access", access.wire))

    suspend fun update(c: Context, id: String, name: String, access: ProjectAccess) =
        call(c, PATCH, project(id), JSONObject().put(NAME, name).put("access", access.wire))

    /** 项目图标 (#411): 图标引用, null = 恢复默认 (吉祥物); 能管理项目才行。 */
    suspend fun setProjectIcon(c: Context, id: String, icon: String?) = call(c, PATCH, project(id), JSONObject().put(ICON, icon ?: JSONObject.NULL))

    suspend fun delete(c: Context, id: String) = call(c, DELETE, project(id))

    /** 通过或驳回 (驳回 = 删掉待审批项目)。 */
    suspend fun approve(c: Context, id: String, ok: Boolean) = call(c, if (ok) POST else DELETE, project(id, "approve"))

    suspend fun members(c: Context, id: String) = call(c, GET, project(id, MEMBERS))

    suspend fun addMember(c: Context, id: String, user: String, role: ProjectRole) =
        call(c, POST, project(id, MEMBERS), JSONObject().put("user", user).put(ROLE, role.wire))

    suspend fun setRole(c: Context, id: String, uid: String, role: ProjectRole) = call(c, PATCH, project(id, MEMBERS, uid), JSONObject().put(ROLE, role.wire))

    suspend fun removeMember(c: Context, id: String, uid: String) = call(c, DELETE, project(id, MEMBERS, uid))

    suspend fun createWorkspace(c: Context, name: String, mode: CreateProjectMode) =
        call(c, POST, listOf(Constants.WORKSPACES_PATH), JSONObject().put(NAME, name).put("createProject", mode.wire))

    suspend fun setCreateMode(c: Context, id: String, mode: CreateProjectMode) =
        call(c, PATCH, listOf(Constants.WORKSPACES_PATH, id), JSONObject().put("createProject", mode.wire))

    suspend fun deleteWorkspace(c: Context, id: String) = call(c, DELETE, listOf(Constants.WORKSPACES_PATH, id))

    /** 改名只有系统管理员 (母号)。 */
    suspend fun renameWorkspace(c: Context, id: String, name: String) = call(c, PATCH, listOf(Constants.WORKSPACES_PATH, id), JSONObject().put(NAME, name))

    /** 工作区图标 (#399): 图标引用, null = 恢复默认 (吉祥物)。 */
    suspend fun setWorkspaceIcon(c: Context, id: String, icon: String?) =
        call(c, PATCH, listOf(Constants.WORKSPACES_PATH, id), JSONObject().put(ICON, icon ?: JSONObject.NULL))

    suspend fun wsMembers(c: Context, id: String) = call(c, GET, listOf(Constants.WORKSPACES_PATH, id, MEMBERS))

    /** 加人或改身份 (同一个 PUT)。 */
    suspend fun putWsMember(c: Context, id: String, user: String, role: WorkspaceRole) =
        call(c, PUT, listOf(Constants.WORKSPACES_PATH, id, MEMBERS), JSONObject().put("user", user).put(ROLE, role.wire))

    suspend fun removeWsMember(c: Context, id: String, uid: String) = call(c, DELETE, listOf(Constants.WORKSPACES_PATH, id, MEMBERS, uid))

    suspend fun createDomain(c: Context, id: String, name: String) = call(c, POST, project(id, DOMAINS), JSONObject().put(NAME, name))

    suspend fun renameDomain(c: Context, id: String, domain: String, name: String) = call(c, PATCH, project(id, DOMAINS, domain), JSONObject().put(NAME, name))

    /** 域头像 (#457): 图标引用, null = 恢复默认 (域图形); 能管理项目才行。 */
    suspend fun setDomainIcon(c: Context, id: String, domain: String, icon: String?) =
        call(c, PATCH, project(id, DOMAINS, domain), JSONObject().put(ICON, icon ?: JSONObject.NULL))

    /** 域里的群平铺到项目下 (服务端做)。 */
    suspend fun deleteDomain(c: Context, id: String, domain: String) = call(c, DELETE, project(id, DOMAINS, domain))

    /** 群放到本项目的某个域, domain 为 null 时平铺在项目下; 只在同一个项目里挪。 */
    /** 项目邀请码 (hxp_), 要能管理且项目 active; 返回见 ProjectInvite。 */
    suspend fun createInvite(c: Context, id: String) = call(c, POST, project(id, "invites"), JSONObject())

    /** 加入项目; 带码时凭 hxp_ 码 (邀请制只能这样)。 */
    suspend fun join(c: Context, id: String, code: String?) = call(c, POST, project(id, "join"), JSONObject().apply { code?.let { put("code", it) } })

    /** 在项目 (可带域) 里建群, 要能管理该项目。 */
    suspend fun createChat(c: Context, title: String, project: String, domain: String?) =
        call(c, POST, listOf(Constants.CHATS_API), JSONObject().put("title", title).put("project", project).apply { domain?.let { put("domain", it) } })

    suspend fun placeChat(c: Context, channel: String, project: String, domain: String?) =
        call(c, PUT, listOf(Constants.CHATS_API, channel, "place"), JSONObject().put("project", project).apply { if (domain != null) put("domain", domain) })
}

/** 一个账号: id, 显示名, 用户名, 头像 id。 */
data class UserCard(val id: String, val name: String, val handle: String = "", val avatar: String? = null)

/** 全部账号 (GET /users, 管理员才拿得到; 停用与待审批的不算) 加上单聊对方; 拿不到时只有单聊对方。 */
@Composable
fun rememberUsers(chat: ChatModel): Map<String, UserCard> {
    val context = LocalContext.current
    val metas = chat.groups.directory.metas
    val peers = remember(metas) { peopleOf(metas).mapNotNull { p -> p.peer?.let { it to UserCard(it, p.name, avatar = p.avatar) } }.toMap() }
    var users by remember { mutableStateOf(emptyMap<String, UserCard>()) }
    LaunchedEffect(Unit) {
        val r = withContext(Dispatchers.IO) { Api.call(context, GET, listOf(Constants.USERS_PATH)) }
        val a = r.body?.optJSONArray("users") ?: return@LaunchedEffect
        users = (0 until a.length()).mapNotNull { i -> a.optJSONObject(i) }.filter { it.optString("status", ACTIVE) == ACTIVE }.associate { u ->
            val id = u.optString("id")
            id to UserCard(id, u.optString("display").ifEmpty { u.optString(NAME) }, u.optString(NAME), u.optString("avatar").ifEmpty { null })
        }
    }
    return peers + users
}

/** uid -> 名字; 都没有就由调用方显示 uid。 */
@Composable
fun rememberUserNames(chat: ChatModel): Map<String, String> = rememberUsers(chat).mapValues { it.value.name }
