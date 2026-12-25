package com.hengxin.aioa.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.hengxin.aioa.ui.people.AgentFace
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.hxui.AnimatedItems
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AreaChart
import com.hengxin.hxui.CardState
import com.hengxin.hxui.Icon
import com.hengxin.hxui.LiveDot
import com.hengxin.hxui.Panel
import com.hengxin.hxui.Ring
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.SoftTag
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.hxui.Text
import com.hengxin.hxui.enter
import com.hengxin.hxui.chartPalette
import com.hengxin.hxui.pointerTap
import com.hengxin.aioa.ui.agents.triggerView
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.chat.SenderFace
import com.hengxin.aioa.ui.chat.Senders
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 总览 v2 (#121): 概况, 今日脉搏, 需要我, Agent, 重点待办, 正在发生, 资源, 值得一看, 插件卡片 (#214)。
// 图表数据全在本地算 (消息库, 群资料缓存, 已有的探针推送), 打开总览不多发请求。

private const val MINUTE_MS = 60_000L
private const val AGENTS_SHOWN = 8
private const val HOSTS_SHOWN = 3
private const val TREND_POINTS = 30
private const val KEY_MEMORY = "mem"
private const val HOST_SEGMENTS = 16
private const val NEED_SHOWN = 5
private const val LAYER_SHOWN = 3
// Agent 小卡与主机走势的几何: 集中在这里, 不在排版里散写数字
private val TILE_W = 160.dp
private val TILE_RING = 52.dp
private val TILE_FACE = 32.dp
private val TILE_ICON = 20.dp
private val TREND_W = 88.dp
private val TREND_H = 56.dp

@Composable
internal fun OverviewV2(chat: ChatModel, state: CardState, open: (Tab) -> Unit, openGithub: () -> Unit, show: (String) -> Unit) {
    val c = Aioa.colors
    val feed = chat.feed
    val waiting = feed.tasks.values.filter { it.state == Constants.TASK_WAITING }.sortedByDescending { it.updated }
    val running = feed.tasks.values.count { it.state == Constants.TASK_RUNNING }
    val needMe = items(feed, Constants.PRIORITY_NEED_ME).count { !chat.seen.has(it.id) } + waiting.size
    val agents = chat.groups.directory.metas.values.filter { it.deleted == 0L }.flatMap { m -> m.agents.map { m to it } }
    // 周报 (#140): 从下面 "你和 Agent 一起" 的右上角进入, 整页叠在上面
    var report by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
    if (report) com.hengxin.aioa.ui.report.WeeklyReportDialog(chat) { report = false }
    // 概况三行的字与下面卡片里的字同一条竖线 (卡内边距 16)
    Column(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 4.dp).enter(0), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(remember { SimpleDateFormat("EEEE · M 月 d 日", Locale.CHINA).format(Date()) }, c.textSecondary, 13)
        Text(if (needMe > 0) "$needMe 件事等你决定" else "一切正常", c.text, 22, weight = FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            LiveDot(if (chat.online) c.success else c.danger, 8.dp)
            Text(if (chat.online) "已连接 · ${agents.size} 个${Constants.CLOUD_AGENT} · $running 个任务在跑" else "未连接, 正在重连", c.textSecondary, 13)
        }
    }
    Pulse(chat, agents.mapNotNull { it.second.sourceId }.toSet(), needMe, Modifier.enter(1)) { report = true }
    Column(Modifier.enter(2), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        val answer = rememberAnswer(chat)
        AnimatedItems(waiting, { it.id }) { task ->
            TaskCard(task.toCard(feed.pending[task.id]), onOption = { answer(task, it) }) { open(Tab.AGENT) }
        }
        Layer(chat, "需要我", "少而重要", Constants.PRIORITY_NEED_ME, state, "一切正常, 没有需要处理的事", NEED_SHOWN, show)
    }
    if (agents.isNotEmpty()) {
        Column(Modifier.enter(3)) {
            SectionTitle(Constants.CLOUD_AGENT, agents.size, action = "消息", onAction = { open(Tab.CHAT) })
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                agents.take(AGENTS_SHOWN).forEachIndexed { i, (m, a) -> AgentTile(m, a, i) { chat.groups.openGroup(m.channel); open(Tab.CHAT) } }
            }
        }
    }
    // Bot 看板 (#1115 P6): 直连 VPS 上的 hxoad, 不请求 Hub
    com.hengxin.hxui.Point(com.hengxin.aioa.kit.POINT_BOT_BOARD) { com.hengxin.aioa.ui.overview.BotBoard(Modifier.enter(3)) }
    Column(Modifier.enter(4)) { com.hengxin.aioa.ui.todo.TodoFocus(chat.spaces, chat.views) { ch, seq -> chat.groups.openAt(ch, seq) } }
    Column(Modifier.enter(5)) { Layer(chat, "正在发生", "不必立即处理", Constants.PRIORITY_HAPPENING, state, "暂时风平浪静", LAYER_SHOWN, show) }
    Hosts(chat, open, Modifier.enter(6))
    Column(Modifier.enter(7)) { Layer(chat, "值得一看", "日报, 周报与摘要", Constants.PRIORITY_WORTH_READING, state, "今天没有新内容", LAYER_SHOWN, show) }
    // 插件卡片 (#214 overview.card): 内置区块之后, 用户在 "添加卡片" 勾选了才显示
    com.hengxin.aioa.ui.pview.OverviewPluginCards(chat.views, Modifier.enter(8))
}

