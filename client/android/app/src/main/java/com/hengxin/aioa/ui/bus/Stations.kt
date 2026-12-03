package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.ui.AgentPage
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.LocalShellBar
import com.hengxin.aioa.ui.MetricsPage
import com.hengxin.aioa.ui.boardSpaces
import com.hengxin.aioa.ui.boardTitle
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.drive.DriveGate
import com.hengxin.aioa.ui.settings.SettingsPage

const val PEOPLE_TITLE = "参与者"
const val RESOURCES_TITLE = "资源"
const val ME_TITLE = "我"
private const val AGENTS_TITLE = "Agent 任务"
private const val GITHUB_CHIP = "GitHub"

/** 站与推入页的骨架: 子页顶栏 56 (返回 / 标题) + 一页现有内容; 现有页面自己的大标题由 LocalShellBar 关掉。 */
@Composable
fun StationFrame(title: String, onBack: () -> Unit, bottom: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        PageBar(title, onBack)
        Box(Modifier.weight(1f).fillMaxWidth()) { CompositionLocalProvider(LocalShellBar provides true) { content() } }
        bottom?.invoke()
    }
}

/**
 * 参与者站 (S13 落地前的入口): 人, Agent, 来源一个名录三段, 每段先接到现有页面。
 * 群 Agent 点一行进它所在的群; Agent 任务, 成员, 数据源推入现有页。
 */
@Composable
fun PeopleStation(chat: ChatModel, open: (BusPage) -> Unit, onBack: () -> Unit) {
    val c = Aioa.colors
    val agents = chat.groups.directory.metas.values.filter { it.deleted == 0L }.flatMap { m -> m.agents.map { m to it } }
    val tasks = chat.feed.tasks.values.count { it.state == Constants.TASK_RUNNING || it.state == Constants.TASK_WAITING }
    PageFrame(PEOPLE_TITLE, onBack) {
        HomeSection("人") {
            HomeRow("成员", "这个服务器上的账号", lead = { Glyph("users") }, onClick = { open(BusPage(BusPage.Kind.ME, SettingsPage.MEMBERS.name)) })
        }
        HomeSection("Agent") {
            HomeRow(AGENTS_TITLE, "$tasks 个进行中 · 接入的电脑", lead = { Glyph("activity") }, onClick = { open(BusPage(BusPage.Kind.AGENTS)) })
            agents.forEach { (m, a) ->
                HomeRow(
                    MentionOps.agentName(a), m.title ?: m.channel, divider = true,
                    lead = { Glyph("bot") },
                    end = { if (a.pending) SoftTag("等它重新接入", c.danger) else if (a.plugin != null) SoftTag("插件", c.textSecondary) },
                    onClick = { chat.groups.openGroup(m.channel) },
                )
            }
        }
        HomeSection("来源") {
            HomeRow("数据源", "GitHub, 探针, Webhook 等往总线写消息的来源", lead = { Glyph("plug") }, onClick = { open(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name)) })
        }
    }
}

/** 资源站 (S12 落地前): 现有资源页 (主机, 存储, hxoa) + 贴底的分区芯片, 点了推入看板 / GitHub / 网盘 / 插件空间。 */
@Composable
fun ResourcesStation(chat: ChatModel, open: (BusPage) -> Unit, onBack: () -> Unit) {
    val drive = DriveGate.on == true
    val boards = boardSpaces(chat.spaces.spaces, drive)
    StationFrame(RESOURCES_TITLE, onBack, bottom = {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = PAGE_MARGIN, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (chat.github.enabled) Chip(GITHUB_CHIP, false) { open(BusPage(BusPage.Kind.GITHUB)) }
            boards.forEach { b -> Chip(b.title, false) { open(BusPage(BusPage.Kind.BOARD, b.id)) } }
        }
    }) { MetricsPage(chat) }
}

/** Agent 任务 (参与者里推入): 现有 Agent 页。 */
@Composable
fun AgentsStation(chat: ChatModel, onBack: () -> Unit) = StationFrame(AGENTS_TITLE, onBack) { AgentPage(chat) }

/** 看板 (资源里推入): 现有总览的看板渲染, 进来时把当前看板切到这一个。 */
@Composable
fun BoardStation(chat: ChatModel, board: String, openGithub: () -> Unit, go: (com.hengxin.aioa.ui.Tab) -> Unit, onBack: () -> Unit) {
    LaunchedEffect(board) { if (chat.spaces.board != board) chat.spaces.board = board }
    StationFrame(boardTitle(board, chat.spaces.spaces, DriveGate.on == true), onBack) { com.hengxin.aioa.ui.OverviewPage(chat, openGithub, go) }
}
