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
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.people.ParticipantsPage
import com.hengxin.aioa.ui.boardSpaces
import com.hengxin.aioa.ui.boardTitle
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.drive.DriveGate
import com.hengxin.aioa.ui.settings.SettingsPage

const val PEOPLE_TITLE = "参与者"
const val RESOURCES_TITLE = "资源"
const val ME_TITLE = "我"
private const val AGENTS_TITLE = "Agent 任务"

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
 * 参与者站 (S13, ui/people): 人点开是单聊, Agent 设置进它所在群的群设置; 邀请人进我 → 成员, 接入 Agent 进我 → 接入。
 */
@Composable
fun PeopleStation(chat: ChatModel, open: (BusPage) -> Unit, onBack: () -> Unit) {
    val g = chat.groups
    ParticipantsPage(
        chat, onBack,
        openChat = { g.openGroup(it) },
        openAgent = { group, keyId ->
            g.openGroup(group)
            g.settingsAgent = keyId
            g.page = ChatPage.SETTINGS
        },
        onInvite = { open(BusPage(BusPage.Kind.ME, SettingsPage.MEMBERS.name)) },
        onAddAgent = { open(BusPage(BusPage.Kind.ME, SettingsPage.INTEGRATIONS.name)) },
    )
}

/** 资源站 (S12, ui/res): 资源页自己画站根, 分区芯片与子页 (主机, 网盘, CF, GitHub, 空间), 子页返回自己退。 */
@Composable
fun ResourcesStation(chat: ChatModel) = MetricsPage(chat)

/** Agent 任务 (参与者里推入): 现有 Agent 页。 */
@Composable
fun AgentsStation(chat: ChatModel, onBack: () -> Unit) = StationFrame(AGENTS_TITLE, onBack) { AgentPage(chat) }

/** 看板 (资源里推入): 现有总览的看板渲染, 进来时把当前看板切到这一个。 */
@Composable
fun BoardStation(chat: ChatModel, board: String, openGithub: () -> Unit, go: (com.hengxin.aioa.ui.Tab) -> Unit, onBack: () -> Unit) {
    LaunchedEffect(board) { if (chat.spaces.board != board) chat.spaces.board = board }
    StationFrame(boardTitle(board, chat.spaces.spaces, DriveGate.on == true), onBack) { com.hengxin.aioa.ui.OverviewPage(chat, openGithub, go) }
}
