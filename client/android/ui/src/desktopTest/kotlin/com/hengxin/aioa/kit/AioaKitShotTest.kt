package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val PHONE_W = 400
private const val OUT = "build/outputs/roborazzi/kit"

// AIOA Kit (#214) 每个件亮暗各一张; 页头背景单独一张; 插件界面 1.1 的 facts 与 tabs 走 Kit 件
@OptIn(ExperimentalTestApi::class)
class AioaKitShotTest {
    private fun shot(name: String, height: Int = 900, content: @Composable () -> Unit) {
        for (dark in listOf(false, true)) runDesktopComposeUiTest(PHONE_W, height) {
            setContent {
                AioaTheme(Appearance(dark = dark)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.background).verticalScroll(rememberScrollState())) { content() }
                }
            }
            onRoot().captureRoboImage("$OUT/$name-${if (dark) "dark" else "light"}.png")
        }
    }

    @Test
    fun backdrop() = shot("backdrop", 360) {
        Column {
            KitBackdrop(Modifier.fillMaxWidth().height(200.dp))
            Box(Modifier.padding(16.dp)) { KitBrandMark(size = 48.dp) }
        }
    }

    @Test
    fun page() = shot("page", 1100) {
        KitPage("比价", subtitle = "5 项监控, 2 项降价", icon = "tag", onBack = {}, scroll = false, actions = { HxButton("刷新", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) }) {
            KitStats(listOf(KitStat("5 项", "监控"), KitStat("2 项", "降价", KitTone.Success), KitStat("1 项", "到价", KitTone.Primary)))
            KitNotice("暂停到 08:00, 恢复后自动继续", KitTone.Warning, title = "被限流")
            KitBlock("本轮采集", icon = "activity", count = 2, action = "全部") {
                KitSteps(2, 5, label = "正在查 RTX 5090", live = true)
                KitFacts(listOf(KitFact("最后更新", "1 分前"), KitFact("下一项", "1 分 30 秒后")))
            }
            KitRowGroup {
                KitRow("显卡 5090", "京东 · 自营", value = "¥19,999", valueTone = KitTone.Success, tags = listOf(KitTag("到价", KitTone.Success)), facts = listOf(KitFact("史低", "¥19,899"), KitFact("目标", "¥20,000")), open = false, onClick = {})
                KitRow("固态 2TB", "天猫 · 旗舰店", divider = true, value = "¥899", dim = true, tags = listOf(KitTag("已停用")))
            }
            KitFold("慢慢买账号", "a1 在用 · 今日 12 / 100") { KitFacts(listOf(KitFact("今日", "12 / 100"))) }
            KitQuiet("还没有监控项")
        }
    }

    // 三态 (#537): 空带一个动作, 加载是骨架, 出错带重试
    @Test
    fun states() = shot("states", 520) {
        CompositionLocalProvider(LocalReduceMotion provides true) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                KitQuiet("还没有监控项, 点右上 + 添加第一个", icon = "tag", action = { HxButton("添加", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) })
                KitLoading()
                KitError("连不上服务端: 超时", title = "读不到监控项", onRetry = {})
            }
        }
    }

    @Test
    fun errorRetry() = runDesktopComposeUiTest(PHONE_W, 300) {
        var tries = 0
        setContent { AioaTheme(Appearance(dark = true)) { KitError("连不上服务端: 超时", onRetry = { tries++ }) } }
        onNodeWithText("重试").performClick()
        assertEquals(1, tries)
    }

    // 没给图标的页头放品牌字标 (与 Web KitPage 一致)
    @Test
    fun pageBrand() = shot("page-brand", 360) {
        KitPage("插件页面", subtitle = "插件没给图标", onBack = {}, scroll = false) { KitQuiet("还没有内容") }
    }

    @Test
    fun parts() = shot("parts", 1200) {
        var tab by remember { mutableStateOf("a") }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            KitTabs(listOf(KitTab("a", "全部", "5"), KitTab("b", "降价", "2"), KitTab("c", "设置")), tab, { tab = it }) { KitText("当前页 $it", size = KitTextSize.S) }
            KitTree(
                listOf(KitNode("gpu", "显卡", listOf(KitFact("组内最低", "¥2,999"), KitFact("共", "3 项")), children = listOf(KitNode("rtx", "RTX 50", leaves = listOf("5090", "5080"))))),
                setOf("gpu", "rtx"), {},
            ) { s, indent -> KitRow(s, divider = true, indent = indent, value = "¥1") }
            KitActions(listOf(KitButton("添加", KitTone.Primary) { it() }, KitButton("编辑") { it() }, KitButton("删除", KitTone.Danger, "确定删除?") { it() }))
            KitForm(listOf(KitField("phone", "手机号", KitFieldType.Phone), KitField("every", "间隔", KitFieldType.Select, options = listOf("3" to "3 小时", "6" to "6 小时")), KitField("on", "启用", KitFieldType.Switch)), mapOf("every" to "3", "on" to true), { _, _ -> })
            KitText("一段说明文字, 三档字号。", size = KitTextSize.M)
            KitTable(listOf("商城", "价格", "店铺"), listOf(listOf("京东", "¥19,999", "自营"), listOf("天猫", "¥20,199", "旗舰店")))
            KitMedia("https://example.com/a.png", {}, alt = "走势图")
            KitLink("京东 ¥19,999", {})
        }
    }

    /** 行的 facts 收起时就在次行下面; tabs 切页只换内容, 选中页由客户端记。 */
    @Test
    fun factsAndTabs() = runDesktopComposeUiTest(PHONE_W, 900) {
        val row = PvRow("a", "显卡 5090", value = "¥19,999", facts = listOf(PvCell("史低", "¥19,899"), PvCell("目标", "¥20,000")))
        val v = PluginView(null, listOf(PvNode.Tabs(listOf(PvTab("all", "全部", "1", listOf(PvNode.Rows(listOf(row)))), PvTab("set", "设置", nodes = listOf(PvNode.Text("间隔 3 小时")))))))
        var acted = 0
        val host = object : PvHost {
            override fun now() = 0L
            override fun local(ts: Long, fmt: String) = ""
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) { acted++; done(true) }
            override fun open(url: String) {}
        }
        setContent { AioaTheme(Appearance()) { PluginViewBody(v, host) } }
        onNodeWithText("史低").assertExists()
        onNodeWithText("¥19,899").assertExists()
        onNodeWithText("间隔 3 小时").assertDoesNotExist()
        onNodeWithText("设置").performClick()
        onNodeWithText("间隔 3 小时").assertExists()
        onNodeWithText("显卡 5090").assertDoesNotExist()
        assertEquals(0, acted)
        onRoot().captureRoboImage("$OUT/pv-tabs.png")
    }
}
