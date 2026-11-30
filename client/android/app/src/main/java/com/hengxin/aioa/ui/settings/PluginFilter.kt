package com.hengxin.aioa.ui.settings

// 市场首页的本地筛选 (#203, 对照 Web plugins/filter.ts 与协议 plugin-show.ts): 列表一次拉全, 按搜索词, 分类, 平台, 特性, 状态过滤

/** 受控分类, 与协议 PLUGIN_CATEGORIES 一致。 */
val PLUGIN_CATEGORIES = listOf("效率", "开发", "通知", "资讯", "社交", "媒体", "工具", "外观")

/** 各端的显示名, 与协议 CLIENT_LABELS 一致; 新端加在这里就多一个筛选项。 */
val CLIENT_LABELS = linkedMapOf("android" to "安卓", "web" to "Web")
const val CLIENT_ANY = "*"
private const val CLIENT_ANY_LABEL = "全部端 (无界面)"
const val THIS_CLIENT = "android"

/** 特性筛选: 需要 Agent, 带服务端, 连接外部服务。 */
val PLUGIN_FEATS = linkedMapOf("agent" to "需要 Agent", "server" to "带服务端", "external" to "连接外部服务")

/** 状态筛选; update 与 pending 只给管理员。 */
val PLUGIN_STATES = linkedMapOf("mine" to "已启用", "update" to "有新版", "pending" to "待放行")
val ADMIN_STATES = setOf("update", "pending")

data class MarketFilter(
    val q: String = "",
    val cat: String? = null,
    // 默认只看本端支持的
    val plats: Set<String> = setOf(THIS_CLIENT),
    val feats: Set<String> = emptySet(),
    val state: String? = null,
)

fun platformLabel(k: String): String = if (k == CLIENT_ANY) CLIENT_ANY_LABEL else CLIENT_LABELS[k] ?: k

/** 分面: 服务端给了就用; 没给 (旧服务端) 时只当安卓插件。 */
fun facetsOf(p: PluginEntry): PluginFacets = p.facets ?: PluginFacets(listOf(THIS_CLIENT), agent = false, server = false, external = emptyList())

/** 分面摘要: 平台, Agent, 服务端, 外部服务。 */
fun facetBits(f: PluginFacets): List<String> = listOfNotNull(
    f.platforms.joinToString(" / ") { platformLabel(it) },
    "需要 Agent".takeIf { f.agent },
    "带服务端".takeIf { f.server },
    f.external.takeIf { it.isNotEmpty() }?.let { "连接 " + it.joinToString(", ") },
)

/** 搜索: 名字, 简介, 标签, 分类, 作者, id 不分大小写包含匹配; 空白分开的每个词都要命中。 */
fun pluginMatches(p: PluginEntry, q: String): Boolean {
    val words = q.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return true
    val hay = (listOf(p.id, p.name, p.summary, p.author) + p.tags + p.category).joinToString("\n").lowercase()
    return words.all { hay.contains(it) }
}

private fun stateOk(p: PluginEntry, s: String?): Boolean = when (s) {
    null -> true
    "mine" -> p.mine
    "update" -> p.allowed != null && (p.pending || p.outdated)
    else -> p.allowed == null && !p.dev
}

fun filterPlugins(list: List<PluginEntry>, f: MarketFilter): List<PluginEntry> = list.filter { p ->
    val fc = facetsOf(p)
    pluginMatches(p, f.q) &&
        (f.cat == null || f.cat in p.category) &&
        // 支持其中任意一个端即可; "*" (无界面) 的插件哪个端都算
        (f.plats.isEmpty() || CLIENT_ANY in fc.platforms || f.plats.any { it in fc.platforms }) &&
        (!f.feats.contains("agent") || fc.agent) &&
        (!f.feats.contains("server") || fc.server) &&
        (!f.feats.contains("external") || fc.external.isNotEmpty()) &&
        stateOk(p, f.state)
}
