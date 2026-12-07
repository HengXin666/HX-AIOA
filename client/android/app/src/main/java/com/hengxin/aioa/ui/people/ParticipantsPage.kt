package com.hengxin.aioa.ui.people

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PAGE_MAX
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.SourceItem
import com.hengxin.aioa.ui.SourcesPage
import com.hengxin.aioa.ui.SourcesScreen
import com.hengxin.aioa.Constants
import com.hengxin.aioa.ui.bus.CLOUD_TITLE
import com.hengxin.aioa.ui.bus.hasCloudSpace
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.PersonFace

private const val TITLE = "参与者"
const val TASKS_TITLE = "Agent 任务"
private val SEG_PAD = 8.dp

/**
 * S13 参与者站: 人 · Agent · 来源 一个名录, 分段贴底 (拇指区); 右上 ⌕ 过滤, + 按当前分段 (邀请人 / 接入 Agent / 加来源)。
 * 点 Agent / 来源推入本页内的详情 (L3), 返回逐级退; 人点开是单聊, Agent 设置与邀请由外壳接 (openAgent / onInvite / onAddAgent)。
 */
@Composable
fun ParticipantsPage(
    chat: ChatModel,
    onBack: () -> Unit,
    openChat: (String) -> Unit,
    openAgent: (group: String, keyId: String) -> Unit,
    onInvite: () -> Unit,
    onAddAgent: () -> Unit,
    initial: Segment = Segment.AGENTS,
    // Agent 分段顶上的两行入口 (总线外壳给; 平板有自己的一级页, 不给就不显示)
    onTasks: (() -> Unit)? = null,
    onCloud: (() -> Unit)? = null,
) {
    val sources = chat.sources
    val metas = chat.groups.directory.metas
    var seg by rememberSaveable { mutableStateOf(initial) }
    var query by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    var agentKey by rememberSaveable { mutableStateOf<String?>(null) }
    var sourceId by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { sources.refresh() }

    val agent = agentKey?.let { k -> agentsOf(metas).firstOrNull { it.agent.keyId == k } }
    val source = sourceId?.let { id -> sources.items.firstOrNull { it.id == id } }
    when {
        agent != null -> {
            BackHandler { agentKey = null }
            AgentDetail(agent, metas, { agentKey = null }) { openAgent(agent.group, agent.agent.keyId) }
            return
        }
        source != null -> {
            BackHandler { sourceId = null }
            SourceDetail(sources, source) { sourceId = null }
            return
        }
        sources.screen != SourcesScreen.LIST -> {
            // 加来源 = S15 接入流程, 返回键由 SourcesPage 逐级退
            Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { SourcesPage(sources) { sources.back() } }
            return
        }
    }
    BackHandler(enabled = searching) { searching = false; query = "" }

    val people = peopleOf(metas).filter { matches(query, it) { p -> p.name } }
    val agents = agentsOf(metas).filter { matches(query, it) { a -> a.agent.name + a.groupTitle } }
    val items = sources.items.toList().filter { matches(query, it) { s -> s.name + s.subject.orEmpty() } }
    Column(Modifier.fillMaxSize().background(Aioa.colors.page).imePadding()) {
        PageBar(TITLE, onBack, actions = {
            TopBarRound("search", searching) { searching = !searching; if (!searching) query = "" }
            TopBarRound("plus", false, "添加") {
                when (seg) {
                    Segment.PEOPLE -> onInvite()
                    Segment.AGENTS -> onAddAgent()
                    Segment.SOURCES -> sources.startAdd()
                }
            }
        })
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = PAGE_MAX).fillMaxWidth().verticalScroll(rememberScrollState())
                    .padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 4.dp, bottom = PAGE_MARGIN),
                verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
            ) {
                if (searching) Field(query, { query = it }, Modifier.fillMaxWidth(), placeholder = "按名字过滤")
                when (seg) {
                    Segment.PEOPLE -> People(people, openChat, onInvite)
                    Segment.AGENTS -> {
                        if (query.isEmpty()) AgentEntries(chat, onTasks, onCloud)
                        Agents(agents) { agentKey = it }
                    }
                    Segment.SOURCES -> Sources(items, sources.loaded, { sources.typeOf(it)?.name }, { sourceId = it }) { sources.startAdd() }
                }
            }
        }
        val tabs = listOf(
            TabItem(Segment.PEOPLE.name, Segment.PEOPLE.label, badge = people.size),
            TabItem(Segment.AGENTS.name, Segment.AGENTS.label, badge = agents.size),
            TabItem(Segment.SOURCES.name, Segment.SOURCES.label, badge = items.size),
        )
        Tabs(tabs, seg.name, { seg = Segment.valueOf(it) }, Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = PAGE_MARGIN, vertical = SEG_PAD))
    }
}

