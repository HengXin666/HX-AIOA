package com.hengxin.aioa.ui.hxoa

// 关联 home 库 (hxoa 2.9.0+), 规则与协议 hxoaHomeChoices / hxoaAtLeast 一致 (protocol/src/v1/plugin-hxoa.ts)

internal const val HXOA_HOME_SINCE = "2.9.0"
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

internal fun homeChoices(all: List<HxoaWs>, ws: String): HomeChoices {
    val usedBy = all.filter { it.home == ws }
    return HomeChoices(usedBy, if (usedBy.isNotEmpty()) emptyList() else all.filter { it.id != ws && it.home == null })
}
