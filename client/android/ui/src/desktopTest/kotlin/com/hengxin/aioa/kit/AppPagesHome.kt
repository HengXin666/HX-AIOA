package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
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
    val unread: Int = 0, val pinned: Boolean = false, val muted: Boolean = false, val face: Face = Face.LETTER, val mascot: Int = 0,
)

private val CONVS = listOf(
    FakeConv("HX-AIOA 开发", "Codex", "PR #240 的截图测试过了", "22:41", 3, pinned = true, face = Face.MASCOT, mascot = 2),
    FakeConv("家里服务器", "巡检", "nas-01 磁盘 82%, 比昨天多 1.2 GB", "22:30", pinned = true, face = Face.MASCOT, mascot = 5),
    FakeConv("设计讨论组", "林木", "今晚 8 点一起过一遍", "22:12", 2, face = Face.MASCOT, mascot = 8),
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
    Face.MASCOT -> ConvAvatar(mascot(r.mascot), r.title, size = size)
    Face.LETTER -> ConvAvatar(null, r.title, size = size)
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

/** 首页 (v9 #256 第二轮): 顶栏日期 + 细搜索 + 进行中折叠条 + 置顶组 + 会话列表 + 三岛 dock; sheet 给岛时画该岛的弹层。 */
@Composable
fun HomePage(sheet: Island? = null, activityOpen: Boolean = false) {
    CompositionLocalProvider(LocalMascot provides { key, size -> ConvAvatar(mascot(key.hashCode() and 0xFF), key, size = size) }) { HomeBody(sheet, activityOpen) }
}

@Composable
private fun HomeBody(sheet: Island?, activityOpen: Boolean) {
    val glass = rememberGlassState()
    val pinned = CONVS.filter { it.pinned }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(glass)) {
            HomeTopBar("今天", {}) { ConvAvatar(mascot(0), "恒", size = HOME_AVATAR) }
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) { SearchCapsule("搜索会话, 文件, 指令", {}) }
            ActivityFold(ACTIVITY, activityOpen, {}, Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = IslandSize.reserve)) {
                item(key = "pins") { PinFold(pinned.size, false, {}) }
                CONVS.filter { !it.pinned }.forEach { r ->
                    item(key = r.title) { ConvRow(ConvLine(r.title, previewOf(r.sender, r.text), r.time, r.unread, r.muted), { FaceOf(r, CONV_AVATAR) }) }
                }
            }
        }
        CompositionLocalProvider(LocalBackdrop provides glass) {
            IslandDock(
                IslandSpec("circle-plus", "新建"), IslandSpec("chevrons-up-down", "切换工作区", text = "总线"), IslandSpec("bell", "需要我知道的事", 3),
                sheet, {}, Modifier.align(Alignment.BottomCenter),
            )
        }
        if (sheet != null) {
            // 同 kit Sheet 的岛弹层: 遮罩 + 强材质面 (窗口在截图里不开, 直接画面)
            Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = 0.4f)))
            // App 里弹层窗口下面有 WindowGlass 模糊住后面的内容, 截图里用同一档强材质取样首页内容代替
            SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).liuli(SquircleShape(AioaShape.overlay), LiuliWeight.Strong, glass), strong = true) {
                when (sheet) {
                    Island.Start -> NewSheetBody()
                    Island.Switch -> SwitchSheetBody()
                    Island.Bell -> BellSheetBody()
                }
            }
        }
    }
}

/** 同 App NewSheet: 只有 新建群 / 新建工作区。 */
@Composable
private fun ColumnScope.NewSheetBody() {
    SheetHeader("新建")
    QuickGrid(listOf(QuickAction("g", "message-square-plus", "新建群"), QuickAction("w", "layers", "新建工作区")), {})
    Box(Modifier.padding(bottom = 16.dp))
}

private fun conv(title: String) = CONVS.first { it.title == title }.let { WsConv(it.title, it.title, it.time) }

/** 同 App SwitchSheet: 树, HX-AIOA 展开到会话。 */
@Composable
private fun ColumnScope.SwitchSheetBody() {
    SheetHeader("切换工作区")
    val folders = listOf(
        WsFolder("", "总线", emptyList(), 24, false, false, true, 0),
        WsFolder("HX-AIOA", "HX-AIOA", listOf(conv("HX-AIOA 开发"), conv("Codex"), conv("Claude Code")), 3, true, true, true, 3),
        WsFolder("家里", "家里", listOf(conv("家里服务器"), conv("系统")), 2, true, false, false, 2),
        WsFolder("设计", "设计", listOf(conv("设计讨论组")), 1, false, false, true, 1),
        WsFolder("价格监控", "价格监控", listOf(conv("邮件")), 1, false, false, false, 0),
    )
    WorkspaceTree(folders, WsFilter.ALL, {}, setOf("HX-AIOA"), {}, {}, {}, { _, _ -> }) { c, size -> FaceOf(CONVS.first { it.title == c.key }, size) }
    Box(Modifier.padding(bottom = 16.dp))
}

/** 同 App BellSheet: 需要我的卡一张张排开 (审批卡, @我), 底下系统会话。 */
@Composable
private fun ColumnScope.BellSheetBody() {
    val c = Aioa.colors
    SheetHeader("需要我") { Text("全部逐条 ›", c.accent, 13) }
    Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ChatApprovalCard(DEPLOY, {})
        Card {
            CardHeader("at-sign", "Alice", "21:58")
            Text("Alice 里有人 @我", c.text, 16, weight = FontWeight.SemiBold)
            Paragraph("周末那个备份脚本跑通了吗", c.textSecondary, 13, maxLines = 3)
        }
    }
    Text("仅本机", c.textSecondary, 12, Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
    CONVS.first { it.title == "系统" }.let { r -> ConvRow(ConvLine(r.title, r.text, "", r.unread), { FaceOf(r, CONV_AVATAR) }) }
    Box(Modifier.padding(bottom = 16.dp))
}
