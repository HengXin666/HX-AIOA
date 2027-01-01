package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.homeChannels
import com.hengxin.aioa.proto.inFold
import com.hengxin.aioa.proto.titleOf
import com.hengxin.aioa.proto.workspaceOf
import com.hengxin.hxui.*
import java.io.File

// 复刻 app/.../ui/bus (BusRoot, BusRows, Dock, DockSheets, ProjectSwitch, ProjectHome) 的排法, 数据是假的; 首页只列所在项目的会话 (#334)
// 头像: Agent 认品牌 (同 App GroupAvatar), 其余 (人, 系统, 来源, 认不出的 Agent) 用吉祥物 (kit 自带的 ca_avatar_*.webp); 不画首字
internal enum class ShotFace { BRAND, PHOTO, SOURCE }

internal data class FakeConv(
    val title: String, val sender: String?, val text: String, val time: String,
    val unread: Int = 0, val pinned: Boolean = false, val muted: Boolean = false, val face: ShotFace = ShotFace.PHOTO, val photo: Int = 0, val group: Boolean = false,
) {
    /** 群的 channel 是标题, 单聊是 "dm:" + 标题 (归私聊项目)。 */
    val channel get() = if (group) title else "dm:$title"
}

// 每个会话只属于一个项目 (#334): 群在 SHOT_PROJECTS 的某个项目里 (邮件在我的项目), 单聊与 Agent 只在私聊
internal val CONVS = listOf(
    FakeConv("发布群", "阿杰", "@恒心 v0.9 的 release notes 帮看一眼", "22:41", 3, face = ShotFace.PHOTO, photo = 2, group = true),
    FakeConv("Codex", null, "改好了, 等你看 diff", "22:36", pinned = true, face = ShotFace.BRAND),
    FakeConv("巡检", "nas-01", "磁盘 82%, 比昨天多 1.2 GB", "22:30", face = ShotFace.PHOTO, photo = 5, group = true),
    FakeConv("前端群", "小雨", "岛的阴影我按琉璃主题改了", "22:20", 1, face = ShotFace.PHOTO, photo = 3, group = true),
    FakeConv("设计讨论组", "林木", "今晚 8 点一起过一遍", "22:12", 2, face = ShotFace.PHOTO, photo = 8, group = true),
    FakeConv("Alice", null, "周末那个备份脚本跑通了吗", "21:58", 1, pinned = true, photo = 6),
    FakeConv("后端群", "老周", "projects 帧的增量测过了", "21:45", face = ShotFace.PHOTO, photo = 9, group = true),
    FakeConv("AI开发 总群", "阿杰", "周五前把 #334 合了", "21:40", face = ShotFace.PHOTO, photo = 10, group = true),
    FakeConv("需求评审", "林木", "项目隔离那条需求定了", "21:30", face = ShotFace.PHOTO, photo = 7, group = true),
    FakeConv("邮件", "Cloudflare", "本月 Workers 用量报告", "20:15", 12, muted = true, face = ShotFace.PHOTO, photo = 4, group = true),
    FakeConv("组件库", "小雨", "KitTabs 加了禁用态", "20:02", face = ShotFace.PHOTO, photo = 11, group = true),
    FakeConv("Claude Code", null, "审完了, 3 条建议", "昨天", face = ShotFace.BRAND),
    FakeConv("产品周会", "林木", "下周一照常", "昨天", face = ShotFace.PHOTO, photo = 1, group = true),
    FakeConv("需求池", "阿杰", "加了 3 条", "昨天", face = ShotFace.PHOTO, photo = 0, group = true),
    FakeConv("老周", null, "好, 我也进那个群看看", "昨天", photo = 9),
    FakeConv("下载", "aria2", "3 个任务完成", "昨天", face = ShotFace.PHOTO, photo = 6, group = true),
)

// 铃铛弹层底下的 "系统" 会话 (本机, 不属于任何项目)
private val SYSTEM_CONV = FakeConv("系统", null, "电池优化没关", "21:30", 2, face = ShotFace.SOURCE)

@Composable
internal fun FaceOf(r: FakeConv, size: Dp) = when (r.face) {
    ShotFace.BRAND -> BrandAvatar(brandOf(r.title)!!, size)
    ShotFace.PHOTO -> KitAvatar(r.title, size, if (r.group) Face.Place(PlaceKind.GROUP, samplePhoto(r.photo)) else Face.Person(samplePhoto(r.photo)))
    ShotFace.SOURCE -> KitAvatar(r.title, size, Face.Other())
}

private val DEPLOY = ChatApproval(
    id = "deploy-42", title = "部署到生产", command = "切换生产流量?", who = Who("dsh", "DSH", WhoKind.Agent, Color(0xFF34D3B4)),
    commandNote = "未声明命令", target = "web-prod", why = "镜像已推送, 健康检查通过", risk = ApprovalRisk.High,
    once = ApprovalOption("approve", "批准一次"), deny = ApprovalOption("reject", "拒绝"), more = listOf(ApprovalOption("later", "稍后再切")), confirmOnce = true,
)

