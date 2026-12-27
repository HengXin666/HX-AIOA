package com.hengxin.aioa.ui.report

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.CountUp
import com.hengxin.hxui.Panel
import com.hengxin.hxui.StackBars
import com.hengxin.hxui.Text
import com.hengxin.hxui.hxPalette

// 周报的小节外框与头两块 (前台时长, 消息) 的画法: 只吃算好的数, App 与 :ui 桌面截图共编, 截图渲染真页面 (#2041 第二刀)
private val WEEK_DAY_NAMES = listOf("一", "二", "三", "四", "五", "六", "日")
private const val PCT = 100

/** 头块的一格: 数与名字。 */
internal class WeekKpi(val n: Int, val label: String)

/** 消息块的数: perDay[天] = [我发出, Agent 发来, 真人发来], viewed 是别人发来的里我看过的。 */
internal class WeekMsgCounts(val mine: Int, val agent: Int, val human: Int, val viewed: Int, val groups: Int, val perDay: Array<IntArray>) {
    val total: Int get() = mine + agent + human
}

/** 头块: 总前台时长, 每天平均的一句 (perDayText), 四格, 一周钟; empty 不为空时写它代替钟。 */
@Composable
internal fun WeekHero(mins: Int, perDay: String, kpis: List<WeekKpi>, minutes: Array<IntArray>, empty: String?, modifier: Modifier) {
    val c = Aioa.colors
    val pal = hxPalette()
    Section("这一周, 你在 HX-AIOA 上", modifier) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            CountUp(mins / 60, 44, c.text)
            Text("小时", c.textSecondary, 15, Modifier.padding(bottom = 8.dp))
            CountUp(mins % 60, 44, c.text, delayMs = 100)
            Text("分", c.textSecondary, 15, Modifier.padding(bottom = 8.dp))
        }
        Text("前台时长", c.textSecondary, 13)
        // 总量随计入天数变, 不对上周总量算涨跌着色 (#2041 收尾), 归一到每天并写明分子分母
        Text(perDay, c.textSecondary, 12, maxLines = 3)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            kpis.forEach { Kpi(it.n, it.label, c.text, Modifier.weight(1f)) }
        }
        if (empty != null) return@Section Text(empty, c.textSecondary, 13, maxLines = 3)
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            WeekClock(minutes, pal.chart2, pal.chart5, pal.chart4, Modifier.size(260.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CountUp(mins, 20, c.text, delayMs = 200)
                    Text("分钟", c.textSecondary, 11)
                }
            }
        }
        Text("每一圈是一天 (内圈周一), 每一格是一小时, 越亮用得越久", c.textSecondary, 11, maxLines = 2)
    }
}

/** 02 消息: 甜甜圈, 每天平均的一句, 图例, 每天堆叠条与 "我看过的" 白线, 三格。 */
@Composable
internal fun WeekMessages(m: WeekMsgCounts, perDay: String, modifier: Modifier) {
    val c = Aioa.colors
    val pal = hxPalette()
    val incoming = m.agent + m.human
    val colors = listOf(pal.chart5, pal.chart2, pal.chart3)
    Section("02 消息", modifier) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Donut(listOf(m.mine to colors[0], m.agent to colors[1], m.human to colors[2]), Modifier.size(200.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CountUp(m.total, 30, c.text)
                    Text("条消息", c.textSecondary, 11)
                }
            }
        }
        Text(perDay, c.textSecondary, 12, maxLines = 3)
        Legend(listOf("我发出 ${m.mine}" to colors[0], "Agent 发来 ${m.agent}" to colors[1], "真人发来 ${m.human}" to colors[2]))
        StackBars(
            m.perDay.map { d -> d.map(Int::toFloat) }, colors, current = -1, labels = WEEK_DAY_NAMES.map { "周$it" },
            line = List(m.perDay.size) { d -> viewedOf(m.perDay[d], m.viewed, incoming).toFloat() }, height = WEEK_BARS_H,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Stat("$incoming → ${m.viewed}", "别人发来 → 我看过" + if (incoming > 0) " (${m.viewed * PCT / incoming}%)" else "", Modifier.weight(1.4f))
            Stat(if (m.total > 0) "${m.agent * PCT / m.total}%" else "-", "由 Agent 发出", Modifier.weight(1f))
            Stat("${m.groups}", "个群有动静", Modifier.weight(1f))
        }
        Text("白线按每天别人发来的比例摊开 \"我看过的\", 只是示意", c.textSecondary, 11, maxLines = 2)
    }
}

/** 每天 "我看过的" 没有逐天记录, 按当天别人发来的占比把一周总数摊开。 */
private fun viewedOf(day: IntArray, viewed: Int, incoming: Int): Int =
    if (incoming <= 0) 0 else (day[1] + day[2]) * viewed / incoming

@Composable
internal fun Section(title: String, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    // 小节标题放在卡片外, 与卡片里的字同一条竖线 (16), 同设置分组 (#230)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, Aioa.colors.textSecondary, 13, Modifier.padding(start = 16.dp), weight = FontWeight.Medium)
        Panel(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        }
    }
}

@Composable
private fun Kpi(n: Int, label: String, tone: Color, modifier: Modifier) {
    Column(modifier.clip(RoundedCornerShape(AioaShape.control)).background(Aioa.colors.surfaceAlt).padding(12.dp)) {
        CountUp(n, 18, tone)
        Text(label, Aioa.colors.textSecondary, 11)
    }
}

@Composable
internal fun Stat(value: String, label: String, modifier: Modifier) {
    Column(modifier) {
        Text(value, Aioa.colors.text, 18, weight = FontWeight.SemiBold)
        Text(label, Aioa.colors.textSecondary, 11, maxLines = 2)
    }
}

@Composable
internal fun Legend(items: List<Pair<String, Color>>) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        items.forEach { (label, color) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.size(8.dp).clip(RoundedCornerShape(AioaShape.tag / 3)).background(color))
                Text(label, Aioa.colors.textSecondary, 12)
            }
        }
    }
}
