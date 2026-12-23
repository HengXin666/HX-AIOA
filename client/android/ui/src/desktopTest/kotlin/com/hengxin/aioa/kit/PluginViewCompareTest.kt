package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

private const val NOW = 1_700_000_000_000L
private const val MIN_MS = 60_000L
private const val PHONE = 400
private const val SHOT_H = 1500
private const val GPU = "七彩虹 RTX 5090 D"
private const val SEP = " · "
private const val JD = "京东"
private const val OUT = "build/outputs/roborazzi/compare"

// 插件界面与应用其它页面并排截图: 左边是总览 / 设置页同款分组列表, 右边是工作台里的慢慢买看板 (数据同慢慢买插件 board.ts 的形状)
private object Host : PvHost {
    override fun now() = NOW
    override fun local(ts: Long, fmt: String) = "11-30 20:15"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

private val HIST = listOf(21999f, 21499f, 21299f, 20999f, 20999f, 20599f, 20899f, 19999f)

private fun row(id: String, title: String, price: String, low: String, target: String?, delta: PvBadge?, hit: Boolean, on: Boolean = true) = PvRow(
    id, title, subtitle = listOf(JD, "自营", title).joinToString(SEP), value = price, tone = if (hit) "success" else null, delta = delta,
    note = listOfNotNull("历史最低 $low (11-3)", target?.let { "目标 $it" }).joinToString(SEP), dim = !on,
    badges = listOfNotNull(PvBadge("到价", "success").takeIf { hit }, PvBadge("已停用", "muted").takeIf { !on }),
    time = PvTime(NOW - 3 * MIN_MS, PV_AGO, "更新于 "), spark = HIST,
    links = listOf(PvLink("$price $JD${SEP}自营 $title", "https://item.jd.com/1.html"), PvLink("¥20,199 天猫${SEP}旗舰店 $title", "https://detail.tmall.com/1.html")),
    toggle = PvToggle(on, PvAction("on", if (on) "停用" else "启用")),
    actions = listOf(PvAction("edit", "编辑"), PvAction("del", "删除", confirm = "删除 $title?", tone = "danger")),
    detail = listOf(PvNode.Text("搜索词 $title, 规则 显卡, 分组 显卡 / RTX 50", "muted", "s")),
)

private val VIEW = PluginView(
    null, listOf(
        PvNode.Section("慢慢买账号", listOf(PvNode.Kv(listOf(PvCell("账号", "a1 133***4653"), PvCell("今日", "12 / 100"), PvCell("间隔", "每项 3 小时")))), "a1 在用 · 今日 12 / 100", fold = true),
        PvNode.Section("本轮采集", listOf(PvNode.Progress(2, 5, "正在查 $GPU", "primary", live = true), PvNode.Kv(listOf(PvCell("最后更新", time = PvTime(NOW - MIN_MS, PV_AGO)), PvCell("下一项", time = PvTime(NOW + 90_000, PV_IN)))))),
        PvNode.Stats(listOf(PvCell("监控", "5 项"), PvCell("降价", "2 项", tone = "success"), PvCell("到价", "1 项", tone = "primary"))),
        PvNode.Actions(listOf(PvAction("add", "添加监控项", tone = "primary"))),
        PvNode.Tree(listOf(
            PvTreeNode("gpu", "显卡", listOf(PvCell("组内最低", "¥4,299"), PvCell("共", "3 项")), children = listOf(
                PvTreeNode("rtx50", "RTX 50", listOf(PvCell("降价", "1 项", tone = "success")), open = true, rows = listOf(
                    row("a", GPU, "¥19,999", "¥19,899", "¥20,000", PvBadge("↓ ¥1,000 (4.8%)", "success"), hit = true),
                    row("b", "华硕 RTX 5070 Ti", "¥6,499", "¥6,299", "¥5,999", PvBadge("持平", "muted"), hit = false),
                )),
            )),
            PvTreeNode("ssd", "固态", listOf(PvCell("组内最低", "¥899")), rows = listOf(row("c", "三星 990 Pro 2TB", "¥1,099", "¥899", null, PvBadge("↑ ¥50 (4.8%)", "danger"), hit = false, on = false))),
        )),
    ),
)

private object Source : SpaceSource {
    override val ready = true
    override val error: String? = null
    override val now = NOW
    override fun samples(bind: SpaceBind) = emptyList<MetricSample>()
    override fun unit(bind: SpaceBind) = ""
    override fun events(subject: String) = emptyList<FeedItem>()
    override fun report(subject: String): ReportView? = null
    override fun tasks() = emptyList<TaskCardData>()
    override fun chat(taskId: String) = emptyList<ChatLine>()
    override fun clock(ts: Long) = ""
    override val pluginView: (@Composable (String, String) -> Unit) = { _, _ -> PluginViewBody(VIEW, Host) }
}

private object Handler : SpaceHandler {
    override fun press(space: Space, item: SpaceItem) = Unit
    override fun option(task: TaskCardData, option: TaskOption) = Unit
    override fun ask(taskId: String, text: String) = Unit
    override fun layout(space: Space, change: LayoutChange) = Unit
}

private val SPACE = Space(
    "shop", "购物", panels = listOf(
        SpacePanel("mmb", "慢慢买", "puzzle", PanelSize.Full, items = listOf(SpaceItem("board", ItemType.PLUGIN_VIEW, props = mapOf("plugin" to "hengxin666.mmb", "view" to "board")))),
    ),
)

/** 应用里现有的样子: 总览 / 设置页的分组列表 (HomeSection + HomeRow)。 */
@Composable
private fun Reference() {
    val c = Aioa.colors
    HomeSection("需要我", 2, strong = true) {
        HomeRow("DSH 请求部署到生产", "镜像已推送, 健康检查通过", "1 分钟前", lead = { Glyph("sparkles", c.warning) }) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("允许", {}, size = HxButtonSize.Sm)
                HxButton("先不", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm)
            }
        }
        HomeRow("GitHub: 有新的登录", "Linux · Chrome, 不是你就去改密码", "8 分钟前", divider = true, lead = { Glyph("shield-check", c.danger) })
    }
    HomeSection("插件", 3, action = "全部") {
        HomeRow("邮件", "5 封未读", lead = { Glyph("mail") }, end = { SoftTag("已启用", c.success) })
        HomeRow("点子待办", "5 条未完成", divider = true, lead = { Glyph("list-checks") }, end = { SoftTag("已启用", c.success) })
        HomeRow("信息流", "3 条精选", divider = true, lead = { Glyph("flame") }, end = { SoftTag("已停用", c.textSecondary) })
    }
}