// 进行中 (#334): 同 BusRoot 用 inFold 过滤, 只放会话在本项目里的; 不在会话里的任务与别的项目的条目哪都不出现
private val ACTIVITY = listOf(
    "dm:Codex" to ActivityItem("r", "Codex · 修邮件翻译", "50%", 0.5f) { BrandAvatar(AgentBrand.CODEX, it) },
    null to ActivityItem("n", "Claude · 夜间巡检", "1/3", 0.33f) { BrandAvatar(AgentBrand.CLAUDE, it) },
    "组件库" to ActivityItem("c", "Claude · 底栏 demo", "3/4", 0.75f) { BrandAvatar(AgentBrand.CLAUDE, it) },
    "发布群" to ActivityItem("m", "发布群 里有人 @我", "v0.9 的 release notes 帮看一眼") { KitAvatar("发布群", it, Face.Place(PlaceKind.GROUP, samplePhoto(2))) },
    "需求评审" to ActivityItem("q", "Codex · 整理需求池", "20%", 0.2f) { BrandAvatar(AgentBrand.CODEX, it) },
)

internal fun activityOf(project: String): List<ActivityItem> = ACTIVITY.filter { SHOT_PROJECTS.inFold(project, it.first) }.map { it.second }
// 铃铛只数本项目的需要我
private val BELL = mapOf(DM_PROJECT_ID to 2, SHOT_PROJECT to 1)

/** 首页的可变状态 (截图与动效帧用): 哪个岛开着, 进行中是否展开, 置顶组是否展开, 切换弹层的页签与筛选, 所在的项目 (默认私聊)。 */
data class HomeState(
    val sheet: Island? = null,
    val activityOpen: Boolean = false,
    val pinsOpen: Boolean = false,
    val closed: Set<String> = emptySet(),
    val expanded: Set<String> = emptySet(),
    // 换图标弹层开着的工作区 (盖在切换弹层的位置)
    val picker: String? = null,
    val tab: WsTab = WsTab.PROJECTS,
    val filter: WsFilter = WsFilter.ALL,
    val long: Boolean = false,
    val project: String = DM_PROJECT_ID,
    val swiped: String? = null,
    val bell: String = BELL_COLLAB,
)

internal const val BELL_COLLAB = "collab"
internal const val BELL_DATA = "data"
private const val SHEET_FRACTION = 0.8f

/** 首页 (v9 #256): 顶栏日期 + 搜索框 + 进行中折叠条 + 置顶组 + 会话列表 + 三岛 dock; sheet 给岛时画该岛的弹层。 */
@Composable
fun HomePage(sheet: Island? = null, activityOpen: Boolean = false) = HomePage(HomeState(sheet, activityOpen))

@Composable
fun HomePage(state: HomeState) {
    CompositionLocalProvider(
        LocalLiuli provides true,
        LocalIconImage provides shotIconImage,
    ) { HomeBody(state) }
}

@Composable
private fun HomeBody(s: HomeState) {
    // 同 BusRoot: 列表登记在壁纸的取样源上 (CONTENT_LAYER), 岛透过它看到壁纸 + 列表; 只列这个项目的会话
    val glass = rememberGlassState()
    val backdrop = LocalBackdrop.current ?: glass
    val entered = SHOT_PROJECTS.project(s.project)?.takeIf { it.id != DM_PROJECT_ID }
    val flat = if (entered == null) shotHome(s.project).map { ch -> CONVS.first { it.channel == ch } } else emptyList()
    val pinned = flat.filter { it.pinned }
    val activity = activityOf(s.project)
    val conv: @Composable (FakeConv, Int) -> Unit = { r, i ->
        SwipeReveal(r.channel == s.swiped, {}, shotReveal(r), null) { ConvRow(ConvLine(r.title, previewOf(r.sender, r.text), r.time, r.unread, r.muted), { FaceOf(r, CONV_AVATAR) }, Modifier.liuliCascade(i)) }
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) {
            HomeTopBar(SHOT_PROJECTS.titleOf(s.project), {}, samplePhoto(0), "恒", overline = SHOT_PROJECTS.workspaceOf(s.project), lead = entered?.let { p -> { WsFace(p.icon.orEmpty(), p.name, TOP_FACE) } })
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", {}) }
            if (activity.isNotEmpty()) ActivityFold(activity, s.activityOpen, {}, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = IslandSize.reserve)) {
                if (entered != null) projectHome(entered.id) { ch, i -> conv(CONVS.first { it.channel == ch }, i) } else {
                    if (pinned.isNotEmpty()) item(key = "pins") { PinFold(pinned.size, s.pinsOpen, {}) }
                    if (s.pinsOpen) pinned.forEachIndexed { i, r ->
                        item(key = "p" + r.channel) { Box(Modifier.animateItem(liuliToggle(), liuliToggle(), liuliToggle())) { ConvRow(ConvLine(r.title, previewOf(r.sender, r.text), r.time, r.unread, r.muted), { FaceOf(r, CONV_AVATAR) }, pin = pinPos(i, pinned.size)) } }
                    }
                    flat.filter { !it.pinned }.forEachIndexed { i, r -> item(key = r.channel) { conv(r, i) } }
                }
            }
        }
        IslandDock(
            IslandSpec("circle-plus", "新建"), IslandSpec("menu", SWITCH_TITLE, text = SHOT_PROJECTS.titleOf(s.project)), IslandSpec("bell", "需要我知道的事", BELL[s.project] ?: 0),
            s.sheet, {}, Modifier.align(Alignment.BottomCenter), backdrop,
        )
        val sheet = s.sheet ?: return@Box
        // 同 kit Sheet: 遮罩淡入 + 从岛长出 (islandEnterSpec); 截图里不开窗口, 直接画面; 同 WindowGlass 只取样壁纸: 弹层挂在 CONTENT_LAYER 里, 看不见列表层
        BoxWithConstraints(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) { SheetLayer(sheet, s, maxHeight * SHEET_FRACTION) }
    }
}

