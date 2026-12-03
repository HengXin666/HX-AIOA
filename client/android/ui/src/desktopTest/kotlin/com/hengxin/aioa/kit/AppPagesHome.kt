package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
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
import java.io.File

// 复刻 app/.../ui/bus (BusRoot, BusRows, Dock, DockSheets) 的排法, 数据是假的
// 头像: 人写首字, Agent 认品牌 (同 App GroupAvatar), 系统 / 来源 / 认不出的 Agent 用吉祥物 (app 的 ca_avatar_*.webp)
private enum class Face { LETTER, BRAND, MASCOT }

private data class FakeConv(
    val title: String, val sender: String?, val text: String, val time: String,
    val unread: Int = 0, val pinned: Boolean = false, val muted: Boolean = false, val face: Face = Face.LETTER, val mascot: Int = 0, val group: Boolean = false,
)

private val CONVS = listOf(
    FakeConv("HX-AIOA 开发", "Codex", "PR #240 的截图测试过了", "22:41", 3, pinned = true, face = Face.MASCOT, mascot = 2, group = true),
    FakeConv("家里服务器", "巡检", "nas-01 磁盘 82%, 比昨天多 1.2 GB", "22:30", pinned = true, face = Face.MASCOT, mascot = 5, group = true),
    FakeConv("设计讨论组", "林木", "今晚 8 点一起过一遍", "22:12", 2, face = Face.MASCOT, mascot = 8, group = true),
    FakeConv("Alice", null, "周末那个备份脚本跑通了吗", "21:58", 1),
    FakeConv("Codex", null, "改好了, 等你看 diff", "21:40", face = Face.BRAND),
    FakeConv("系统", null, "电池优化没关", "21:30", 2, face = Face.MASCOT, mascot = 1),
    FakeConv("邮件", "Cloudflare", "本月 Workers 用量报告", "20:15", 12, muted = true, face = Face.MASCOT, mascot = 4),
    FakeConv("Claude Code", null, "审完了, 3 条建议", "昨天", face = Face.BRAND),
    FakeConv("老周", null, "好, 我也进那个群看看", "昨天"),
    FakeConv("云 Agent", null, "1 个运行中", "昨天", face = Face.MASCOT, mascot = 11),
)

private val mascots = HashMap<Int, ImageBitmap?>()

/** 吉祥物图: 读 app 资源里的看板娘头像 (相对 ui 模块目录)。 */
fun mascot(i: Int): ImageBitmap? = mascots.getOrPut(i) {
    val f = File("../app/src/main/res/drawable-nodpi/ca_avatar_%02d.webp".format(i % 12 + 1))
    if (f.exists()) org.jetbrains.skia.Image.makeFromEncoded(f.readBytes()).toComposeImageBitmap() else null
}

@Composable
private fun FaceOf(r: FakeConv, size: Dp) = when (r.face) {
    Face.BRAND -> BrandAvatar(brandOf(r.title)!!, size)
    Face.MASCOT -> ConvAvatar(mascot(r.mascot), r.title, size = size, group = r.group)
    Face.LETTER -> ConvAvatar(null, r.title, size = size, group = r.group)
}

private val DEPLOY = ChatApproval(
    id = "deploy-42", title = "部署到生产", command = "切换生产流量?", who = Who("dsh", "DSH", WhoKind.Agent, Color(0xFF34D3B4)),
    commandNote = "未声明命令", target = "web-prod", why = "镜像已推送, 健康检查通过", risk = ApprovalRisk.High,
    once = ApprovalOption("approve", "批准一次"), deny = ApprovalOption("reject", "拒绝"), more = listOf(ApprovalOption("later", "稍后再切")), confirmOnce = true,
)

private val ACTIVITY = listOf(
    ActivityItem("r", "Codex · 修邮件翻译", "50%", 0.5f) { BrandAvatar(AgentBrand.CODEX, it) },
    ActivityItem("c", "Claude · 底栏 demo", "3/4", 0.75f) { BrandAvatar(AgentBrand.CLAUDE, it) },
)

/** 首页的可变状态 (截图与动效帧用): 哪个岛开着, 进行中是否展开, 置顶组是否展开, 切换树的筛选与展开项。 */
data class HomeState(
    val sheet: Island? = null,
    val activityOpen: Boolean = false,
    val pinsOpen: Boolean = false,
    val filter: WsFilter = WsFilter.ALL,
    val expanded: Set<String> = setOf("d:HX-AIOA"),
)

/** 首页 (v9 #256): 顶栏日期 + 搜索框 + 进行中折叠条 + 置顶组 + 会话列表 + 三岛 dock; sheet 给岛时画该岛的弹层。 */
@Composable
fun HomePage(sheet: Island? = null, activityOpen: Boolean = false) = HomePage(HomeState(sheet, activityOpen))

@Composable
fun HomePage(state: HomeState) {
    CompositionLocalProvider(
        LocalMascot provides { key, size -> ConvAvatar(mascot(key.hashCode() and 0xFF), key, size = size) },
        LocalLiuli provides true,
    ) { HomeBody(state) }
}

