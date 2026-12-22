package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/settings/MarketSourcesPage.kt 与 MarketAddDialog.kt 的排法 (#118), 数据是假的
private const val INTRO = "市场源填 GitHub 仓库首页或目录链接 (根目录或 plugins/ 下有 index.json), 私有仓库由主人添加。不想建源时可以导入单个插件: 给插件目录链接, 或粘贴 plugin.json 与提示词。第三方与导入的插件都要逐个放行, 不能用官方命名空间, 不能带服务端代码。"
private const val MANIFEST = "{ \"id\": \"xiaohong.weekly\", \"name\": \"周报整理\", \"version\": \"0.4.0\", ... }"

@Composable
private fun MarketRow(title: String, meta: String, status: String, icon: String, menu: Boolean = true) =
    KitRow(title, meta, status = status, lead = { GlassGlyph(icon) }, end = if (menu) ({ Ellipsis() }) else null)

/** 同 App MarketSourcesPage: 市场源组 (+), 私有源下一行整源信任菜单, 本地导入组 (+), 最底刷新。 */
@Composable
fun MarketSourcesShot() {
    AdminFrame("市场源") {
        Box(Modifier.padding(horizontal = 4.dp)) { Paragraph(INTRO, Aioa.colors.textSecondary, 13) }
        AdminGroup("市场源", action = { TopBarSquare("plus", {}) }) {
            MarketRow("官方", "18 个插件 · 12-05 13:48 拉取", "官方", "shield-check", menu = false)
            MarketRow("HengXin666/aioa-private-plugins", "4 个插件 · 12-05 13:48 拉取", "私有", "globe")
            MenuRow("信任此源全部插件", "信任, 不含大版本", meta = "出新版时自动放行; 要新权限, 新服务, 新 Agent 时照样拦下通知你") {}
            KitRow("loli/aioa-market", "拉取失败: 404 index.json 不存在", subColor = Aioa.colors.danger, lead = { GlassGlyph("globe") }, end = { Ellipsis() })
        }
        AdminGroup("本地导入", action = { TopBarSquare("plus", {}) }) {
            MarketRow("站会助手", "xiaoming.standup · 12-03 14:00 导入", "1.2.0", "puzzle")
            MarketRow("周报整理", "xiaohong.weekly · 12-05 13:55 导入", "0.3.1", "puzzle")
        }
        AdminGroup { KitRow("立即刷新全部", lead = { GlassGlyph("refresh-cw") }) }
    }
}

/** 同 App MarketAddDialog: 本地导入组的 + 打开, 菜单选了 "导入插件 (粘贴)", 主输入框是 plugin.json, 下面提示词与介绍。 */
@Composable
fun MarketAddShot() = ShotDialog({ MarketSourcesShot() }) {
    TextDialogBody("添加市场源或导入插件", MANIFEST, {}, {}, {}, label = "plugin.json", confirmLabel = "导入") {
        MenuRow("添加什么", "导入插件 (粘贴)") {}
        val edge = Modifier.padding(horizontal = 16.dp)
        Field("你是周报整理 Agent。每周五 17:00 读本周群消息, 按 项目 / 进展 / 风险 三段写周报, 发到群里。", {}, edge, label = "提示词 (清单 prompt 指向的文件)", singleLine = false, minLines = 3, maxLines = 6)
        Field("", {}, edge, label = "介绍 (可选)", singleLine = false, minLines = 2, maxLines = 4)
    }
}

/** 菜单展开: "添加什么" 的三个选项 (GlassMenu 是弹窗, 场景里同窗口摆菜单内容)。 */
@Composable
fun MarketAddMenuShot() = ShotDialog({ MarketSourcesShot() }) {
    TextDialogBody("添加市场源或导入插件", "", {}, {}, {}, label = "链接", placeholder = "https://github.com/用户/仓库", confirmLabel = "添加") {
        MenuRow("添加什么", "市场源") {}
        CheckItem("市场源", true, {}, hint = "GitHub 仓库或放着 index.json 的目录")
        CheckItem("导入插件 (链接)", false, {}, hint = "插件目录或 plugin.json 的链接")
        CheckItem("导入插件 (粘贴)", false, {}, hint = "粘贴 plugin.json 与提示词")
    }
}
