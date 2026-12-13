package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

// 信息流原型 (#663) 的安卓样张: 按 app/.../ui/feed/FeedView.kt 与 FeedCard.kt (FeedItemCard) 的排法用 kit 件复刻,
// 那两个文件在 :app 里 (要安卓 SDK), 桌面截图拿不到; 卡片结构改了要同步这里。示例数据与 Web ?fdmock 同值。

private const val PAD = 16
private val TAG = RoundedCornerShape(AioaShape.tag)
private val FEED_TABS = listOf("今天", "全部", "收藏", "用过").mapIndexed { i, t -> TabItem("$i", t) }

private const val DAYS = 90
private const val START = 899f
private const val LOW_DAY = 18
private const val LOW = 860f
private const val RISE_FROM = 26
private const val PEAK_DAY = 62
private const val PEAK = 1241f
private const val LAST = 980f
private const val WOBBLE = 12f

/** 与 Web fd-mock.ts 的 ddr5() 同一条曲线。 */
internal fun ddr5(): List<Float> = (0 until DAYS).map { d ->
    when {
        d == LOW_DAY -> LOW
        d == PEAK_DAY -> PEAK
        d < RISE_FROM -> (START + sin(d * 1.7) * WOBBLE).roundToInt().toFloat()
        d <= PEAK_DAY -> {
            val t = (d - RISE_FROM).toFloat() / (PEAK_DAY - RISE_FROM)
            (START + (PEAK - START) * t * t + sin(d.toDouble()) * WOBBLE * t).roundToInt().toFloat()
        }
        d == DAYS - 1 -> LAST
        else -> {
            val t = (d - PEAK_DAY).toFloat() / (DAYS - 1 - PEAK_DAY)
            (PEAK - (PEAK - LAST) * sqrt(t) + sin(d * 2.3) * WOBBLE).roundToInt().toFloat()
        }
    }
}

private fun dayLabel(i: Int): String {
    val cal = java.util.Calendar.getInstance().apply { add(java.util.Calendar.DAY_OF_YEAR, i - (DAYS - 1)) }
    return "${cal.get(java.util.Calendar.MONTH) + 1}-${cal.get(java.util.Calendar.DAY_OF_MONTH)}"
}

private fun pct(x: Float) = "${(x * 100).roundToInt()}%"
private fun yuan(x: Float) = "¥" + "%,d".format(x.roundToInt())

/** 页面骨架: 群页头 + 今天 / 全部 / 收藏 / 用过 + 类别筛选 + 卡片列 (同 FeedView)。 */
@Composable
internal fun FeedProtoFrame(title: String, chips: List<String>, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        PageBar(title, {}, sub = "信息流")
        Tabs(FEED_TABS, "0", {}, Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp))
        Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            chips.forEachIndexed { i, ch -> Chip(ch, i == 0) {} }
        }
        Column(Modifier.fillMaxWidth().padding(start = PAD.dp, end = PAD.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

/** FeedItemCard 的头, 标题, 摘要, 要做, 底行; detail 是点开后接在卡片里的原型内容。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ProtoFeedCard(
    site: String,
    kind: String,
    kindColor: Color,
    title: String,
    summary: String?,
    status: Pair<String, Color>? = null,
    todo: String? = null,
    metas: List<Pair<String, String>> = emptyList(),
    link: String? = null,
    detail: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().height(22.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ConvAvatar(null, site.take(1).uppercase(), size = 22.dp, group = true)
                Text(site, c.textSecondary, 12, Modifier.weight(1f, fill = false))
                SoftTag(kind, kindColor)
                status?.let { (t, col) -> SoftTag(t, col) }
            }
            Row(Modifier.padding(start = 4.dp).offset(x = 8.dp).requiredSize(36.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Icon("star", c.textSecondary, 17.dp)
            }
        }
        BasicText(
            title,
            Modifier.padding(top = 6.dp),
            style = TextStyle(color = c.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, lineHeight = 21.sp),
            overflow = TextOverflow.Ellipsis,
            maxLines = 3,
        )
        summary?.let { Paragraph(it, c.textSecondary, 13, maxLines = 4, modifier = Modifier.padding(top = 4.dp)) }
        todo?.let {
            Row(Modifier.padding(top = 8.dp).fillMaxWidth().liuliWash(TAG).padding(horizontal = 10.dp, vertical = 7.dp)) {
                Icon("list-checks", c.accent, 15.dp, Modifier.padding(top = 1.dp))
                Spacer(Modifier.width(6.dp))
                Paragraph(it, c.text, 13)
            }
        }
        detail?.let { Column(Modifier.padding(top = 10.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp), content = it) }
        Row(Modifier.padding(top = 8.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                metas.forEach { (icon, text) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(icon, c.textSecondary, 13.dp)
                        Spacer(Modifier.width(3.dp))
                        Paragraph(text, c.textSecondary, 12)
                    }
                }
            }
            link?.let {
                Row(Modifier.padding(start = 8.dp).widthIn(max = 140.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon("link", c.accent, 13.dp)
                    Spacer(Modifier.width(3.dp))
                    Text(it, c.accent, 12)
                }
            }
        }
    }
}

/** 今天概览卡 (同 FeedView 的 TodayCard)。 */
@Composable
internal fun ProtoToday(stats: List<Triple<String, Int, Color>>) {
    val c = Aioa.colors
    Card(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("今天 · 12-13", c.text, 15, weight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            Paragraph("截至 17:40", c.textSecondary, 12)
        }
        Row(Modifier.padding(top = 12.dp).fillMaxWidth()) {
            stats.forEach { (label, n, col) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("$n", col, 22, weight = FontWeight.Bold)
                    Paragraph(label, c.textSecondary, 12)
                }
            }
        }
    }
}

/** 价格卡: 迷你走势 (收起也有) + 点开的判断, 数字, 90 天折线 (标出最高 / 最低, 低点阈值线), 来源。 */
@Composable
internal fun PriceProtoShot() {
    val c = Aioa.colors
    val v = ddr5()
    val cur = v.last()
    val low = v.min()
    val peak = v.drop(v.size / 2).max()
    val rise = peak / v.first() - 1
    val fall = 1 - cur / peak
    val above = cur / low - 1
    FeedProtoFrame("价格盯梢", listOf("全部 3", "价格 3", "只看有效")) {
        ProtoToday(listOf(Triple("价格", 3, c.warning), Triple("仍有效", 2, c.success)))
        ProtoFeedCard(
            site = "jd.com", kind = "价格", kindColor = c.warning, status = "进行中" to c.accent,
            title = "DDR5 32G (16G×2) 6000 内存: 回落中, 先别买",
            summary = "90 天走势: 9 月平稳, 10 月起随颗粒涨价一路涨到高点, 11 月下旬开始回落。",
            metas = listOf("clock" to "12-13 17:25"), link = "京东 自营 (示例) +1",
        ) {
            MiniSpark(v, c.warning, Modifier.fillMaxWidth(), height = 32.dp)
            KitNotice("先涨 ${pct(rise)} 后回落 ${pct(fall)}, 仍高于 90 天低点 ${pct(above)}; 回落还没停, 等它接近 ${yuan(low * 1.05f)} 再买。", KitTone.Warning, title = "建议: 等")
            KitStats(
                listOf(
                    KitStat(yuan(cur), "现价"),
                    KitStat(yuan(low), "90 天低点", KitTone.Success),
                    KitStat(yuan(peak), "近期高点", KitTone.Danger),
                ),
            )
            LineChart(v.mapIndexed { i, x -> Point(dayLabel(i), x) }, "元", height = 170.dp, threshold = low)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                KitLink("京东 自营 (示例)", {})
                KitLink("慢慢买 历史价", {})
            }
        }
        ProtoFeedCard(
            site = "jd.com", kind = "价格", kindColor = c.warning, status = "有效" to c.success,
            title = "西数 SN850X 2T 到目标价", summary = "跌破你设的 ¥900, 90 天新低。", todo = "到价了, 需要就下单",
            metas = listOf("clock" to "12-13 17:25"), link = "京东 自营 (示例)",
        ) {
            MiniSpark((0 until DAYS).map { d -> (1099 - d * 2.2f + sin(d.toDouble()).toFloat() * 9) }, c.success, Modifier.fillMaxWidth(), height = 28.dp)
            KitFacts(listOf(KitFact("现价", "¥911"), KitFact("90 天低点", "¥900"), KitFact("90 天", "-17%", KitTone.Success)))
        }
    }
}