@Composable
private fun Pane(caption: String, content: @Composable () -> Unit) {
    val c = Aioa.colors
    Column(Modifier.width(PHONE.dp).fillMaxHeight().background(c.background).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(caption, c.textSecondary, 12, weight = FontWeight.Medium)
        content()
    }
}

@OptIn(ExperimentalTestApi::class)
class PluginViewCompareTest {
    private fun shot(name: String, dark: Boolean, open: Boolean) = runDesktopComposeUiTest(PHONE * 2, SHOT_H) {
        setContent {
            AioaTheme(Appearance(dark = dark)) {
                Adaptive(Modifier.fillMaxSize()) {
                    Row(Modifier.fillMaxSize().background(Aioa.colors.border)) {
                        Pane("应用里的分组列表 (总览 / 设置)") { Reference() }
                        Pane("工作台 · 慢慢买插件界面") { SpaceBoard(listOf(SPACE), SPACE.id, Source, Handler, {}) }
                    }
                }
            }
        }
        if (open) onNodeWithText(GPU).performClick()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun lightClosed() = shot("light-closed", dark = false, open = false)
    @Test fun lightOpen() = shot("light-open", dark = false, open = true)
    @Test fun darkClosed() = shot("dark-closed", dark = true, open = false)
    @Test fun darkOpen() = shot("dark-open", dark = true, open = true)
}
