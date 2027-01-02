package com.hengxin.aioa.ui.res

import com.hengxin.aioa.kit.StillData
import com.hengxin.hxui.KitChips
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Glyph
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.PAGE_MARGIN
import com.hengxin.hxui.PAGE_MAX
import com.hengxin.hxui.SECTION_FIRST
import com.hengxin.hxui.SECTION_TOP
import com.hengxin.hxui.PageBar
import com.hengxin.hxui.PageFrame
import com.hengxin.hxui.page
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text
import com.hengxin.hxui.enter
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.hostLinkOf
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.HOST_MAIL_SPACE
import com.hengxin.aioa.ui.HOST_RES_DOCKER
import com.hengxin.aioa.ui.HOST_RES_DRIVE
import com.hengxin.aioa.ui.HOST_RES_GH
import com.hengxin.aioa.ui.HOST_RES_HOSTS
import com.hengxin.aioa.ui.HOST_RES_TERM
import com.hengxin.aioa.ui.rememberResHosts
import com.hengxin.aioa.ui.GithubPage
import com.hengxin.aioa.ui.GithubPickPage
import com.hengxin.aioa.ui.GithubRepoPage
import com.hengxin.aioa.ui.LocalShellBar
import com.hengxin.hxui.KitMenuItem
import com.hengxin.aioa.ui.SpacesSection
import com.hengxin.aioa.ui.drive.DriveGate
import com.hengxin.aioa.ui.drive.DrivePage
import com.hengxin.aioa.ui.BOARD_DAILY
import com.hengxin.aioa.ui.BOARD_SERVERS
import com.hengxin.aioa.ui.SpaceManageSheet
import com.hengxin.aioa.ui.chat.MailSpace
import com.hengxin.aioa.ui.cloudagent.CloudAgentBoard
import com.hengxin.aioa.ui.hostPageOf
import com.hengxin.aioa.ui.rememberAllMounts
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace
import com.hengxin.aioa.ui.pluginSpaces
import com.hengxin.aioa.ui.settings.CfUsagePage
import kotlinx.coroutines.launch

/** 资源站要外面 (MetricsPage) 做的事: 终端票据, 对话框与 Docker 整页都还在那边。 */
class ResActions(
    val addHost: () -> Unit,
    val openTerm: (String) -> Unit,
    val openDocker: () -> Unit,
    val hostMenu: (HostCard) -> List<KitMenuItem>,
    val updateHost: (String) -> Unit,
    val deleteHost: (String) -> Unit,
    val setAuto: (String, Boolean) -> Unit,
    val addSource: () -> Unit = {},
    // 一键更新全部探针 (#488), 只给主账号
    val probeUpdate: ProbeUpdateActions? = null,
)

/**
 * 资源站推到外壳的入口 (手机总线外壳给, 平板有总览一级页, 不给就不显示): 云 Agent 整页, 总览看板 (日常 / 服务器), GitHub 里的加来源。
 */
class ResNav(val openCloud: (() -> Unit)? = null, val openBoard: ((String) -> Unit)? = null, val addSource: () -> Unit = {})

/**
 * 外面要资源站切到某个子页 (提醒直达 NavTarget.Res, 路径同 Web #/res/<段...>): 主机详情 hosts/<探针名>[/<cpu|mem|disk|temp>] 打开并定位那张走势,
 * cf / drive / github 打开对应子页, 其它回站根; 资源站组合时接走。
 */
object ResJump {
    var want by mutableStateOf<List<String>?>(null)
        private set

    fun open(path: List<String>) { want = path }

    internal fun take(): List<String>? = want.also { want = null }
}

/** 资源页路径 -> 资源站子页的 route */
internal fun routeOf(path: List<String>): String {
    hostLinkOf(path)?.let { return hostRoute(it.subject, it.focus) }
    return when (path.firstOrNull()) {
        "cf" -> R_CF
        "drive" -> R_DRIVE
        "github" -> R_GH
        else -> ""
    }
}

/** 主机详情的 route: host:<探针名>[/<要定位的走势>] (探针名是一段路径, 不含 /) */
internal fun hostRoute(subject: String, focus: AlertField? = null) = R_HOST + subject + (focus?.let { "/${it.key}" } ?: "")

// GitHub 里的 Actions 额度子页 (#780, 返回回 GitHub 页)
private const val R_GH_QUOTA = "gh#quota"

private enum class Part(val label: String) { PINNED("钉住"), HOSTS("主机"), STORAGE("存储"), CODE("代码"), BOARDS("总览"), SPACES("空间") }

/**
 * 资源站 (S12, layouts-v2-screens-2.md): 钉住的工具, 主机砖, 存储 (网盘, CF 额度数据卡), 代码, 空间; 底部分区芯片点了滚到分区。
 * 子页 (主机详情, CF 额度, 网盘, GitHub, 空间) 在这里切, 返回键逐级退回站根。
 */
