package com.hengxin.aioa.ui.bus

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.config.AppearancePrefs
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatScreen
import com.hengxin.aioa.ui.HomeSearchPage
import com.hengxin.aioa.ui.KeepState
import com.hengxin.aioa.ui.LocalPageStates
import com.hengxin.aioa.ui.MessageBanner
import com.hengxin.aioa.ui.NavDispatch
import com.hengxin.aioa.ui.SettingsModel
import com.hengxin.aioa.ui.SystemActions
import com.hengxin.aioa.ui.Tab
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace
import com.hengxin.aioa.ui.drive.DriveGate
import com.hengxin.aioa.ui.settings.MeDeps
import com.hengxin.aioa.ui.settings.MeHost
import com.hengxin.aioa.ui.settings.ROLE_OWNER
import com.hengxin.aioa.ui.settings.SettingsPage
import com.hengxin.aioa.ui.settings.WorkspaceSettingsPage

private const val SLIDE_MS = 240
private const val FADE_MS = 160
private const val SLIDE_PART = 4

/**
 * 手机外壳 (v9 #256): 一个根 (首页 + 灵动岛 dock) + 推入的页 + 盖在最上面的会话; 岛弹层至多一个 (sheet)。
 * 返回一次退一层: 弹层 → 会话 → 推入的页 → 首页 (镜头, 过滤, 工作区) → 系统 (docs/client/android/navigation.md)。
 */
@Composable
fun BusShell(chat: ChatModel, settings: () -> SettingsModel, actions: SystemActions, prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit, onNotes: () -> Unit) {
    var nav by rememberSaveable(stateSaver = BusNav.saver) { mutableStateOf(BusNav()) }
    var sheet by rememberSaveable { mutableStateOf<Island?>(null) }
    var searching by rememberSaveable { mutableStateOf(false) }
    val g = chat.groups
    val push: (BusPage) -> Unit = { p -> nav = nav.push(p) }
    val back: () -> Unit = { nav = nav.pop() }
    val context = LocalContext.current
    DriveGate.load(context)
    LaunchedEffect(chat.online) {
        if (chat.online) {
            DriveGate.warm(context)
            DriveGate.maybeProbe(context.applicationContext)
        }
    }
    // 邀请链接拉起 App: 回到总线弹加入框; GitHub 插件停用时正开着的 GitHub 页一起关掉
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) nav = nav.root() }
    LaunchedEffect(chat.github.enabled) { if (!chat.github.enabled && nav.stack.any { it.kind == BusPage.Kind.GITHUB }) nav = BusNav(nav.stack.filter { it.kind != BusPage.Kind.GITHUB }) }
    val goTab: (Tab) -> Unit = { t ->
        when (t) {
            // 会话盖在最上面, 打开群的一方已经设好 open
            Tab.CHAT -> Unit
            Tab.AGENT -> push(BusPage(BusPage.Kind.AGENTS))
            Tab.RESOURCES -> push(BusPage.Resources)
            Tab.ME -> push(BusPage.Me)
            Tab.OVERVIEW -> chat.spaces.board.let { b ->
                val cloud = chat.spaces.spaces.any { it.id == b && isCloudAgentSpace(it) }
                boardPage(b, cloud)?.let(push) ?: run { nav = nav.root() }
            }
        }
    }
    val openMe: (SettingsPage) -> Unit = { p -> push(if (p == SettingsPage.ROOT) BusPage.Me else BusPage(BusPage.Kind.ME, p.name)) }
    NavDispatch(chat, goTab, openMe)
    val needs = rememberNeeds(chat)
    val system = rememberSystemItems(chat, actions) { push(BusPage.People) }
    val pages = rememberSaveableStateHolder()
    // 自选的上传图标 (#142, img: / svg:) 按头像那套取: 内存 → 磁盘 → 下载一次
    CompositionLocalProvider(LocalPageStates provides pages, com.hengxin.aioa.kit.LocalIconImage provides { ref -> rememberIconImage(ref) }) {
        Box(Modifier.fillMaxSize()) {
            // 先登记: 推入的页与会话自己的返回 (后登记) 优先
            BackHandler(enabled = !nav.atRoot) { back() }
            val chatOpen = g.open != null || g.favoritesOpen
            if (chatOpen) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.page).safeDrawingPadding()) { ChatScreen(chat, onOpenPlugins = { g.close(); openMe(SettingsPage.PLUGINS) }) }
            } else {
                AnimatedContent(
                    targetState = nav.top,
                    transitionSpec = {
                        val dir = if (targetState != null) 1 else -1
                        (slideInHorizontally(tween(SLIDE_MS)) { it * dir / SLIDE_PART } + fadeIn(tween(SLIDE_MS))) togetherWith
                            (slideOutHorizontally(tween(SLIDE_MS)) { -it * dir / SLIDE_PART } + fadeOut(tween(FADE_MS)))
                    },
                    label = "bus",
                ) { page ->
                    if (page == null) {
                        Box(Modifier.fillMaxSize().statusBarsPadding()) {
                            KeepState("bus:root") { BusRoot(chat, needs, system, sheet, { sheet = it }, push) { searching = true } }
                        }
                    } else {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page).safeDrawingPadding()) {
                            // 推入页与首页同一张壁纸上的琉璃件 (#281)
                            CompositionLocalProvider(LocalLiuli provides true) {
                                KeepState("bus:${page.kind.name}:${page.arg}") {
                                    Page(chat, page, push, back, goTab, system, MeDeps(chat, settings, actions, prefs, setPrefs, onNotes) { push(BusPage.Resources) }) { sheet = Island.Bell }
                                }
                            }
                        }
                    }
                }
            }
            if (searching) HomeSearchPage(chat, { searching = false; g.openGroup(it) }, { k, seq -> searching = false; g.openAt(k, seq) }) { searching = false }
            com.hengxin.aioa.ui.share.ShareSheetHost()
            MessageBanner(chat) { chat.openBanner() }
        }
    }
}

