package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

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

private const val DETAIL_AUTO = "管理员放行新版后自动换上, Agent 长连会立即收到。群, 密钥, 待办都不变。"
private const val DEV_HINT = "开发模式装的本地插件, 只有你看得到。重新上传即换版本, 装了 Agent 的会立即换上新提示词。"

@Composable
private fun PdAct(title: String, icon: String, danger: Boolean = false) {
    val tint = if (danger) Aioa.colors.danger else Aioa.colors.text
    KitRow(title, titleColor = tint, lead = { GlassGlyph(icon, tint) })
}

@Composable
private fun PdNote(text: String) = Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) { Paragraph(text, Aioa.colors.textSecondary, 13) }

/** 插件详情, 已安装 + 管理员 (#925 安卓片 A3): 管理员组只写已放行版本, 撤销放行与卸载在页底危险操作组。 */
@Composable
fun PluginDetailInstalledShot() = AdminFrame("待办") {
    AdminGroup("管理员") { KitRow("已放行", status = "v2.5.0") }
    AdminGroup("已安装") {
        KitRow("群", status = "1105")
        PdAct("重新应用放行的版本", "refresh-cw")
        KitRow("自动更新", DETAIL_AUTO, subLines = 2, end = { FlatSwitch(true) })
        PdAct("打开群", "messages-square")
    }
    AdminGroup("危险操作") {
        PdAct("撤销放行", "shield-off", danger = true)
        PdAct("卸载", "trash-2", danger = true)
    }
}

/** 插件详情, 开发中 (#925 安卓片 A3): 开发中组只留说明, 撤掉在页底危险操作组。 */
@Composable
fun PluginDetailDevShot() = AdminFrame("待办") {
    AdminGroup("开发中") { PdNote(DEV_HINT) }
    AdminGroup("危险操作") { PdAct("撤掉", "trash-2", danger = true) }
}