@Composable
fun ResourceStation(chat: ChatModel, act: ResActions, nav: ResNav = ResNav()) {
    var route by rememberSaveable { mutableStateOf("") }
    val back: () -> Unit = { route = parentOf(route) }
    BackHandler(enabled = route.isNotEmpty(), onBack = back)
    val pins = rememberPins(LocalContext.current)
    val jump = ResJump.want
    LaunchedEffect(jump) { ResJump.take()?.let { route = routeOf(it) } }
    when {
        route.startsWith(R_HOST) -> {
            val (subject, field) = route.removePrefix(R_HOST).split('/', limit = 2).let { it[0] to AlertField.of(it.getOrNull(1)) }
            val h = chat.metrics.hosts.firstOrNull { it.subject == subject }
            // 提醒点进来时主机列表可能还没到: 等列表到了再判断有没有这台
            if (h == null) { if (chat.metrics.hosts.isNotEmpty()) LaunchedEffect(Unit) { route = "" } }
            else StillData(page = true) { ResHostPage(chat, h, act, pins, back, field) }
        }
        route == R_CF -> CfUsagePage(back)
        route == R_GH_QUOTA -> StillData(page = true) { GhQuotaPage(back) }
        route == R_DRIVE -> Column(Modifier.fillMaxSize().background(Aioa.colors.page)) {
            PageBar(TXT_DRIVE, back)
            DrivePage(chat, Modifier.weight(1f))
        }
        route == R_GH_PICK -> GithubPickPage(chat.github, back)
        route.startsWith(R_GH_REPO) -> StillData(page = true) { GithubRepoPage(chat.github, route.removePrefix(R_GH_REPO), back) }
        route == R_GH -> StillData(page = true) { GithubPage(chat.github, back, { route = R_GH_REPO + it }, { route = R_GH_PICK }, { route = R_GH_QUOTA }) { route = ""; act.addSource() } }
        route.startsWith(R_SPACE) -> SpacePage(chat, route.removePrefix(R_SPACE), back)
        // 站根是数据总览 (主机墙, 额度, GitHub): 静皮 (切点 ui.data.skin); 网盘与插件空间不是数据面, 照用户主题
        else -> StillData(page = true) { StationRoot(chat, act, pins, nav) { route = it } }
    }
}

/** 子页返回到哪: GitHub 仓库, 选仓库与额度回 GitHub 列表, 其余回站根。 */
internal fun parentOf(route: String): String = when {
    route.startsWith(R_GH_REPO) || route == R_GH_PICK || route == R_GH_QUOTA -> R_GH
    else -> ""
}