/** 私聊的首页: 我有的单聊, 按最近 (同 App homeChannels)。 */
internal fun shotHome(project: String): List<String> = SHOT_PROJECTS.homeChannels(project, CONVS.map { it.channel })

@Composable
private fun BoxScope.SheetLayer(sheet: Island, s: HomeState, maxH: Dp) {
    val k = remember(sheet) { Animatable(0f) }
    val veil = remember(sheet) { Animatable(0f) }
    LaunchedEffect(sheet) { veil.animateTo(1f, androidx.compose.animation.core.tween(LiuliMotion.DUR_MS, easing = LiuliMotion.cssEase)) }
    LaunchedEffect(sheet) { k.animateTo(1f, islandEnterSpec()) }
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = veil.value }.background(MatColor.shade.copy(alpha = Liuli.SCRIM)))
    SheetSurface(
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).islandRise(k.value, false, islandOffset(sheet))
            .liuliShadow(RoundedCornerShape(Liuli.radius), float = true).liuli(RoundedCornerShape(Liuli.radius), OverlayTier.sheet),
    ) {
        // 同 App SheetBody: 限高屏高 0.8, 多出的滚动; 不限高时长内容被挤扁, 末尾的卡叠在一起
        Column(Modifier.fillMaxWidth().heightIn(max = maxH).verticalScroll(rememberScrollState())) {
            when (sheet) {
                Island.Start -> NewSheetBody()
                Island.Switch -> s.picker?.let { IconPickerBody(it) } ?: SwitchSheetBody(s.tab, s.project, s.closed, s.expanded, s.filter, s.long)
                Island.Bell -> BellSheetBody(s.bell)
            }
        }
    }
}

/** 同 App NewSheet: 新建群, 能管理当前项目时有 新建域 (#461), 能建项目时还有 新建项目 (假数据都能), 琉璃菜单项。 */
@Composable
private fun ColumnScope.NewSheetBody() {
    SheetHeader("新建")
    QuickMenu(listOf(QuickAction("g", "message-square-plus", "新建群"), QuickAction("d", "tag", "新建域"), QuickAction("p", "folder", "新建项目")), {})
    Box(Modifier.padding(bottom = 16.dp))
}

/** 同 App BellSheet (#270, #431): KitTabs 协作 | 数据; 协作是需要我的卡 (审批卡, @我) 与系统会话, 数据是总览 (未处理告警, 设备, GitHub, CF, #574)。 */
@Composable
private fun ColumnScope.BellSheetBody(tab: String) {
    val c = Aioa.colors
    SheetHeader("需要我") { if (tab == BELL_COLLAB) HxButton("全部逐条", {}, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm) }
    KitTabs(listOf(KitTab(BELL_COLLAB, "协作", "2"), KitTab(BELL_DATA, "数据", bellDataBadge(false))), tab, {}, Modifier.padding(horizontal = 12.dp)) { cur ->
        if (cur == BELL_DATA) { BellDataLane(false); return@KitTabs }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.liuliCascade(0)) { ChatApprovalCard(DEPLOY, {}) }
            Box(Modifier.liuliCascade(1)) {
                Card {
                    CardHeader("at-sign", "Alice", "21:58")
                    Text("Alice 里有人 @我", c.text, 15, weight = FontWeight.SemiBold)
                    Paragraph("周末那个备份脚本跑通了吗", c.textSecondary, 13, maxLines = 3)
                    HxButton("看会话", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
                }
            }
        }
        SheetLabel("仅本机", Modifier.padding(top = 4.dp))
        SYSTEM_CONV.let { r -> Box(Modifier.liuliCascade(2)) { ConvRow(ConvLine(r.title, r.text, "", r.unread), { FaceOf(r, CONV_AVATAR) }) } }
    }
    Box(Modifier.padding(bottom = 16.dp))
}

