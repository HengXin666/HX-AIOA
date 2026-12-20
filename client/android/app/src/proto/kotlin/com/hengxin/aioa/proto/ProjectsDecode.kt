package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

private const val KEY_ID = "id"
private const val KEY_NAME = "name"
private const val KEY_ORD = "ord"
private const val KEY_BUILTIN = "builtin"
private const val KEY_WORKSPACES = "workspaces"
private const val KEY_PROJECTS = "projects"
private const val KEY_STARS = "stars"

/** projects 帧与 GET /projects 的解码; 形状不对的条目丢掉, 不连累整帧。 */
object ProjectsDecode {
    /** 一帧 {t:"projects", full} 或 {t:"projects", upsert?, remove?, stars?}。 */
    fun frame(o: JSONObject): ProjectsFrame {
        o.optJSONObject("full")?.let { return ProjectsFrame.Full(view(it)) }
        val up = o.optJSONObject("upsert")
        val rm = o.optJSONObject("remove")
        return ProjectsFrame.Delta(
            upsertWorkspaces = objects(up?.optJSONArray(KEY_WORKSPACES), ::workspace),
            upsertProjects = objects(up?.optJSONArray(KEY_PROJECTS), ::project),
            removeWorkspaces = strings(rm?.optJSONArray(KEY_WORKSPACES)),
            removeProjects = strings(rm?.optJSONArray(KEY_PROJECTS)),
            stars = o.optJSONArray(KEY_STARS)?.let(::stars),
        )
    }

    /** ProjectsView: 整份帧的 full 与 GET /projects 的响应体。 */
    fun view(o: JSONObject): ProjectsView = ProjectsView(
        objects(o.optJSONArray(KEY_WORKSPACES), ::workspace),
        objects(o.optJSONArray(KEY_PROJECTS), ::project),
        stars(o.optJSONArray(KEY_STARS)),
    )

    fun stars(a: JSONArray?): List<StarRef> = objects(a) { s -> wireOf<StarKind>(s.optString("k"))?.let { k -> s.str(KEY_ID)?.let { StarRef(k, it) } } }

    /** PUT /stars 的请求体。 */
    fun starsBody(stars: List<StarRef>): JSONObject =
        JSONObject().put(KEY_STARS, JSONArray(stars.map { JSONObject().put("k", it.k.wire).put(KEY_ID, it.id) }))

    private fun workspace(o: JSONObject): WorkspaceView? {
        val create = wireOf<CreateOption>(o.optString("create")) ?: return null
        return WorkspaceView(
            id = o.str(KEY_ID) ?: return null,
            name = o.optString(KEY_NAME),
            builtin = o.optBoolean(KEY_BUILTIN),
            ord = o.optInt(KEY_ORD),
            member = o.optBoolean("member"),
            manage = o.optBoolean("manage"),
            create = create,
            createProject = wireOf<CreateProjectMode>(o.optString("createProject")),
            icon = o.str("icon"),
        )
    }

    private fun project(o: JSONObject): ProjectView? = ProjectView(
        id = o.str(KEY_ID) ?: return null,
        workspace = o.optString("workspace"),
        name = o.optString(KEY_NAME),
        access = wireOf<ProjectAccess>(o.optString("access")) ?: return null,
        status = wireOf<ProjectStatus>(o.optString("status")) ?: return null,
        createdBy = o.optString("createdBy"),
        created = o.optLong("created"),
        ord = o.optInt(KEY_ORD),
        builtin = o.str(KEY_BUILTIN),
        role = wireOf<ProjectRole>(o.optString("role")),
        manage = o.optBoolean("manage"),
        domains = objects(o.optJSONArray("domains")) { d ->
            d.str(KEY_ID)?.let { DomainView(it, d.optString(KEY_NAME), d.optInt(KEY_ORD), wireOf<NotifyMode>(d.optString("notify")), d.str("icon")) }
        },
        chats = objects(o.optJSONArray("chats")) { c ->
            c.str("channel")?.let { PlaceView(it, c.str("domain"), c.optInt(KEY_ORD), c.str("title"), c.str("avatar")) }
        },
        icon = o.str("icon"),
        repoInherit = Repo.parse(o.optJSONObject("repoInherit")),
    )

    private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }

    private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optString(it)?.ifEmpty { null } }

    private fun <T> objects(a: JSONArray?, f: (JSONObject) -> T?): List<T> =
        (0 until (a?.length() ?: 0)).mapNotNull { i -> a?.optJSONObject(i)?.let { runCatching { f(it) }.getOrNull() } }
}