@Composable
private fun HomeBody(s: HomeState) {
    // 同 BusRoot: 列表登记在壁纸的取样源上 (CONTENT_LAYER), 岛透过它看到壁纸 + 列表
    val glass = rememberGlassState()
    val backdrop = LocalBackdrop.current ?: glass
    val pinned = CONVS.filter { it.pinned }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) {
            HomeTopBar("今天", {}, mascot(0), "恒")
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", {}) }
            ActivityFold(ACTIVITY, s.activityOpen, {}, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = IslandSize.reserve)) {
                item(key = "pins") { PinFold(pinned.size, s.pinsOpen, {}) }
                if (s.pinsOpen) pinned.forEachIndexed { i, r ->
                    item(key = "p" + r.title) { ConvRow(ConvLine(r.title, previewOf(r.sender, r.text), r.time, r.unread, r.muted), { FaceOf(r, CONV_AVATAR) }, pin = pinPos(i, pinned.size)) }
                }
                CONVS.filter { !it.pinned }.forEachIndexed { i, r ->
                    item(key = r.title) { ConvRow(ConvLine(r.title, previewOf(r.sender, r.text), r.time, r.unread, r.muted), { FaceOf(r, CONV_AVATAR) }, Modifier.liuliCascade(i)) }
                }
            }
        }
        IslandDock(
            IslandSpec("circle-plus", "新建"), IslandSpec("menu", SWITCH_TITLE, text = "总线"), IslandSpec("bell", "需要我知道的事", 3),
            s.sheet, {}, Modifier.align(Alignment.BottomCenter), backdrop,
        )
        val sheet = s.sheet ?: return@Box
        // 同 kit Sheet: 遮罩淡入 + 从岛长出 (islandEnterSpec); 截图里不开窗口, 直接画面; 同 WindowGlass 只取样壁纸: 弹层挂在 CONTENT_LAYER 里, 看不见列表层
        Box(Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER)) { SheetLayer(sheet, s) }
    }
}

@Composable
private fun BoxScope.SheetLayer(sheet: Island, s: HomeState) {
    val k = remember(sheet) { Animatable(0f) }
    val veil = remember(sheet) { Animatable(0f) }
    LaunchedEffect(sheet) { veil.animateTo(1f, androidx.compose.animation.core.tween(LiuliMotion.DUR_MS, easing = LiuliMotion.cssEase)) }
    LaunchedEffect(sheet) { k.animateTo(1f, islandEnterSpec()) }
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = veil.value }.background(MatColor.shade.copy(alpha = Liuli.SCRIM)))
    SheetSurface(
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).islandRise(k.value, false, islandOffset(sheet))
            .liuliShadow(RoundedCornerShape(Liuli.radius), float = true).liuli(RoundedCornerShape(Liuli.radius), LiuliWeight.Standard),
    ) {
        when (sheet) {
            Island.Start -> NewSheetBody()
            Island.Switch -> SwitchSheetBody(s.filter, s.expanded)
            Island.Bell -> BellSheetBody()
        }
    }
}

/** 同 App NewSheet: 只有 新建群 / 新建项目, 琉璃菜单项。 */
@Composable
private fun ColumnScope.NewSheetBody() {
    SheetHeader("新建")
    QuickMenu(listOf(QuickAction("g", "message-square-plus", "新建群"), QuickAction("w", "layers", "新建项目")), {})
    Box(Modifier.padding(bottom = 16.dp))
}

private fun conv(title: String) = CONVS.first { it.title == title }.let { WsLeaf(it.title, it.title, it.time) }

/** 同 App SwitchSheet: 全部会话 + 消息域 (群与单聊) + 插件空间 (面板); 没有文件夹层。 */
@Composable
private fun ColumnScope.SwitchSheetBody(filter: WsFilter, expanded: Set<String>) {
    SheetHeader(SWITCH_TITLE)
    val nodes = listOf(
        WsNode("", WsKind.ALL, "总线", emptyList(), 24, false, false, false, 0),
        WsNode("d:HX-AIOA", WsKind.DOMAIN, "HX-AIOA", listOf(conv("HX-AIOA 开发"), conv("Codex"), conv("Claude Code")), 3, true, true, true, 3),
        WsNode("d:家里", WsKind.DOMAIN, "家里", listOf(conv("家里服务器"), conv("Alice"), conv("系统")), 3, true, false, false, 2),
        WsNode("d:设计", WsKind.DOMAIN, "设计", listOf(conv("设计讨论组"), conv("老周")), 2, false, false, true, 1),
        WsNode(
            "s:widgets:github", WsKind.SPACE, "GitHub", listOf(WsLeaf("graph", "贡献图", "", "git-branch"), WsLeaf("prs", "待审 PR", "", "git-pull-request")),
            2, true, false, false, 0,
        ),
        WsNode("s:widgets:metro", WsKind.SPACE, "地铁通勤", listOf(WsLeaf("next", "下 3 班", "", "gauge")), 1, false, false, false, 0),
    )
    WorkspaceTree(nodes, filter, {}, expanded, {}, {}, {}, { _, _ -> }) { c, size -> FaceOf(CONVS.first { it.title == c.key }, size) }
    Box(Modifier.padding(bottom = 16.dp))
}

/** 同 App BellSheet: 需要我的卡一张张排开 (审批卡, @我), 底下系统会话。 */
@Composable
private fun ColumnScope.BellSheetBody() {
    val c = Aioa.colors
    SheetHeader("需要我") { HxButton("全部逐条", {}, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm) }
    Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
    CONVS.first { it.title == "系统" }.let { r -> Box(Modifier.liuliCascade(2)) { ConvRow(ConvLine(r.title, r.text, "", r.unread), { FaceOf(r, CONV_AVATAR) }) } }
    Box(Modifier.padding(bottom = 16.dp))
}