/** 一页推入的内容; 每页的返回键: 页内子页自己先退, 退到页根后由 BusShell 退一层。 */
@Composable
private fun Page(chat: ChatModel, page: BusPage, push: (BusPage) -> Unit, back: () -> Unit, goTab: (Tab) -> Unit, system: List<SystemItem>, me: MeDeps, reopenBell: () -> Unit) {
    val openGithub = { push(BusPage(BusPage.Kind.GITHUB)) }
    when (page.kind) {
        BusPage.Kind.PEOPLE -> PeopleStation(chat, push, back)
        BusPage.Kind.RESOURCES -> ResourcesStation(chat, push)
        BusPage.Kind.ME -> {
            // 从别处直达某个子页 (数据源, 成员): 子页返回回来源, 不经过我的列表
            val start = page.arg.takeIf { it.isNotEmpty() }?.let { a -> SettingsPage.entries.firstOrNull { it.name == a } } ?: SettingsPage.ROOT
            MeHost(me, start, if (start != SettingsPage.ROOT) back else null, back)
        }
        BusPage.Kind.AGENTS -> AgentsStation(chat, back)
        BusPage.Kind.BOARD -> BoardStation(chat, page.arg, openGithub, goTab, back)
        BusPage.Kind.GITHUB -> GithubStation(chat, page.arg, push, back)
        BusPage.Kind.TRAY -> {
            // 全屏逐条返回回铃铛弹层
            val leave = { back(); reopenBell() }
            BackHandler { leave() }
            TrayPage(chat, leave)
        }
        BusPage.Kind.SYSTEM -> SystemPage(system, back)
        BusPage.Kind.CLOUD -> CloudStation(back)
        BusPage.Kind.PROJECT -> ProjectSettingsPage(chat, page.arg, back)
        BusPage.Kind.WORKSPACE -> {
            val context = LocalContext.current
            val owner = remember { Auth.load(context)?.role == ROLE_OWNER }
            WorkspaceSettingsPage(chat, page.arg, owner, back)
        }
    }
}

/** GitHub (资源里推入): 空是列表, "#pick" 是选仓库, "#quota" 是 Actions 额度 (#780), 其余是 owner/repo 详情; 每层是一页, 返回逐级退。 */
@Composable
private fun GithubStation(chat: ChatModel, arg: String, push: (BusPage) -> Unit, back: () -> Unit) {
    val gh = chat.github
    when {
        arg == GH_PICK -> com.hengxin.aioa.ui.GithubPickPage(gh, back)
        arg == GH_QUOTA -> com.hengxin.aioa.ui.res.GhQuotaPage(back)
        arg.isEmpty() -> com.hengxin.aioa.ui.GithubPage(gh, back, { push(BusPage(BusPage.Kind.GITHUB, it)) }, { push(BusPage(BusPage.Kind.GITHUB, GH_PICK)) }, { push(BusPage(BusPage.Kind.GITHUB, GH_QUOTA)) }) {
            chat.sources.startAdd(com.hengxin.aioa.Constants.SOURCE_GITHUB)
            push(BusPage(BusPage.Kind.ME, SettingsPage.SOURCES.name))
        }
        else -> com.hengxin.aioa.ui.GithubRepoPage(gh, arg, back)
    }
}

// GitHub 里的 "选择仓库" 页, 不会与 owner/repo 冲突
private const val GH_PICK = "#pick"
private const val GH_QUOTA = "#quota"

/** 上传图标的图片; 不是上传的或还没加载好返回 null。 */
@Composable
private fun rememberIconImage(ref: String): androidx.compose.ui.graphics.ImageBitmap? {
    val id = com.hengxin.aioa.kit.IconRef.imageId(ref) ?: return null
    val context = LocalContext.current
    val img by androidx.compose.runtime.produceState(com.hengxin.aioa.ui.chat.Avatars.cached(id), id) { value = com.hengxin.aioa.ui.chat.Avatars.load(context, id) }
    return img
}