@Composable
private fun StationRoot(chat: ChatModel, act: ResActions, pins: ResPins, nav: ResNav, go: (String) -> Unit) {
    val c = Aioa.colors
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val at = remember { mutableStateMapOf<Part, Int>() }
    val hosts = chat.metrics.hosts
    // 各段跟着插件 res.nav 挂载走 (#1359): 主机 / 终端 / Docker 归主机插件, 网盘归网盘插件, GitHub 归 GitHub 插件; CF 额度宿主自己画
    val res = rememberResHosts()
    val tools = pinnedTools(pins, hosts).filter { (if (it.key == PIN_DOCKER) HOST_RES_DOCKER else HOST_RES_TERM) in res }
    val spaces = pluginSpaces(chat.spaces.spaces)
    val gh = chat.github
    var managing by rememberSaveable { mutableStateOf(false) }
    if (managing) SpaceManageSheet(chat.spaces, 0) { managing = false }
    fun mark(p: Part) = Modifier.onGloballyPositioned { at[p] = it.positionInParent().y.toInt() }
    Box(Modifier.fillMaxSize()) {
        // 平板与横屏限宽居中 (与 PageFrame 同一个 PAGE_MAX), 砖网格再按这个宽度排列数
        Column(
            Modifier.align(Alignment.TopCenter).widthIn(max = PAGE_MAX).fillMaxSize().verticalScroll(scroll).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp, bottom = CHIPS_PAD),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (!LocalShellBar.current) Text(TXT_TITLE, c.text, TITLE_SP, Modifier.padding(top = 8.dp), weight = FontWeight.SemiBold)
            if (tools.isNotEmpty()) Column(mark(Part.PINNED).enter(0)) {
                SectionTitle(Part.PINNED.label, top = SECTION_FIRST)
                PinnedRow(tools, onOpen = { t -> if (t.key == PIN_DOCKER) act.openDocker() else act.openTerm(t.key.removePrefix(PIN_TERM)) }, onUnpin = { pins.toggle(it.key, hosts) })
            }
            if (HOST_RES_HOSTS in res) Column(mark(Part.HOSTS).enter(1)) {
                SectionTitle("${Part.HOSTS.label} · ${hosts.size} 台", action = TXT_ADD, onAction = act.addHost, top = if (tools.isEmpty()) SECTION_FIRST else SECTION_TOP)
                act.probeUpdate?.let { ProbeUpdateBar(chat.metrics, it, Modifier.padding(bottom = 8.dp)) }
                if (hosts.isEmpty()) KitRowGroup { KitRow(TXT_ADD_HOST, TXT_ADD_HOST_SUB, lead = { GlassGlyph("server") }, end = { Go() }, onClick = act.addHost) }
                else HostWall(chat.metrics, hosts, act.hostMenu) { s, f -> go(hostRoute(s, f)) }
                LegacyProbes(chat.metrics, hosts)
            }
            Column(mark(Part.STORAGE).enter(2), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SectionTitle(Part.STORAGE.label)
                if (DriveGate.on == true && HOST_RES_DRIVE in res) KitRowGroup { KitRow(TXT_DRIVE, driveSub(), lead = { GlassGlyph("hard-drive") }, end = { Go() }, onClick = { go(R_DRIVE) }) }
                CfCards { go(R_CF) }
            }
            if (HOST_RES_GH in res) Column(mark(Part.CODE).enter(3)) {
                SectionTitle(Part.CODE.label)
                KitRowGroup {
                    val sub = if (gh.repos.isEmpty()) "还没关注仓库" else "${gh.repos.size} 个仓库 · ${gh.openPrs} PR 待看 · ${gh.openIssues} issue"
                    KitRow("GitHub", sub, lead = { GlassGlyph("github") }, end = { Go() }, onClick = { go(R_GH) })
                }
            }
            nav.openBoard?.let { open -> Column(mark(Part.BOARDS).enter(4)) { Boards(open) } }
            // 有空间 (含隐藏的) 就显示: "管理" 打开空间管理 (显示 / 隐藏, 排序, 图标); 云 Agent 网关空间推入云 Agent 整页
            if (chat.spaces.spaces.isNotEmpty()) Column(mark(Part.SPACES).enter(5)) {
                SectionTitle(Part.SPACES.label, count = spaces.size, action = TXT_MANAGE, onAction = { managing = true })
                SpaceTiles(spaces) { id ->
                    val cloud = nav.openCloud?.takeIf { chat.spaces.spaces.any { it.id == id && isCloudAgentSpace(it) } }
                    if (cloud != null) cloud() else go(R_SPACE + id)
                }
            }
        }
        val parts = Part.entries.filter { it in at }
        if (parts.size > 1) {
            val cur = parts.lastOrNull { (at[it] ?: 0) <= scroll.value + CHIP_SLACK } ?: parts.first()
            KitChips(parts, { it == cur }, { it.label }, { p -> scope.launch { scroll.animateScrollTo(at[p] ?: 0) } }, Modifier.align(Alignment.BottomCenter).widthIn(max = PAGE_MAX).fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
        }
    }
}

private fun driveSub(): String = when {
    DriveGate.readOnly -> "只读 · ${DriveGate.scope ?: DriveGate.root}"
    DriveGate.scope != null -> "共享给你的 ${DriveGate.scope}"
    else -> "文件, 传输与预览"
}

/** 总览的分页 (#2426 起 "看板" 只指任务看板): 日常 (需要我, 正在发生, 值得一看) 与服务器, 推入总览页。 */
@Composable
private fun Boards(open: (String) -> Unit) {
    SectionTitle(Part.BOARDS.label)
    KitRowGroup {
        KitRow("日常", "需要我, 正在发生, 值得一看", lead = { GlassGlyph("layout-dashboard") }, end = { Go() }, onClick = { open(BOARD_DAILY) })
        KitRow("服务器", "设备与 CF 额度一览", lead = { GlassGlyph("chart-column") }, end = { Go() }, onClick = { open(BOARD_SERVERS) })
    }
}

/** 行尾箭头: 点进去是一页。 */
@Composable
internal fun Go() = Icon("chevron-right", Aioa.colors.textSecondary, 16.dp)

/** 空间子页: 云 Agent 空间整页, 其余是面板列 (待办空间同样是面板列, 精简列表由待办插件出, #1311)。 */
@Composable
private fun SpacePage(chat: ChatModel, id: String, back: () -> Unit) {
    val s = chat.spaces.spaces.firstOrNull { it.id == id }
    if (s == null) {
        LaunchedEffect(Unit) { back() }
        return
    }
    // 云 Agent 网关空间 (平板, 或没有外壳入口时): 整页就是云 Agent, 它自己管列表 / 对话的滚动和返回
    if (isCloudAgentSpace(s)) return PageFrame(s.title, back, scroll = false) { CloudAgentBoard(Modifier.weight(1f), presence = chat.groups.presence) }
    if (hostPageOf(s, rememberAllMounts()) == HOST_MAIL_SPACE) return PageFrame(s.title, back, scroll = false) { MailSpace(chat.groups, Modifier.weight(1f)) }
    com.hengxin.aioa.ui.pview.PvRefreshBox(chat.views) { PageFrame(s.title, back) { SpacesSection(chat, s.id) } }
}