@Composable
private fun ColumnScope.People(list: List<PersonEntry>, open: (String) -> Unit, invite: () -> Unit) {
    if (list.isEmpty()) return Empty("还没有单聊的人", "邀请人", invite)
    MetaGroup {
        list.forEach { p ->
            MetaRow(p.name, "单聊$SEP${ago(p.updated)}", lead = { p.peer?.let { PersonFace(it, p.name, META_LEAD, avatar = p.avatar) } ?: GroupAvatar(p.channel, null, META_LEAD) }, end = { MetaChevron() }, onClick = { open(p.channel) })
        }
    }
}

@Composable
private fun ColumnScope.Agents(list: List<AgentEntry>, open: (String) -> Unit) {
    if (list.isEmpty()) return Empty("还没有接入 Agent, 右上 + 接入第一个", null) {}
    MetaGroup {
        list.forEach { e ->
            val (state, tone) = agentState(e.agent)
            MetaRow(
                e.agent.name, agentMeta(e.agent), value = e.groupTitle, status = state, valueColor = Aioa.colors.textSecondary,
                statusColor = toneColor(tone), lead = { AgentFace(e.agent.name, e.agent.keyId) }, onClick = { open(e.agent.keyId) },
            )
        }
    }
}

/** Agent 分段顶上: "Agent 任务" (任务与待回答) 与 "云 Agent" (有云 Agent 网关空间时), 都推入整页。 */
@Composable
private fun AgentEntries(chat: ChatModel, onTasks: (() -> Unit)?, onCloud: (() -> Unit)?) {
    val cloud = onCloud?.takeIf { hasCloudSpace(chat.spaces.spaces) }
    if (onTasks == null && cloud == null) return
    val running = chat.feed.tasks.values.count { it.state == Constants.TASK_RUNNING }
    MetaGroup {
        onTasks?.let { MetaRow(TASKS_TITLE, if (running > 0) "$running 个运行中" else "任务, 定时与待回答", lead = { GlassGlyph("list-checks") }, end = { MetaChevron() }, onClick = it) }
        cloud?.let { MetaRow(CLOUD_TITLE, "云端账号与对话", lead = { com.hengxin.aioa.kit.KitAvatar(CLOUD_TITLE, META_LEAD, com.hengxin.aioa.kit.Face.Other()) }, end = { MetaChevron() }, onClick = it) }
    }
}

@Composable
private fun ColumnScope.Sources(list: List<SourceItem>, loaded: Boolean, typeName: (SourceItem) -> String?, open: (String) -> Unit, add: () -> Unit) {
    if (list.isEmpty()) return Empty(if (loaded) "总线还没有来源" else "加载中", if (loaded) "接入第一个来源" else null, add)
    MetaGroup {
        list.forEach { s ->
            MetaRow(s.name, sourceMeta(s, typeName(s)), lead = { GlassGlyph(s.icon ?: s.type) }, end = { MetaChevron() }, onClick = { open(s.id) })
        }
    }
}

/** 空: 一句话 + 一个动作, 不画插图 (S16)。 */
@Composable
private fun Empty(text: String, action: String?, run: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        KitQuiet(text)
        action?.let { HxButton(it, run, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) }
    }
}

/** Agent 头像: 认得出品牌画品牌, 否则中性人形 (#256 #462, KitAvatar)。 */
@Composable
internal fun AgentFace(name: String, key: String, size: Dp = META_LEAD) {
    val brand = brandOf(name, key)
    com.hengxin.aioa.kit.KitAvatar(key, size, com.hengxin.aioa.kit.Face.Agent(brandOf(name, key)))
}

@Composable
fun toneColor(t: AgentTone): Color = when (t) {
    AgentTone.OK -> Aioa.colors.success
    AgentTone.WARN -> Aioa.colors.warning
    AgentTone.IDLE -> Aioa.colors.textSecondary
}
