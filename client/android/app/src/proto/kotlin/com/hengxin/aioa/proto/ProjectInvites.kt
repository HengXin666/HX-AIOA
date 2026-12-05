package com.hengxin.aioa.proto

import org.json.JSONObject

// 项目邀请码 (docs/api/projects.md 5.2): POST /projects/{id}/invites 的返回; 码只用于 POST /projects/{id}/join, 服务端不给链接
const val PROJECT_INVITE_PREFIX = "hxp_"
const val PROJECT_ID_PREFIX = "j:"

/** 同服务端返回 { code, project, expires, maxUses }。 */
data class ProjectInvite(val code: String, val project: String, val expires: Long, val maxUses: Int)

fun projectInviteOf(o: JSONObject?): ProjectInvite? {
    val code = o?.optString("code")?.takeIf { it.startsWith(PROJECT_INVITE_PREFIX) } ?: return null
    val project = o.optString("project").takeIf { it.startsWith(PROJECT_ID_PREFIX) } ?: return null
    return ProjectInvite(code, project, o.optLong("expires"), o.optInt("maxUses"))
}

private val CODE_RE = Regex("${PROJECT_INVITE_PREFIX}[A-Za-z0-9_-]+")
private val PROJECT_RE = Regex("${PROJECT_ID_PREFIX}[A-Za-z0-9_-]+")

/** 发给别人的一段话: 加入要项目 id 加码, 两样都写进去, 对方整段粘贴即可。 */
fun projectInviteText(name: String, inv: ProjectInvite): String = "邀请你加入项目 \"$name\": ${inv.project} ${inv.code}"

/** 从粘贴的文字里取 (项目 id, 码); 缺一样就是 null。 */
fun parseProjectCode(text: String): Pair<String, String>? {
    val code = CODE_RE.find(text)?.value ?: return null
    val project = PROJECT_RE.find(text)?.value ?: return null
    return project to code
}
