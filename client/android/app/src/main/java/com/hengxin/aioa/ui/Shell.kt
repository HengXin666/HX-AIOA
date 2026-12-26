package com.hengxin.aioa.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.AppearancePrefs
import com.hengxin.aioa.ui.settings.MeDeps
import com.hengxin.aioa.ui.settings.MeHost
import com.hengxin.aioa.ui.settings.SettingsPage
import com.hengxin.hxui.AioaColors
import com.hengxin.hxui.AppScaffold
import com.hengxin.hxui.NavItem

enum class Tab(val label: String, val icon: String) {
    OVERVIEW("总览", "layout-dashboard"),
    CHAT("消息", "message-square"),
    // 与电脑端左侧栏同名 (#206): Agent 页只放 agent harness 任务, hxoa 挪到资源页
    AGENT("Agent", Constants.ICON_ACTIVITY),
    // 资源页: 主机, CF 额度, GitHub, 网盘, hxoa (与电脑端 "资源" 一致)
    RESOURCES("资源", "server"),
    ME("我的", "user"),
}

// GitHub 叠层里的 "选择仓库" 页, 不会与 owner/repo 冲突
private const val GH_PICK = "#pick"
// GitHub 里的 Actions 额度子页 (#780)
private const val GH_QUOTA = "#quota"
// 手机宽度上限, 与组件库 Adaptive 的 Compact 一致
private val COMPACT_MAX = 600.dp

private val NAV = Tab.entries.map { NavItem(it.name, it.label, it.icon) }

/**
 * 主界面: 手机是布局 v2 的总线根 + 总线台 (bus/BusShell.kt); 平板 (最短边 >= 600dp) 暂时仍是左侧导航 (S17 另做)。
 * 平板返回键先退子页, 再回跳过来的那一栏 (没有就回总览), 最后退出。
 */
@Composable
fun Shell(chat: ChatModel, settings: () -> SettingsModel, actions: SystemActions, prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    // 按最短边判断, 手机横屏仍是总线外壳, 转屏不换整套导航 (#139)
    if (androidx.compose.ui.platform.LocalConfiguration.current.smallestScreenWidthDp < COMPACT_MAX.value) {
        com.hengxin.aioa.ui.bus.BusShell(chat, settings, actions, prefs, setPrefs)
        return
    }
    TabletShell(chat, settings, actions, prefs, setPrefs)
}