/** 一个 Agent: 环是 "从上次运行到下次触发" 走了多少; 逾期标红, 没上报触发方式时只显示名字。 */
@Composable
private fun AgentTile(meta: ChatMeta, a: ChatAgent, i: Int, onClick: () -> Unit) {
    val c = Aioa.colors
    val pal = chartPalette()
    val tone = listOf(pal.teal, pal.amber, pal.accent, pal.green)[i % 4]
    val now = System.currentTimeMillis()
    val view = a.trigger?.let { triggerView(it, a.lastRun, now) }
    val next = view?.next
    val last = a.lastRun
    val f = if (next != null && last != null && next > last) ((now - last).toFloat() / (next - last)).coerceIn(0f, 1f) else 0f
    val step = when {
        a.pending -> "等它重新接入" to c.warning
        view?.late == true -> "超时未运行" to c.danger
        next != null -> "约 ${((next - now) / MINUTE_MS).coerceAtLeast(1)} 分钟后运行" to tone
        else -> "没上报触发方式" to c.textSecondary
    }
    Panel(Modifier.width(TILE_W).pointerTap(onClick)) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Ring(f, step.second, Modifier.size(TILE_RING), delayMs = 300 + i * 120) {
                    // 主人给云 Agent 设了头像 (#121) 就放头像, 否则品牌头像或吉祥物 (不画通用机器人图标)
                    if (Senders.avatarOf(a.sourceId) != null) SenderFace(a.sourceId, "", TILE_FACE, agent = true) else AgentFace(MentionOps.agentName(a), a.keyId, TILE_FACE)
                }
                Spacer(Modifier.weight(1f))
                if (a.plugin != null) SoftTag("插件", c.textSecondary)
            }
            Spacer(Modifier.height(12.dp))
            Text(MentionOps.agentName(a), c.text, 15, weight = FontWeight.SemiBold)
            Text(meta.title ?: meta.channel, c.textSecondary, 13)
            Text(step.first, step.second, 12, Modifier.padding(top = 4.dp), weight = FontWeight.Medium)
        }
    }
}

/** 资源: 每台主机一块, 分段负载条 + CPU 走势; 数据来自已有的探针推送。 */
@Composable
private fun Hosts(chat: ChatModel, open: (Tab) -> Unit, modifier: Modifier) {
    val c = Aioa.colors
    val pal = chartPalette()
    val m = chat.metrics
    val hosts = m.hosts.take(HOSTS_SHOWN)
    if (hosts.isEmpty()) return
    Column(modifier) {
        SectionTitle(Tab.RESOURCES.label, m.hosts.count { it.online }, action = "全部", onAction = { open(Tab.RESOURCES) })
        // 主机之间不画分隔线, 靠留白分开 (layouts-v2: 行间不画线)
        Panel(Modifier.fillMaxWidth().pointerTap { open(Tab.RESOURCES) }) { Column(Modifier.padding(vertical = 4.dp)) {
            hosts.forEachIndexed { i, h ->
                val tone = listOf(pal.teal, pal.green, pal.amber)[i % 3]
                val cpu = m.series(h.subject, KEY_CPU).takeLast(TREND_POINTS)
                // 推送还没到 (首屏, 离线主机) 就用主机卡片里探针的最后一次快照 (#139)
                val mem = m.series(h.subject, KEY_MEMORY).lastOrNull()?.second ?: h.last?.values?.get(KEY_MEMORY)?.toFloat()
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(h.hostname ?: h.subject, c.text, 15, weight = FontWeight.SemiBold)
                        Text(h.os.orEmpty(), c.textSecondary, 12, Modifier.weight(1f))
                        SoftTag(if (h.online) "在线" else "离线", if (h.online) c.success else c.textSecondary)
                    }
                    // 用量给实际值 (已用 / 总量), 和资源页主机卡同一个件; 走势贴右, 与用量条底对齐
                    Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            val cpuNow = cpu.lastOrNull()?.second ?: h.last?.values?.get(KEY_CPU)?.toFloat()
                            HostUsage("CPU", cpuNow?.toDouble(), h.cores?.toDouble(), UNIT_CORE, tone, HOST_SEGMENTS)
                            HostUsage("内存", mem?.toDouble(), h.memTotal, null, tone, HOST_SEGMENTS)
                        }
                        if (cpu.size >= 2) AreaChart(cpu.map { it.second }, tone, Modifier.width(TREND_W).height(TREND_H), delayMs = 500, grid = false)
                    }
                }
            }
        } }
    }
}
