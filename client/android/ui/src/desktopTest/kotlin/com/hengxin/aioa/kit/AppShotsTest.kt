package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 手机 412x915 dp, 2 倍出图, 动画走完再截
private const val W = 412
private const val H = 915
private const val NARROW_W = 360
private const val WIDE_W = 720
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
// 动效帧: 每 40ms 一帧, 出到 app/motion/<名字>/
private const val MOTION_STEP_MS = 40L
private const val MOTION_OUT = "$OUT/motion"
private const val CHAT_SEND_MS = 720L
private const val CHAT_ACK_MS = 360L
// 同 App 壁纸默认压暗 35%
private const val WALL_DIM = 0.35f

/**
 * v9 首页 (#256) 的场景, 同 App 默认 (#1107): 只有深色, HX-UI-KT 靛蓝皮, 不铺壁纸; 内部页截图也用它。
 * warm: 用户自己选了一张差异很大的暖色亮壁纸, 看实色皮压在壁纸上的琉璃控件是否跟着背景变 (#399 验收)。
 */
internal fun appLiuliScene(warm: Boolean = false, page: @Composable () -> Unit): ImageComposeScene {
    val wall = if (warm) warmWallpaper((W * SCALE).toInt(), (H * SCALE).toInt()) else null
    val palette = wall?.let { liuliPalette(liuliSource(it)) }
    return ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
        CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
            AioaTheme(Appearance(dark = true, radius = AIOA_RADIUS, liuli = palette, kt = HxKtSkin.Indigo)) {
                WallpaperHost(wall?.let { Wallpaper(it, WALL_DIM, 0.dp) }) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
            }
        }
    }
}

/**
 * App 主要页面截图 (#230 视觉基线): 假数据, 亮暗两套, 手机宽度。
 * App 页面绑着 ChatModel (AndroidViewModel), 桌面上起不来, 这里用同一批 kit 件按页面代码的排法复刻 (AppPages*.kt),
 * 用来看令牌与主题改动在整页上的效果; 页面结构改了要同步这里。
 */
