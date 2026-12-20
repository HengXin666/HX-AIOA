package com.hengxin.aioa.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitRepoChip
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitLink
import com.hengxin.aioa.kit.KitMedia
import com.hengxin.aioa.kit.KitNode
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitStat
import com.hengxin.aioa.kit.KitStats
import com.hengxin.aioa.kit.KitSteps
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTable
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTextSize
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitTree

private const val GPU = "显卡 5090"

/** AIOA Kit (#214) 全部件: 页头 (KitPage + KitBackdrop + KitBrandMark) 下面依次排开, 亮暗跟着画廊外观切换。 */
@Composable
fun KitDemo() {
    var tab by remember { mutableStateOf("all") }
    var form by remember { mutableStateOf<Map<String, Any>>(mapOf("every" to "3", "on" to true)) }
    var open by remember { mutableStateOf(setOf("gpu")) }
    var rowOpen by remember { mutableStateOf(false) }
    KitPage("比价", subtitle = "5 项监控, 2 项降价", icon = "tag", scroll = false, actions = { HxButton("刷新", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) }) {
        KitTabs(listOf(KitTab("all", "全部", "5"), KitTab("drop", "降价", "2"), KitTab("set", "设置")), tab, { tab = it }) { KitText("当前页 $it", size = KitTextSize.S) }
        KitStats(listOf(KitStat("5 项", "监控"), KitStat("2 项", "降价", KitTone.Success), KitStat("1 项", "到价", KitTone.Primary)))
        KitNotice("暂停到 08:00, 恢复后自动继续", KitTone.Warning, title = "被限流")
        KitBlock("本轮采集", icon = "activity", count = 2) {
            KitSteps(2, 5, label = "正在查 RTX 5090", live = true)
            KitFacts(listOf(KitFact("最后更新", "1 分前"), KitFact("下一项", "1 分 30 秒后")))
        }
        KitRowGroup {
            KitRow(GPU, "京东 · 自营", value = "¥19,999", valueTone = KitTone.Success, tags = listOf(KitTag("到价", KitTone.Success)),
                facts = listOf(KitFact("史低", "¥19,899"), KitFact("目标", "¥20,000")), open = rowOpen, onClick = { rowOpen = !rowOpen }) {
                KitLink("京东 ¥19,999", {})
                KitRepoChip("HengXin666/HX-AIOA", {})
                KitActions(listOf(KitButton("编辑") { it() }, KitButton("删除", KitTone.Danger, "确定删除?") { it() }), small = true)
            }
            KitRow("固态 2TB", "天猫 · 旗舰店", value = "¥899", dim = true, tags = listOf(KitTag("已停用")))
        }
        KitTree(listOf(KitNode("gpu", "显卡", listOf(KitFact("组内最低", "¥2,999"), KitFact("共", "2 项")), leaves = listOf(GPU, "显卡 5080"))), open, { id -> open = if (id in open) open - id else open + id }) { s, indent ->
            KitRow(s, indent = indent, value = "¥1")
        }
        KitFold("慢慢买账号", "a1 在用 · 今日 12 / 100") { KitFacts(listOf(KitFact("今日", "12 / 100"), KitFact("间隔", "每项 3 小时"))) }
        KitForm(listOf(KitField("phone", "手机号", KitFieldType.Phone), KitField("every", "间隔", KitFieldType.Select, options = listOf("3" to "3 小时", "6" to "6 小时")), KitField("on", "启用", KitFieldType.Switch)), form, { k, v -> form = form + (k to v) }) {
            KitActions(listOf(KitButton("保存", KitTone.Primary) { it() }))
        }
        KitTable(listOf("商城", "价格", "店铺"), listOf(listOf("京东", "¥19,999", "自营"), listOf("天猫", "¥20,199", "旗舰店")))
        KitMedia("https://example.com/a.png", {}, alt = "走势图")
        KitQuiet("还没有监控项")
        KitLoading(rows = 2)
        KitError("连不上服务端: 超时", title = "读不到监控项", onRetry = {})
    }
}
