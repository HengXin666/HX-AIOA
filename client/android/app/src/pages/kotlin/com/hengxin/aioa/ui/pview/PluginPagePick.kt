package com.hengxin.aioa.ui.pview

/**
 * 跳到插件 (#1357, 同 Web PluginRoute): 插件挂了几个 app.page 时, 路径第一段是其中一个挂载 id 就打开那一页, 余下的段当子路径;
 * 否则打开第一页, 整段路径当子路径。pages 是这个插件的 app.page 挂载 (已排好序), 没有时返回 null。
 */
fun <M> pickPluginPage(pages: List<M>, idOf: (M) -> String, path: List<String>): Pair<M, List<String>>? {
    val named = pages.firstOrNull { idOf(it) == path.firstOrNull() }
    val page = named ?: pages.firstOrNull() ?: return null
    return page to if (named != null) path.drop(1) else path
}
