package com.hengxin.aioa.proto

import org.json.JSONObject

// 群 / 项目的生效 Git 仓库 (#845), 照协议 repo.ts 移植: 群资料自己填的 repo 优先, 没填用服务端算好的 repoInherit (映射的 hxoa 工作区的 GitHub 远端); 单测 RepoTest 逐字核对协议
enum class RepoSource(val wire: String) {
    GROUP("group"),
    HXOA("hxoa");

    companion object {
        fun of(wire: String?): RepoSource? = entries.firstOrNull { it.wire == wire }
    }
}

/** ws: hxoa 工作区名; level: 映射挂在哪一层。 */
data class RepoRef(val url: String, val from: RepoSource, val ws: String? = null, val level: MappingLevel? = null)

object Repo {
    const val TITLE = "Git 仓库"
    const val GROUP = "本群设置"
    const val OVERRIDE_HINT = "填了就用这里的, 清空回到继承的仓库"
    const val EMPTY_HINT = "开议题时自动带进关联, 清空即去掉"
    /** 群顶栏副行的仓库段, 群资料的 Git 项目行, 项目页头: 各是一个具名切点。 */
    const val POINT_HEADER = "ui.chat.header.repo"
    const val POINT_PROJECT = "ui.project.repo"

    private val GITHUB_HOSTS = setOf("github.com", "www.github.com")
    private const val GITHUB_BASE = "https://github.com/"
    private val NAME_RE = Regex("^[A-Za-z0-9_.-]+$")
    private val REMOTE_RE = Regex("^(?:[a-z][a-z0-9+.-]*://)?(?:[^@/\\s]+@)?([^/:\\s]+)(?::\\d+)?[/:](.+)$", RegexOption.IGNORE_CASE)
    private const val URL_MAX = 512

    /** 远端地址或逻辑键归一成 https://github.com/o/n (保留大小写); 不是 github.com 的仓库为 null。 */
    fun githubUrl(raw: String): String? {
        val s = raw.trim()
        if (s.isEmpty() || s.length > URL_MAX) return null
        val m = REMOTE_RE.find(s) ?: return null
        if (m.groupValues[1].lowercase() !in GITHUB_HOSTS) return null
        val parts = m.groupValues[2].replace(Regex("[?#].*$"), "").replace(Regex("/+$"), "").replace(Regex("\\.git$", RegexOption.IGNORE_CASE), "").split('/').filter { it.isNotEmpty() }
        if (parts.size != 2 || !parts.all { NAME_RE.matches(it) && it != "." && it != ".." }) return null
        return "$GITHUB_BASE${parts[0]}/${parts[1]}"
    }

    /** 生效仓库: 本群填的 > 继承的; 都没有为 null。 */
    fun chat(repo: String?, inherit: RepoRef?): RepoRef? = if (!repo.isNullOrEmpty()) RepoRef(repo, RepoSource.GROUP) else inherit

    /** 短名: GitHub 写 owner/name, 其余去掉协议与末尾斜杠。 */
    fun label(url: String): String = githubUrl(url)?.removePrefix(GITHUB_BASE) ?: url.replace(Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE), "").replace(Regex("/+$"), "")

    /** 来源一句: 本群设置 / 来自 hxoa 工作区 X (项目)。 */
    fun sourceLine(r: RepoRef): String {
        if (r.from == RepoSource.GROUP) return GROUP
        val at = r.level?.let { " (${it.label})" }.orEmpty()
        return "来自 hxoa 工作区${r.ws?.let { " $it" }.orEmpty()}$at"
    }

    /** 群资料 Git 项目行的说明: 没继承写原说明; 填了写覆盖了谁; 没填写来源与怎么覆盖。 */
    fun hint(repo: String?, inherit: RepoRef?): String = when {
        inherit == null -> EMPTY_HINT
        !repo.isNullOrEmpty() -> "已覆盖继承的 ${label(inherit.url)} (${sourceLine(inherit)}), 清空回到它"
        else -> "${sourceLine(inherit)}, $OVERRIDE_HINT"
    }

    /** 解帧: 认不出为 null。 */
    fun parse(o: JSONObject?): RepoRef? {
        o ?: return null
        val url = o.optString("url").takeIf { it.isNotEmpty() && it.length <= URL_MAX } ?: return null
        val from = RepoSource.of(o.optString("from")) ?: return null
        return RepoRef(url, from, o.optString("ws").ifEmpty { null }, MappingLevel.of(o.optString("level")))
    }
}
