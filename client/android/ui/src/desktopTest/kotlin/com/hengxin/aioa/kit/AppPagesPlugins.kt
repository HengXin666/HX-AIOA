package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/settings/PluginsPage.kt 的空态与报错 (#925 安卓片), 数据是假的; 页面结构改了同步这里
private const val PLUGINS_INTRO = "插件把一种玩法打包分发: 一个群 + 一个云 Agent (提示词) + 一个工作台面板, 数据归启用它的账号。不在手机上运行代码, 云 Agent 在它自己的环境里跑。"
private const val BODY = 14
private const val SOURCES_INTRO = "市场源填 GitHub 仓库首页或目录链接 (根目录或 plugins/ 下有 index.json), 私有仓库由主人添加。不想建源时可以导入单个插件: 给插件目录链接, 或粘贴 plugin.json 与提示词。第三方与导入的插件都要逐个放行, 不能用官方命名空间, 不能带服务端代码。"

/** 市场里一个插件都没有: 卡里 KitQuiet, 同 Web 市场为空。 */
@Composable
fun PluginsEmptyShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    AdminGroup { KitQuiet("市场里还没有插件。管理员加了市场源或上传开发插件后会出现在这里", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), icon = "puzzle") }
}

/** 搜了个没有的词: 筛选无结果, 带清除筛选。 */
@Composable
fun PluginsNoMatchShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    Field("日历", {}, Modifier.fillMaxWidth(), placeholder = "搜索名字, 简介, 标签")
    AdminGroup { KitQuiet("没有符合条件的插件, 换个关键词或清除筛选", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), icon = "search", action = { HxButton("清除筛选", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "x") }) }
}

/** 市场取不到: KitError 原因原样 + 重试。 */
@Composable
fun PluginsErrorShot() = AdminFrame("插件") {
    Paragraph(PLUGINS_INTRO, Aioa.colors.textSecondary, BODY)
    AdminGroup { KitError("HTTP 502: 服务端暂时不可用", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), title = "插件市场没取到", onRetry = {}) }
}

/** 插件详情取不到 (#925 安卓片 A2): KitError + 重试, 页里只有这一块。 */
@Composable
fun PluginDetailErrorShot() = AdminFrame("插件") {
    AdminGroup { KitError("HTTP 502: 服务端暂时不可用", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), title = "插件详情没取到", onRetry = {}) }
}

/** 市场源列表取不到 (#925 安卓片 A2): KitError + 重试, 不再画空的组。 */
@Composable
fun MarketSourcesErrorShot() = AdminFrame("市场源") {
    Paragraph(SOURCES_INTRO, Aioa.colors.textSecondary, 13)
    AdminGroup { KitError("HTTP 502: 服务端暂时不可用", Modifier.padding(horizontal = 16.dp, vertical = 12.dp), title = "市场源没取到", onRetry = {}) }
}