@Composable
private fun TabletShell(chat: ChatModel, settings: () -> SettingsModel, actions: SystemActions, prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    // 当前栏与跨栏跳转的返回路径, 规则见 TabNav; 改栏只走 nav.select / go / back
    var nav by rememberSaveable(stateSaver = TabNav.saver) { mutableStateOf(TabNav()) }
    val tab = nav.tab
    // 邀请链接拉起 App: 切到消息页弹出加入框
    androidx.compose.runtime.LaunchedEffect(chat.groups.pendingInvite) { if (chat.groups.pendingInvite != null) nav = nav.go(Tab.CHAT) }
    // 从 GitHub 空状态跳来时直接进数据源页
    var meStart by rememberSaveable { mutableStateOf(SettingsPage.ROOT) }
    // 从 GitHub 页跳进 "我的" 子页时为 true; 子页返回时回到来源栏并重新叠上 GitHub 页, 而不是 "我的" 列表
    var meFromGithub by rememberSaveable { mutableStateOf(false) }
    // GitHub 页叠在当前栏之上: null 不显示, 空串是列表, owner/repo 是详情; 返回逐级回到打开它的那一栏
    var github by rememberSaveable { mutableStateOf<String?>(null) }
    val openGithub = { github = "" }
    // GitHub 插件被停用: 正开着的 GitHub 页一起关掉
    androidx.compose.runtime.LaunchedEffect(chat.github.enabled) { if (!chat.github.enabled) github = null }
    // 工作台里点待办: 跳到消息栏的原消息
    androidx.compose.runtime.LaunchedEffect(chat.groups.focusTick) { if (chat.groups.focusTick > 0) { github = null; nav = nav.go(Tab.CHAT) } }
    BackHandler(enabled = nav.canBack) { nav = nav.back() }
    // 提醒直达 (通知, 气泡 "打开", 深链) 的跳转目标
    NavDispatch(chat, { t -> github = null; nav = nav.go(t) }) { p -> github = null; meFromGithub = false; meStart = p; nav = nav.go(Tab.ME) }
    // 当前看板进程重建后还在 (#139): 看板状态在 ViewModel 里, 进程被回收会丢, 这里存一份
    var savedBoard by rememberSaveable { mutableStateOf(chat.spaces.board) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        if (chat.spaces.board != savedBoard) chat.spaces.board = savedBoard
        androidx.compose.runtime.snapshotFlow { chat.spaces.board }.collect { savedBoard = it }
    }
    val pages = androidx.compose.runtime.saveable.rememberSaveableStateHolder()
    androidx.compose.runtime.CompositionLocalProvider(LocalPageStates provides pages) {
    Box {
        val select: (Tab) -> Unit = { t -> github = null; meStart = SettingsPage.ROOT; meFromGithub = false; nav = nav.select(t) }
        val page: @Composable () -> Unit = {
            val gh = github
            if (gh != null) KeepState("gh:$gh") {
                if (gh == GH_PICK) {
                    GithubPickPage(chat.github) { github = "" }
                } else if (gh == GH_QUOTA) {
                    com.hengxin.aioa.ui.res.GhQuotaPage { github = "" }
                } else if (gh.isEmpty()) {
                    GithubPage(chat.github, { github = null }, { github = it }, { github = GH_PICK }, { github = GH_QUOTA }) {
                        github = null
                        chat.sources.startAdd(Constants.SOURCE_GITHUB)
                        meFromGithub = true
                        meStart = SettingsPage.SOURCES
                        nav = nav.go(Tab.ME)
                    }
                } else GithubRepoPage(chat.github, gh) { github = "" }
            }
            if (gh == null) {
            KeepState("tab:${tab.name}") {
            when (tab) {
                Tab.OVERVIEW -> OverviewPage(chat, openGithub) { nav = nav.go(it) }
                Tab.CHAT -> ChatScreen(chat, onOpenPlugins = { chat.groups.close(); meStart = SettingsPage.PLUGINS; nav = nav.go(Tab.ME) })
                Tab.AGENT -> AgentPage(chat)
                Tab.RESOURCES -> MetricsPage(chat)
                // "我的" 的子页自己处理返回键, 逐级回到列表
                Tab.ME -> MeHost(MeDeps(chat, settings, actions, prefs, setPrefs) { nav = nav.go(Tab.RESOURCES) }, meStart, if (meFromGithub) {
                    {
                        meFromGithub = false
                        meStart = SettingsPage.ROOT
                        nav = nav.back()
                        github = ""
                    }
                } else null)
            }
            }
            }
        }
        BoxWithConstraints(Modifier.safeDrawingPadding()) {
            // 宽屏的看板返回: 在服务器 / 插件看板按返回先回日常, 不直接退出 App (#139)
            BackHandler(enabled = tab == Tab.OVERVIEW && github == null && chat.spaces.board != BOARD_DAILY) { chat.spaces.board = BOARD_DAILY }
            AppScaffold(NAV, tab.name, { key -> select(Tab.valueOf(key)) }) { page() }
        }
        // 内核共享面板 (#204): 任何地方请求打开都弹在这里
        com.hengxin.aioa.ui.share.ShareSheetHost()
        // 插件界面动作回的待办详情地址 (精简列表, 重点卡, 消息下的待办, 接下来, #1311) 就地开详情抽屉
        com.hengxin.aioa.ui.todo.TodoSheetHost(chat.spaces, chat.views) { ch, seq -> chat.groups.openAt(ch, seq) }
        MessageBanner(chat) {
            github = null
            nav = nav.go(Tab.CHAT)
            chat.openBanner()
        }
    }
    }
}