class AppShotsTest {
    private fun shot(name: String, width: Int = W, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((width * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark, radius = AIOA_RADIUS, kt = HxKtSkin.Indigo)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    private fun liuliScene(page: @Composable () -> Unit): ImageComposeScene = appLiuliScene(page = page)

    private fun ImageComposeScene.settle(from: Long = 0L): Long {
        var t = from
        while (t < from + SETTLE_MS) { render(t * 1_000_000); t += FRAME_MS }
        return from + SETTLE_MS
    }

    private fun ImageComposeScene.save(file: File, at: Long) = file.writeBytes(render(at * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)

    private fun liuliShot(name: String, warm: Boolean = false, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val scene = appLiuliScene(warm, page)
        scene.save(File(out, "$name-dark.png"), scene.settle())
        scene.close()
    }

    /** 推入页 (#281): 与首页同一张壁纸, 同 App BusShell 给推入页的 LocalLiuli。 */
    private fun stationShot(name: String, page: @Composable () -> Unit) = liuliShot(name) { CompositionLocalProvider(LocalLiuli provides true) { page() } }

    /** 动效帧: 先停在 before, 改成 after (同一帧里), 然后每 40ms 截一帧, 截 ms 毫秒。 */
    private fun motion(name: String, before: HomeState, after: HomeState, ms: Long) {
        val out = File(MOTION_OUT, name).apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val state: MutableState<HomeState> = mutableStateOf(before)
        val scene = liuliScene { HomePage(state.value) }
        val start = scene.settle()
        Snapshot.withMutableSnapshot { state.value = after }
        var t = 0L
        while (t <= ms) {
            scene.save(File(out, "%03d.png".format(t)), start + t)
            t += MOTION_STEP_MS
        }
        scene.close()
    }

    /** 动效帧, 不先停稳: 从第 0 毫秒起每 40ms 截一帧 (首次进入的错峰)。 */
    private fun entry(name: String, ms: Long, page: @Composable () -> Unit) {
        val out = File(MOTION_OUT, name).apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val scene = liuliScene(page)
        var t = 0L
        while (t <= ms) {
            scene.save(File(out, "%03d.png".format(t)), t)
            t += MOTION_STEP_MS
        }
        scene.close()
    }

    @Test fun 首页() = liuliShot("01-home") { HomePage() }
    @Test fun 首页_新建() = liuliShot("02-new-sheet") { HomePage(Island.Start) }
    @Test fun 首页_切换项目树() = liuliShot("03-switch-tree") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT)) }
    @Test fun 首页_切换插件页签() = liuliShot("03-switch-plugins") { HomePage(HomeState(Island.Switch, tab = WsTab.PLUGINS)) }
    // 页签右侧的筛选 (#415): 星标, 最近, 超长名字截断
    @Test fun 首页_切换_星标() = liuliShot("03-switch-starred") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, filter = WsFilter.STARRED)) }
    @Test fun 首页_切换_最近() = liuliShot("03-switch-recent") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, filter = WsFilter.RECENT)) }
    @Test fun 首页_切换_长名字() = liuliShot("03-switch-long") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, long = true)) }
    @Test fun 首页_切换_当前在收起的工作区里() = liuliShot("03-switch-collapsed-current") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, closed = setOf("w:hxoa"))) }
    // 项目树 (#399): 工作区收起, 点开更多, 每个项目各选中一次, 换图标弹层, 暖色壁纸对照
    @Test fun 首页_项目树_工作区都收起() = liuliShot("04-tree-collapsed") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, closed = TREE_WORKSPACES)) }
    @Test fun 首页_项目树_展开更多() = liuliShot("04-tree-more") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, expanded = TREE_WORKSPACES)) }
    @Test fun 首页_项目树_每个项目选中一次() = SHOT_PROJECTS.projects.forEach { p ->
        liuliShot("04-tree-sel-${p.id.replace(':', '-')}") { HomePage(HomeState(Island.Switch, project = p.id, expanded = TREE_WORKSPACES)) }
    }
    @Test fun 首页_项目树_暖色壁纸() = liuliShot("04-tree-warm", warm = true) { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT)) }
    @Test fun 首页_换工作区图标() = liuliShot("04-ws-icon") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, picker = "w:hxoa")) }
    @Test fun 首页_换工作区图标_暖色壁纸() = liuliShot("04-ws-icon-warm", warm = true) { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT, picker = "w:home")) }
    @Test fun 首页_进入项目() = liuliShot("09-project-home") { HomePage(HomeState(project = SHOT_PROJECT)) }
    @Test fun 首页_铃铛弹层() = liuliShot("05-bell-sheet") { HomePage(Island.Bell) }
    @Test fun 首页_铃铛数据道() = liuliShot("05-bell-data") { HomePage(HomeState(Island.Bell, bell = BELL_DATA)) }
    @Test fun 首页_进行中展开() = liuliShot("06-activity-expanded") { HomePage(activityOpen = true) }
    @Test fun 首页_置顶展开() = liuliShot("07-pins-open") { HomePage(HomeState(pinsOpen = true)) }
    @Test fun 动效_弹层升起() = motion("sheet-open", HomeState(), HomeState(Island.Start), 400)
    @Test fun 动效_切换页签() = motion("switch-tab", HomeState(Island.Switch), HomeState(Island.Switch, tab = WsTab.PLUGINS), 400)
    @Test fun 动效_进行中展开() = motion("activity-expand", HomeState(), HomeState(activityOpen = true), 400)
    // #1107: 首页首次进入 (会话行错峰浮入), 切换项目弹层收起 (主岛淡回), 置顶组展开, 群聊发送 (气泡入场, 发送中晚 200ms 出现并留够 300ms 再换已发送)
    @Test fun 动效_首页首次进入() = entry("home-entry", 480) { HomePage() }
    @Test fun 动效_切换弹层收起() = motion("switch-close", HomeState(Island.Switch, project = SHOT_PROJECT), HomeState(project = SHOT_PROJECT), 400)
    @Test fun 动效_置顶展开() = motion("pin-expand", HomeState(), HomeState(pinsOpen = true), 400)
    @Test fun 动效_群聊发送() {
        val out = File(MOTION_OUT, "chat-send").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val room = groupChatRoom()
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = false, radius = AIOA_RADIUS)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { GroupChatPage(room) } }
            }
        }
        val start = scene.settle()
        Snapshot.withMutableSnapshot { room.draft = ""; room.append(groupChatSent("s1", "我也看看", SendState.Sending)) }
        var t = 0L
        while (t <= CHAT_SEND_MS) {
            // 360ms 收到回执: 发送中已在 200ms 露出, 留够 300ms (到 500ms) 才换成已发送
            if (t == CHAT_ACK_MS) Snapshot.withMutableSnapshot { room.update("s1") { it.copy(state = SendState.Sent) } }
            scene.save(File(out, "%03d.png".format(t)), start + t)
            t += MOTION_STEP_MS
        }
        scene.close()
    }
    @Test fun 群聊() = shot("04-group-chat") { GroupChatPage() }
    @Test fun 群聊_at选择分组() = shot("04-group-mention") { GroupChatMentionPage() }
    @Test fun 群聊_Agent身份标() = shot("04-group-agent-tags") { GroupChatMentionPage(picker = false) }
    // #711: 恒心的 Hark 设过头像, 消息头, @ 候选, 成员与 Agent 同一张 (管理面板见 41-ctx-bot-manage-custom)
    @Test fun 群聊_at选择_设过头像() = shot("04-group-mention-custom") { GroupChatMentionPage(custom = true) }
    @Test fun 群聊_Agent身份标_设过头像() = shot("04-group-agent-tags-custom") { GroupChatMentionPage(picker = false, custom = true) }
    @Test fun 群成员Agent_设过头像() = shot("04-group-members-custom") { GroupMembersAgentsPage() }
    @Test fun 群聊_停在第一条未读() = shot("04-group-unread") { GroupChatUnreadPage() }
    @Test fun 群聊_未读开头不在本地() = shot("04-group-unread-above") { GroupChatUnreadPage(above = true) }
    @Test fun 资源站() = stationShot("05-resource-station") { ResourceStationPage() }
    // 窄屏 (360) 与横屏 / 折叠屏宽度 (720): 砖网格按宽度换列数, 不挤字也不拉成两块大砖
    @Test fun 资源站_窄屏() = shot("05-resource-station-360", NARROW_W) { ResourceStationPage() }
    @Test fun 资源站_宽屏() = shot("05-resource-station-720", WIDE_W) { ResourceStationPage() }
    @Test fun 主机详情() = stationShot("06-host-detail") { HostDetailPage() }
    @Test fun 参与者站() = stationShot("07-participants") { ParticipantsPageShot() }
    @Test fun 我_设置根() = liuliShot("08-me-root") { MeRootPage() }
    @Test fun 首页_群提醒三态() = liuliShot("09-notify-menu") { NotifyMenuPage() }
    @Test fun 项目设置() = stationShot("10-project-settings") { ProjectSettingsShot() }
    @Test fun 项目设置_加成员弹层() = stationShot("10-project-add-member") { AddMemberSheetShot() }
    @Test fun 项目设置_移动群弹层() = stationShot("10-project-move-chat") { MoveChatSheetShot() }
    @Test fun 项目设置_邀请码() = stationShot("10-project-invite") { ProjectInviteShot() }
    @Test fun 项目设置_新建群() = stationShot("10-project-new-chat") { NewChatShot() }
    @Test fun 切换项目_凭码加入() = liuliShot("03-join-project") { JoinProjectShot() }
    @Test fun 新建项目对话框() = liuliShot("11-new-project") { NewProjectShot() }
    @Test fun 工作区列表() = stationShot("12-workspaces") { WorkspacesShot() }
    @Test fun 首页_会话行左滑() = liuliShot("13-row-swipe") { HomePage(HomeState(project = SHOT_PROJECT, swiped = "发布群")) }
    @Test fun 首页_会话行长按() = liuliShot("13-row-menu") { RowMenuPage() }
    @Test fun 工作区设置() = stationShot("12-workspace-settings") { WorkspaceSettingsShot() }
    @Test fun 成员与邀请() = stationShot("14-members-invite") { MembersInviteShot() }
    @Test fun 成员与邀请_邀请码() = stationShot("14-members-invite-code") { MembersInviteCodeShot() }
}
