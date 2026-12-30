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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Chip
import com.hengxin.hxui.Glyph
import com.hengxin.hxui.HomeRow
import com.hengxin.hxui.HomeSection
import com.hengxin.hxui.ListGroup
import com.hengxin.hxui.PAGE_MARGIN
import com.hengxin.hxui.PageBar
import com.hengxin.hxui.PageFrame
import com.hengxin.hxui.SoftTag
import com.hengxin.aioa.ui.AgentPage
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.LocalShellBar
import com.hengxin.aioa.ui.MetricsPage
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.people.ParticipantsPage
import com.hengxin.aioa.ui.people.TASKS_TITLE
import com.hengxin.aioa.ui.boardSpaces
import com.hengxin.aioa.ui.boardTitle
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.cloudagent.CloudAgentBoard
import com.hengxin.aioa.ui.settings.SettingsPage

const val PEOPLE_TITLE = "参与者"
const val RESOURCES_TITLE = "资源"
const val ME_TITLE = "我"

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
 * 参与者站 (S13, ui/people): 人点开是单聊, Agent 设置进它所在群的群设置; 邀请人进我 → 成员; 接入 Agent 在会话输入卡 + 与群成员的 + (#534 #565)。
 */
@Composable
fun PeopleStation(chat: ChatModel, open: (BusPage) -> Unit, onBack: () -> Unit) {
    val g = chat.groups
    ParticipantsPage(
        chat, onBack,
        openChat = { g.openGroup(it) },
        openAgent = { group, keyId -> openAgentSettings(chat, group, keyId) },
        onInvite = { open(BusPage(BusPage.Kind.ME, SettingsPage.MEMBERS.name)) },
        onTasks = { open(BusPage(BusPage.Kind.AGENTS)) },
        onCloud = { open(BusPage.Cloud) },
    )
}

/** 进某个群的某个 Agent 设置: 参与者站与系统会话的 Agent 项共用。 */
fun openAgentSettings(chat: ChatModel, group: String, keyId: String) {
    val g = chat.groups
    g.openGroup(group)
    g.settingsAgent = keyId
    g.page = ChatPage.SETTINGS
}

/** 资源站 (S12, ui/res): 资源页自己画站根, 分区芯片与子页 (主机, 网盘, CF, GitHub, 空间), 子页返回自己退; 云 Agent 网关空间推入云 Agent 整页。 */
@Composable
fun ResourcesStation(chat: ChatModel, open: (BusPage) -> Unit) = MetricsPage(
    chat,
    com.hengxin.aioa.ui.res.ResNav(
        openCloud = { open(BusPage.Cloud) },
        openBoard = { open(BusPage(BusPage.Kind.BOARD, it)) },
        addSource = {
            chat.sources.startAdd(Constants.SOURCE_GITHUB)
            open(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name))
        },
    ),
)

/**
 * 云 Agent 整页 (#187, 总线行 / 参与者 / 资源空间推入): 列表根有子页顶栏; 点进账号对话后顶栏让给对话自己的头。
 * 返回: 对话里先退回账号列表 (CloudAgentBoard 自己的 BackHandler, 后登记优先), 列表根再由 BusShell 出栈。
 */
@Composable
fun CloudStation(chat: ChatModel, onBack: () -> Unit) {
    var atList by rememberSaveable { mutableStateOf(true) }
    Column(Modifier.fillMaxSize()) {
        if (atList) PageBar(CLOUD_TITLE, onBack)
        CloudAgentBoard(Modifier.weight(1f).fillMaxWidth(), onRoot = { atList = it }, presence = chat.groups.presence)
    }
}

/** Agent 任务 (参与者里推入): 现有 Agent 页。 */
@Composable
fun AgentsStation(chat: ChatModel, onBack: () -> Unit) = StationFrame(TASKS_TITLE, onBack) { AgentPage(chat) }

/** 看板 (资源里推入): 现有总览的看板渲染, 进来时把当前看板切到这一个。 */
@Composable
fun BoardStation(chat: ChatModel, board: String, openGithub: () -> Unit, go: (com.hengxin.aioa.ui.Tab) -> Unit, openNeedMe: () -> Unit, onBack: () -> Unit) {
    LaunchedEffect(board) { if (chat.spaces.board != board) chat.spaces.board = board }
    StationFrame(boardTitle(board, chat.spaces.spaces, com.hengxin.aioa.ui.rememberDriveOn()), onBack) { com.hengxin.aioa.ui.OverviewPage(chat, openGithub, openNeedMe, go) }
}
