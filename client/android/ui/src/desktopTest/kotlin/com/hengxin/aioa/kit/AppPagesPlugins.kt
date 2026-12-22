package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// 复刻 app/.../ui/settings/PluginsPage.kt 的空态与报错 (#925 安卓片), 数据是假的; 页面结构改了同步这里
private const val PLUGINS_INTRO = "插件把一种玩法打包分发: 一个群 + 一个云 Agent (提示词) + 一个工作台面板, 数据归启用它的账号。不在手机上运行代码, 云 Agent 在它自己的环境里跑。"
private const val BODY = 14

/** 市场里一个插件都没有。 */
@Composable
fun PluginsEmptyShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    Paragraph("市场里还没有插件", Aioa.colors.textSecondary, BODY)
}

/** 搜了个没有的词: 筛选无结果。 */
@Composable
fun PluginsNoMatchShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    Field("日历", {}, Modifier.fillMaxWidth(), placeholder = "搜索名字, 简介, 标签")
    AdminGroup { KitRow("没有符合条件的插件, 清除筛选", lead = { GlassGlyph("x") }) }
}

/** 市场取不到。 */
@Composable
fun PluginsErrorShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    AdminGroup { Paragraph("HTTP 502: 服务端暂时不可用", Aioa.colors.danger, BODY) }
}
