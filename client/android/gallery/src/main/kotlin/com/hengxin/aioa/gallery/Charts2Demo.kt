package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BigNumber
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.HeatCells
import com.hengxin.aioa.kit.HeatScale
import com.hengxin.aioa.kit.MiniSpark
import com.hengxin.aioa.kit.RingMeter
import com.hengxin.aioa.kit.StackBars
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.chartPalette

// 数据卡家族补的图 (kit/Charts2.kt): 热力格, 堆叠柱, 分段环, 迷你火花线; 只喂假数据
private val HEAT = List(140) { i -> if (i < 3) -1 else listOf(0, 1, 0, 2, 3, 0, 4, 1, 0, 2)[(i * 7 + i / 5) % 10] }

@Composable
fun Charts2Demo() {
    val c = Aioa.colors
    val p = chartPalette()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Card {
            Text("提交热力 · 近 140 天", c.text, 15)
            BigNumber("23", "次 本周")
            HeatCells(HEAT, 7, p.green, highlight = 120)
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { HeatScale(p.green) }
        }
        DataCard("git-pull-request", "PR", "9", unit = "合入", meta = "14 天", delta = "新开 12", caption = "没合入就关 1", accent = p.success) {
            StackBars(
                List(14) { i -> listOf((i % 3).toFloat(), ((i + 1) % 2).toFloat(), if (i == 5) 1f else 0f) }, listOf(p.success, p.accent, p.danger),
                labels = List(14) { if (it % 6 == 0) "${it + 10}" else "" }, legend = listOf("合入", "新开", "关闭"),
            )
        }
        DataCard("circle-play", "CI 成功率", "86", unit = "%", meta = "最近 14 次", delta = "2 失败", deltaTone = c.danger, tone = DataTone.Warn, caption = "最新 build · main · 3 分钟前", accent = p.green) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                RingMeter(listOf(TickPart(12 / 14f, c.success), TickPart(2 / 14f, c.danger))) { BigNumber("12/14", sizeSp = 17) }
            }
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { BigNumber("82", "%") }
                MiniSpark(listOf(20f, 24f, 22f, 30f, 28f, 41f, 38f, 55f, 61f, 72f, 82f), p.amber, Modifier.width(120.dp))
            }
        }
    }
}
