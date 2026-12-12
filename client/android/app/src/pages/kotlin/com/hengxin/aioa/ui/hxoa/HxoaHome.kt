package com.hengxin.aioa.ui.hxoa

// 关联 home 库 (hxoa 2.9.0+), 规则与协议 hxoaHomeChoices / hxoaAtLeast 一致 (protocol/src/v1/plugin-hxoa.ts)

internal const val HXOA_HOME_SINCE = "2.9.0"
// 2.10.0 起 home 库要单独登记 (同协议 HXOA_HOMELIB_SINCE)
internal const val HXOA_HOMELIB_SINCE = "2.10.0"
private val VERSION_RE = Regex("""(\d+)\.(\d+)\.(\d+)""")

/** 版本串 (hxoad/2.9.0 或 2.9.0) 是否不低于 since; 读不出版本当作不支持。 */
internal fun hxoaAtLeast(server: String, since: String): Boolean {
    val a = VERSION_RE.find(server)?.groupValues?.drop(1)?.map { it.toInt() } ?: return false
    val b = VERSION_RE.find(since)?.groupValues?.drop(1)?.map { it.toInt() } ?: return false
    for (i in 0 until 3) if (a[i] != b[i]) return a[i] > b[i]
    return true
}

/** usedBy: 把它当 home 库的工作区; choices: 它能关联的 (不含自己, 不含自己关联了 home 库的; 被人当 home 库时为空)。 */
internal class HomeChoices(val usedBy: List<HxoaWs>, val choices: List<HxoaWs>)

internal fun homeChoices(all: List<HxoaWs>, ws: String, server: String = ""): HomeChoices {
    val usedBy = all.filter { it.home == ws }
    // 2.10.0+: 只有登记过的 home 库能选, home 库自己不能再关联
    if (hxoaAtLeast(server, HXOA_HOMELIB_SINCE)) {
        val self = all.firstOrNull { it.id == ws }
        return HomeChoices(usedBy, if (self?.homeLib == true) emptyList() else all.filter { it.homeLib && it.id != ws })
    }
    return HomeChoices(usedBy, if (usedBy.isNotEmpty()) emptyList() else all.filter { it.id != ws && it.home == null })
}

/** 是不是 home 库: 2.10.0+ 看登记, 更早的看有没有项目关联它 (同协议 hxoaIsHomeLib)。 */
internal fun isHomeLib(ws: HxoaWs, all: List<HxoaWs>): Boolean = ws.homeLib || all.any { it.home == ws.id }

/** 项目工作区与 home 库分开列 (同协议 hxoaSplit, 与 hxoa 面板一致)。 */
internal fun splitHome(all: List<HxoaWs>): Pair<List<HxoaWs>, List<HxoaWs>> = all.partition { !isHomeLib(it, all) }

/** 工作区行收起时的 home 标签: 关联了哪个 home 库, 或它自己是 home 库 (几个项目在用); 没有关系时为 null。 */
internal fun homeTag(ws: HxoaWs, all: List<HxoaWs>): String? {
    if (isHomeLib(ws, all)) {
        val n = all.count { it.home == ws.id }
        return if (n > 0) "home 库 · $n 个项目" else "home 库"
    }
    return all.firstOrNull { it.id == ws.home }?.let { "home: ${it.name}" }
}

// 新建 home 库 (POST .../workspaces/{ws}/home): 文件夹名规则同协议 parseHxoaHomeName, 默认名同 hxoaHomeDefault
private const val HOME_NAME_MAX = 40
private const val HOME_BASE_MAX = 35
private val HOME_NAME_RE = Regex("^[^/\\\\\u0000]{1,$HOME_NAME_MAX}$")

internal fun homeNameOk(name: String): Boolean = name != "." && name != ".." && HOME_NAME_RE.matches(name)

internal fun homeDefault(ws: HxoaWs): String {
    val base = ws.name.ifEmpty { ws.path.split('/', '\\').lastOrNull { it.isNotEmpty() } ?: "project" }
    return "${base.take(HOME_BASE_MAX)}-home"
}

/** 工作区路径的上级目录 (/ 或 \ 分隔); 已是根时原样返回。 */
internal fun parentDir(path: String): String {
    val p = path.trimEnd('/', '\\')
    val i = maxOf(p.lastIndexOf('/'), p.lastIndexOf('\\'))
    return when {
        i < 0 -> path
        i == 0 -> p.take(1)
        else -> p.take(i)
    }
}

/** 一句话说明 home 库状态; 没关联也不是别人的 home 库时为空。 */
internal fun homeNote(ws: HxoaWs, all: List<HxoaWs>): String {
    val usedBy = all.filter { it.home == ws.id }
    if (usedBy.isNotEmpty()) return "这是 ${usedBy.joinToString(", ") { it.name }} 的 home 库"
    val home = all.firstOrNull { it.id == ws.home } ?: return ""
    return "连接提示同时带上 home 库 ${home.name} 的登录"
}
