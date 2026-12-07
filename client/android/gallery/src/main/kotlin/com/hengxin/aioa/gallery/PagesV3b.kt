package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.Heatmap
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitStat
import com.hengxin.aioa.kit.KitStats
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.StatusTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.kit.chartPalette

// 页面布局样张 (#230 第二批) 之二: 我的 / 设置子页 / GitHub / 三态 / 插件页面, 全部用统一顶栏 PageBar
private val HEAT = List(26 * 7) { i -> ((i * 7 + i / 5) % 9).let { if (it > 4) 0 else it } }

/** 设置分组: 小标题与图标块左缘对齐, 卡片下方可有说明 (同 App 的 SettingsGroup)。 */
@Composable
private fun SetGroup(title: String?, footer: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        title?.let { Text(it, c.textSecondary, 13, Modifier.padding(start = 16.dp), weight = FontWeight.Medium) }
        ListGroup(content = content)
        footer?.let { Box(Modifier.padding(horizontal = 16.dp)) { Paragraph(it, c.textSecondary, 12) } }
    }
}

@Composable
private fun Nav(icon: String, title: String, value: String = "", first: Boolean = false) =
    HomeRow(title, divider = !first, lead = { Glyph(icon) }, end = { PgGo(value) })

/** 我的: 账号卡与分组同一种卡, 分组距 24。 */
@Composable
fun PgMe() {
    val c = Aioa.colors
    PageFrame("我的", {}, gap = 24.dp) {
        ListGroup {
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                KitAvatar("衡", 56.dp, com.hengxin.aioa.kit.Face.Person(null))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("HengXin", c.text, 17, weight = FontWeight.SemiBold)
                    Text("在线 · aioa.example.com", c.textSecondary, 13)
                }
                PgGo()
            }
        }
        SetGroup("常用") {
            Nav("bell", "通知", "已开启", first = true)
            Nav("palette", "外观", "壁纸与样式")
        }
        SetGroup("数据") {
            Nav("plug", "数据源", "4 个", first = true)
            Nav("puzzle", "插件")
            Nav("layout-dashboard", "工作台", "6 个")
            Nav("hard-drive", "存储", "用量与路由")
        }
        SetGroup("系统") {
            Nav("settings", "系统", "已加白名单", first = true)
            Nav("download", "更新", "1.42.0")
        }
    }
}

/** 设置子页: 开关行, 说明在卡片下, 主按钮是卡片外的整宽胶囊。 */
@Composable
fun PgNotify() {
    val c = Aioa.colors
    PageFrame("通知", {}, gap = 24.dp) {
        SetGroup(null, "关掉后仍会在 App 里收到, 只是不弹系统通知。") {
            HomeRow("新消息通知", "群消息与私聊", end = { FlatSwitch(true) })
            HomeRow("任务等待确认", "agent harness 推来的任务卡", divider = true, end = { FlatSwitch(true) })
            HomeRow("探针告警", divider = true, end = { FlatSwitch(false) })
        }
        SetGroup("免打扰") {
            HomeRow("时段", divider = false, end = { PgGo("23:00 - 07:30") })
        }
        HxButton("打开系统通知设置", {}, Modifier.fillMaxWidth(), size = HxButtonSize.Lg)
        Text("通知权限: 已授予", c.textSecondary, 12, Modifier.padding(start = 16.dp))
    }
}

/** GitHub 子页: 顶栏右上圆钮是同步, 数字格 + 贡献热力 + 仓库列表。 */
@Composable
fun PgGithub() {
    val pal = chartPalette()
    PageFrame("GitHub", {}, action = PageAction("同步", "refresh-cw") {}) {
        KitStats(listOf(KitStat("12", "仓库"), KitStat("7", "今日提交", KitTone.Success), KitStat("3", "待审 PR", KitTone.Warning)))
        Card {
            CardHeader("flame", "贡献", "近半年 · 1,204 次")
            Heatmap(HEAT, 7, pal.green, Modifier.fillMaxWidth().height(96.dp), highlight = HEAT.lastIndex)
        }
        HomeSection("仓库", 12, action = "选择") {
            HomeRow("HX-AIOA", "★ 128 · 4 个分支 · Kotlin", "3 小时前", lead = { Glyph("github") })
            HomeRow("HX-UI", "★ 86 · 2 个分支 · TypeScript", "昨天", divider = true, lead = { Glyph("github") })
            HomeRow("pstack", "★ 12 · 1 个分支 · Markdown", "3 天前", divider = true, lead = { Glyph("github") })
        }
    }
}

/** 三态: 加载骨架, 空 (图标 + 一句话), 错误 (原因 + 重试胶囊), 过期 (变淡 + 最后更新)。四种左缘对齐。 */
@Composable
fun PgStates() {
    val c = Aioa.colors
    PageFrame("数据源", {}, sub = "四种状态, 一套写法", action = PageAction("添加", "plus") {}) {
        Card { CardHeader("circle-dashed", "加载"); StateBody(CardState.Loading) {} }
        Card { CardHeader("inbox", "空"); StateBody(CardState.Empty, "还没有数据源, 点右上 + 接入 GitHub 等") {} }
        Card { CardHeader("alert-triangle", "出错"); StateBody(CardState.Error("拉取类型失败: 服务端 502"), onRetry = {}) {} }
        Card {
            CardHeader("clock", "过期")
            StateBody(CardState.Stale("20:41")) { Text("nas-01 · CPU 38%", c.text, 15) }
        }
    }
}

/** 插件页面 (KitPage 二级页): 页头就是统一顶栏, 点阵背景只在顶栏后面。 */
@Composable
fun PgPlugin() {
    val c = Aioa.colors
    Box(Modifier.fillMaxSize().background(c.page)) {
        KitPage("比价", subtitle = "5 项监控 · 2 项降价", icon = "tag", onBack = {}, scroll = false, actions = { TopBarRound("refresh-cw", false) {} }) {
            KitStats(listOf(KitStat("5", "监控"), KitStat("2", "降价", KitTone.Success), KitStat("¥1,240", "本月省下")))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusTag("运行中", c.success)
                Text("下次检查 21:30", c.textSecondary, 12)
            }
            KitRowGroup {
                KitRow("显卡 RTX 5090", "京东 · 史低 ¥15,999", value = "¥16,499", facts = listOf(KitFact("目标", "¥15,000")), lead = { Glyph("cpu") })
                KitRow("显示器 27 寸 4K", "天猫", divider = true, value = "¥2,199", valueTone = KitTone.Success, facts = listOf(KitFact("降", "¥300", KitTone.Success)), lead = { Glyph("monitor") })
                KitRow("机械键盘", "拼多多", divider = true, value = "¥399", lead = { Glyph("keyboard") })
            }
        }
    }
}