/** 开源卡点开: 解决什么, 能做什么, README 图, 同类对比, 用户反馈。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OssProtoShot() {
    val c = Aioa.colors
    FeedProtoFrame("开源雷达", listOf("全部 2", "开源 2")) {
        ProtoFeedCard(
            site = "github.com", kind = "开源", kindColor = c.accent,
            title = "Glance: 把 RSS, Reddit, HN, 行情放进一页的自托管看板",
            summary = "Go 单文件, YAML 配置, 内存占用低; 和你的信息流方向相近, 值得看看它缺什么。",
            metas = listOf("clock" to "12-13 17:02", "thumbs-up" to "3.9万"), link = "GitHub",
        ) {
            Text("解决什么", c.text, 14, weight = FontWeight.SemiBold)
            Paragraph("订阅的东西散在 RSS, Reddit, HN, YouTube, 行情和自己的服务里, 每天要开十几个标签页; Glance 把它们排进一页, 一次看完。", c.textSecondary, 13)
            Text("能做什么", c.text, 14, weight = FontWeight.SemiBold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("RSS", "Reddit", "Hacker News", "YouTube", "行情", "Docker 状态", "自定义 widget").forEach { SoftTag(it, c.textSecondary) }
            }
            KitFacts(listOf(KitFact("语言", "Go"), KitFact("部署", "单文件 / Docker"), KitFact("协议", "AGPL-3.0")))
            KitMedia("https://raw.githubusercontent.com/glanceapp/glance/main/docs/images/readme-main-image.png", {}, alt = "Glance README 截图")
            Text("同类对比", c.text, 14, weight = FontWeight.SemiBold)
            KitTable(
                listOf("项目", "Star", "多什么"),
                listOf(
                    listOf("Glance", "38.6k", "-"),
                    listOf("Homepage", "34.1k", "服务状态"),
                    listOf("Dashy", "27.2k", "界面改配置"),
                    listOf("Homarr", "5.5k", "登录, 拖拽"),
                ),
            )
            KitFold("用户反馈", "示例: 正面 72% · 4 个高频需求", initiallyOpen = true) {
                KitStats(listOf(KitStat("72%", "正面", KitTone.Success), KitStat("18%", "中性"), KitStat("10%", "负面", KitTone.Danger)))
                KitRowGroup {
                    KitRow("页面自动刷新", "Homepage, Homarr 已有", value = "41", tags = listOf(KitTag("竞品已有", KitTone.Warning)))
                    KitRow("拖拽编辑, 不改 YAML", "Homarr 已有", divider = true, value = "28", tags = listOf(KitTag("竞品已有", KitTone.Warning)))
                    KitRow("手机端推送通知", "四个都没有", divider = true, value = "12", tags = listOf(KitTag("都没有", KitTone.Primary)))
                }
                KitNotice("AIOA 信息流是推送式的, 正好补上四个都缺的 \"有新的就到手机\"。", KitTone.Primary, title = "对你的影响")
            }
        }
    }
}
