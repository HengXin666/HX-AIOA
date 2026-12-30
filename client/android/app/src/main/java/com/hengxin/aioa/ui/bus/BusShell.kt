package com.hengxin.aioa.ui.bus

import com.hengxin.hxui.LocalReduceMotion
import androidx.activity.compose.BackHandler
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
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.Island
import com.hengxin.hxui.KitDepth
import com.hengxin.hxui.KitPages
import com.hengxin.hxui.LocalLiuli
import com.hengxin.hxui.page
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

private const val CHAT_DEPTH = Int.MAX_VALUE
private const val CHAT_FAV = "fav"

/** 外壳里的一层: 推入页 (page, 首页为 null) 或盖在最上的会话 (chat); 同深替换 (换会话) 只交叉淡入。 */
internal data class BusLayer(val page: BusPage?, val chat: String?, override val depth: Int) : KitDepth {
    val key: String get() = chat ?: page?.let { "p:${it.kind.name}:${it.arg}" } ?: "root"
}

/**
 * 手机外壳 (v9 #256): 一个根 (首页 + 灵动岛 dock) + 推入的页 + 盖在最上面的会话; 岛弹层至多一个 (sheet)。
 * 返回一次退一层: 弹层 → 会话 → 推入的页 → 首页 (镜头, 过滤, 工作区) → 系统 (docs/client/android/navigation.md)。
 */
@Composable
fun BusShell(chat: ChatModel, settings: () -> SettingsModel, actions: SystemActions, prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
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
    val system = rememberSystemItems(chat, actions) { group, keyId -> openAgentSettings(chat, group, keyId) }
    val pages = rememberSaveableStateHolder()
    // 自选的上传图标 (#142, img: / svg:) 按头像那套取: 内存 → 磁盘 → 下载一次
    CompositionLocalProvider(LocalPageStates provides pages, com.hengxin.hxui.LocalIconImage provides { ref -> rememberIconImage(ref) }) {
        Box(Modifier.fillMaxSize()) {
            // 先登记: 推入的页与会话自己的返回 (后登记) 优先
            BackHandler(enabled = !nav.atRoot) { back() }
            // 会话盖在最上 (深度最大), 推入页按栈深, 首页为 0; 方向与时长由 kit KitPages 按深度定 (#1107)
            val layer = when {
                g.favoritesOpen -> BusLayer(null, CHAT_FAV, CHAT_DEPTH)
                g.open != null -> BusLayer(null, "g:${g.open}", CHAT_DEPTH)
                else -> BusLayer(nav.top, null, nav.stack.size)
            }
            KitPages(layer, Modifier.fillMaxSize(), label = "bus", contentKey = { it.key }) { l ->
                when {
                    l.chat != null -> Box(Modifier.fillMaxSize().background(Aioa.colors.page).safeDrawingPadding()) { ChatScreen(chat, onOpenPlugins = { g.close(); openMe(SettingsPage.PLUGINS) }) }
                    l.page == null -> Box(Modifier.fillMaxSize().statusBarsPadding()) {
                        KeepState("bus:root") { BusRoot(chat, needs, system, sheet, { sheet = it }, push) { searching = true } }
                    }
                    else -> Box(Modifier.fillMaxSize().background(Aioa.colors.page).safeDrawingPadding()) {
                        // 推入页与首页同一张壁纸上的琉璃件 (#281)
                        CompositionLocalProvider(LocalLiuli provides true) {
                            KeepState("bus:${l.page.kind.name}:${l.page.arg}") {
                                Page(chat, l.page, push, back, goTab, system, MeDeps(chat, settings, actions, prefs, setPrefs) { push(BusPage.Resources) }, { nav = nav.root(); sheet = Island.Bell }) { sheet = Island.Bell }
                            }
                        }
                    }
                }
            }
            if (searching) HomeSearchPage(chat, { searching = false; g.openGroup(it) }, { k, seq -> searching = false; g.openAt(k, seq) }) { searching = false }
            com.hengxin.aioa.ui.share.ShareSheetHost()
            // 插件界面动作回的待办详情地址 (精简列表, 重点卡, 消息下的待办, 接下来, #1311) 就地开详情抽屉
            com.hengxin.aioa.ui.todo.TodoSheetHost(chat.spaces, chat.views) { ch, seq -> chat.groups.openAt(ch, seq) }
            MessageBanner(chat) { chat.openBanner() }
        }
    }
}

/** 一页推入的内容; 每页的返回键: 页内子页自己先退, 退到页根后由 BusShell 退一层。 */
@Composable
// toBell: 回首页并打开铃铛 (需要我的唯一入口, #2426)
private fun Page(chat: ChatModel, page: BusPage, push: (BusPage) -> Unit, back: () -> Unit, goTab: (Tab) -> Unit, system: List<SystemItem>, me: MeDeps, toBell: () -> Unit, reopenBell: () -> Unit) {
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
        BusPage.Kind.BOARD -> BoardStation(chat, page.arg, openGithub, goTab, toBell, back)
        BusPage.Kind.GITHUB -> GithubStation(chat, page.arg, push, back)
        BusPage.Kind.TRAY -> {
            // 全屏逐条返回回铃铛弹层
            val leave = { back(); reopenBell() }
            BackHandler { leave() }
            TrayPage(chat, leave)
        }
        BusPage.Kind.SYSTEM -> SystemPage(system, back)
        BusPage.Kind.CLOUD -> CloudStation(chat, back)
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
    val id = com.hengxin.hxui.IconRef.imageId(ref) ?: return null
    val context = LocalContext.current
    val img by androidx.compose.runtime.produceState(com.hengxin.aioa.ui.chat.Avatars.cached(id), id) { value = com.hengxin.aioa.ui.chat.Avatars.load(context, id) }
    return img
}
