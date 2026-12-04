package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.kit.HomeSection
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.ui.groupinfo.GiSection
import com.hengxin.aioa.Constants
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.groupinfo.GiNote
import com.hengxin.aioa.ui.groupinfo.GiToggle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.ZoneId
import java.util.Date
import java.util.Locale

// Agent 设置里只读的几块: 运行 (Agent 上报), 版本, 记录
private val CLOCK = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)
private const val RECENT = 5
private const val NOT_YET = "还没有"
// 大版本: 开关开着时 Agent 自己 hxaioa update, 关着时等主人在群里回 "同意更新" (#166)
private const val RELINK = "大版本待更新"

private fun clock(ts: Long?, now: Long): String = ts?.let { "${CLOCK.format(Date(it))} (${ago(it, now)})" } ?: NOT_YET

/** 今天 (本机日界) 还会触发几次; upcoming 最多推 12 次, 够用。 */
private fun leftToday(upcoming: List<Long>, now: Long): Int {
    val zone = ZoneId.systemDefault()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return upcoming.count { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() == today }
}

@Composable
fun AgentRunSection(group: String, a: ChatAgent, now: Long) {
    val c = Aioa.colors
    GiSection("运行 (${Constants.CLOUD_AGENT} 上报)") {
        if (!isSkillAgent(a)) {
            GiNote("还没装 skill, 仍用旧的专属指令; 重新接入后改用 skill。")
            return@GiSection
        }
        val run = runInfo(a, now)
        val t = a.trigger
        val tz = t?.tz?.let { " · $it" }.orEmpty()
        MetaRow("触发方式", t?.let { it.expr + tz } ?: "还没上报", lead = { GlassGlyph("alarm-clock") }, end = {
            when {
                run == null -> Unit
                run.late -> SoftTag("未按时运行", c.danger)
                else -> SoftTag("正常", c.success)
            }
        })
        val next = when {
            run == null -> "无法推算"
            !run.parsed -> "无法推算 (${t?.expr})"
            else -> run.next?.let { "${CLOCK.format(Date(it))} (${until(it, now)}) · 今天还有 ${leftToday(run.upcoming, now)} 次" } ?: "无法推算"
        }
        MetaRow("下次触发", next, metaLines = 2, lead = { GlassGlyph("clock") })
        // 接下来的触发 (#139, 旧版有): 今明两天推算出的全部时刻
        run?.upcoming?.drop(1)?.takeIf { run.parsed && it.isNotEmpty() }?.let { rest ->
            MetaRow("接下来", rest.joinToString(" · ") { upcomingText(it, now) }, metaLines = 3, lead = { GlassGlyph("calendar-days") })
        }
        if (run?.late == true) run.expected?.let { MetaRow("应在", "${CLOCK.format(Date(it))} 触发, 还没运行", metaColor = c.danger, lead = { GlassGlyph("alert-triangle", c.danger) }) }
        val pending = rememberPending(group, a, now)
        MetaRow("上次运行", clock(a.lastRun, now) + (pending?.let { " · 待处理 $it" } ?: ""), lead = { GlassGlyph("circle-play") })
    }
}

@Composable
fun AgentVersionSection(group: String, a: ChatAgent, now: Long, setAuto: (Boolean) -> Unit) {
    val c = Aioa.colors
    val pal = hxPalette()
    val context = LocalContext.current
    val s = rememberSkill(a, now)
    val want = remember(a) { wantOf(a, PluginSkills.get(context, a.plugin)).skills }
    GiSection("版本") {
        var first = true
        if (isSkillAgent(a)) want.forEach { (id, w) ->
            val have = a.skills?.skills?.get(id)
            val miss = s.missing.firstOrNull { it.id == id }
            val gap = when {
                miss != null -> RELINK
                have == w -> "最新"
                else -> "小更新"
            }
            val sub = when {
                have == null -> "未装 · 应有 $w"
                have == w -> "$have · 已是最新"
                miss != null -> "$have · 应有 $w" + (miss.deadline?.let { " · 兼容到 ${dateText(it)}" } ?: "")
                else -> "$have · 应有 $w (小更新, Agent 下一轮运行 hxaioa update)"
            }
            val m = miss?.takeIf { it.changes.isNotEmpty() }
            MetaRow(id, sub, metaLines = 2, lead = { GlassGlyph("puzzle") }, end = { SoftTag(gap, if (miss != null) c.danger else if (have == w) c.success else pal.chart2) })
            // 大版本缺的功能列在行下, 与标题左缘对齐 (40 图标块 + 12 间距 + 16 行边距)
            if (m != null) Column(Modifier.padding(start = 68.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                m.changes.forEach { ch ->
                    Text("${ch.version}: ${ch.changes}", c.textSecondary, 12, maxLines = 3)
                    if (ch.missing.isNotBlank()) Text("不升级会少: ${ch.missing}", c.danger, 12, maxLines = 3)
                }
            }
            first = false
        }
        if (s.setupHave != null && s.setupHave != s.setupWant) {
            MetaRow("接入版本", "${s.setupHave} -> ${s.setupWant}", lead = { GlassGlyph("git-branch") }, end = { SoftTag(RELINK, c.danger) })
            first = false
        }
        MetaRow("命令行", (a.client ?: a.skills?.client) ?: "还没上报", lead = { GlassGlyph("terminal") })
        GiToggle("大更新自动执行", a.autoMajor, true, if (a.autoMajor) "大版本也由 Agent 自己更新, 不用重发接入语" else "关着时大版本等你在群里回 \"同意更新\"") { setAuto(it) }
    }
}

/** 今天的只写时刻, 明天的带 "明天"。 */
private fun upcomingText(ts: Long, now: Long): String {
    val zone = ZoneId.systemDefault()
    val day = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate()
    val hm = HM.format(Date(ts))
    return if (day == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()) hm else "明天 $hm"
}

private val HM = SimpleDateFormat("HH:mm", Locale.CHINA)

/**
 * 时间线与最近发言 (本地库按来源查), 点一条回群里定位。
 * now 由页面的 rememberNow 传进来, 相对时间 ("x 分钟前") 定时刷新 (#139)。
 */
@Composable
fun AgentRecordSection(model: ChatModel, group: String, a: ChatAgent, now: Long) {
    val context = LocalContext.current
    var recent by remember { mutableStateOf<List<ServerFrame.Msg>>(emptyList()) }
    // 有新消息 (active 变了) 时重查
    LaunchedEffect(a.sourceId, a.active) {
        val sid = a.sourceId ?: return@LaunchedEffect
        recent = withContext(Dispatchers.IO) { MessageDb.get(context).bySource(sid, RECENT) }
    }
    GiSection("记录") {
        MetaRow("接入", status = clock(a.created, now))
        a.rotated?.let { MetaRow("重新接入", status = clock(it, now)) }
        MetaRow("报到", status = clock(a.joined, now))
        MetaRow("最近活跃", status = clock(a.active, now))
    }
    GiSection("最近发言", recent.size) {
        if (recent.isEmpty()) GiNote("本机还没有它的发言")
        recent.forEachIndexed { i, m ->
            MetaRow(plainPreview(m.text), status = ago(m.ts, now), onClick = {
                model.groups.page = ChatPage.CHAT
                model.groups.openAt(group, m.seq)
            })
        }
    }
}
