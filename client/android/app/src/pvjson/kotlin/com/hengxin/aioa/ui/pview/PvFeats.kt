package com.hengxin.aioa.ui.pview

// 本端画得了的新节点与新字段 (#2351, 协议 plugin-view-compat.ts VIEW_FEATS): 界面, 动作与插槽请求带 ?vf=, 宿主据它降级;
// 与协议 VIEW_FEATS 一一对应; 乐观补丁 optimistic 随 #2351 u4 落地一起报上, 不报宿主就把它剥掉
object PvFeats {
    const val QUERY = "vf"
    // 1.13 (协议 VIEW_FEATS_V113, 画法 kit/PluginViewV113.kt): 15 种新节点与 head lead tabx emptyx facts pop ask toastx (回执语气与撤销, PvState.act 交给 kitToast)
    val V113 = listOf("metric", "meter", "status", "badges", "segmented", "kbd", "code", "copy", "timeline", "steps", "avatars", "chart", "md", "toolbar", "columns", "head", "lead", "tabx", "emptyx", "facts", "pop", "ask", "toastx")
    val ALL = listOf("hero", "rating", "sheet", "rail", "rows", "aux", "chip", "cover", "stars", "block", "optimistic") + V113

    /** 拼进请求查询串的一项。 */
    val query: Pair<String, String> = QUERY to ALL.joinToString(",")

    /** 给一组查询参数补上 vf。 */
    fun with(q: Map<String, String>): Map<String, String> = q + query
}
