package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/bus (BusRoot, Dock, DockSheets, BusRows, SystemConv) 的排法, 数据是假的
// icon: 系统来源 / Agent 会话画图标 (同 App GroupAvatar), 其余写首字
private data class FakeConv(val title: String, val preview: String, val time: String, val unread: Int = 0, val pinned: Boolean = false, val muted: Boolean = false, val icon: String? = null)

private val CONVS = listOf(
    FakeConv("HX-AIOA 开发", "Codex: PR #240 的截图测试过了", "22:41", 3, pinned = true),
    FakeConv("家里服务器", "巡检: nas-01 磁盘 82%, 比昨天多 1.2 GB", "22:30", pinned = true),
    FakeConv("Alice", "周末那个备份脚本跑通了吗", "21:58", 1),
    FakeConv("CI 通知", "安卓构建 #512 成功 · 4 分 12 秒", "21:40", icon = "github"),
    FakeConv("邮件", "Cloudflare: 本月 Workers 用量报告", "20:15", 12, muted = true),
    FakeConv("Codex", "改好了, 等你看 diff", "昨天", icon = "bot"),
    FakeConv("老周", "好, 我也进那个群看看", "昨天"),
    FakeConv("价格监控", "AirPods Pro 降到 ¥1,299", "昨天"),
    FakeConv("备忘", "Neon.kt 的光晕再降一档", "周一"),
)

// 同 App TaskSnapshot.approval(): 高风险又没声明命令, 主键也要二次确认
private val DEPLOY = ChatApproval(
    id = "deploy-42", title = "部署到生产", command = "切换生产流量?", who = Who("dsh", "DSH", WhoKind.Agent, Color(0xFF34D3B4)),
    commandNote = "未声明命令", target = "web-prod", why = "镜像已推送, 健康检查通过", risk = ApprovalRisk.High,
    once = ApprovalOption("approve", "批准一次"), deny = ApprovalOption("reject", "拒绝"), more = listOf(ApprovalOption("later", "稍后再切")), confirmOnce = true,
)

/** 会话头像: 同 App GroupAvatar 没有图片时的画法, 统一玻璃块 + 浅色首字, 系统 / Agent 画图标。 */
@Composable
private fun ConvFace(r: FakeConv) {
    val c = Aioa.colors
    if (r.icon != null) GlassGlyph(r.icon, c.textSecondary)
    else GlassBox { Text(r.title.take(1).uppercase(), c.text, 15, weight = FontWeight.Medium) }
}

@Composable
private fun ConvRow(r: FakeConv) {
    MetaRow(
        r.title, r.preview, status = r.time, dim = r.muted, pressTint = true,
        lead = { ConvFace(r) },
        end = {
            when {
                r.unread > 0 -> CountChip(r.unread)
                r.pinned -> Icon("pin", Aioa.colors.textSecondary, 14.dp)
            }
        },
    )
}

/** 首页 (v9 #256): 顶栏 + 搜索胶囊 + 活动条 + 会话列表 (系统行与云 Agent 行插在置顶之后) + 灵动岛 dock; sheet 给岛时画该岛的弹层。 */
@Composable
fun HomePage(sheet: Island? = null, unreadOnly: Boolean = false) {
    val rows = if (unreadOnly) CONVS.filter { it.unread > 0 } else CONVS
    val glass = rememberGlassState()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().glassBackdrop(glass)) {
            WorkspaceHeader("总线", "今天 · 2 个 Agent 在干活", "恒", true, {}, {})
            Box(Modifier.padding(horizontal = PAGE_MARGIN)) {
                SearchCapsule("搜索会话, 文件, 指令", {}) {
                    Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                        Icon("sliders-horizontal", if (unreadOnly) Aioa.colors.accent else Aioa.colors.textSecondary, 18.dp)
                    }
                }
            }
            ActivityStrip(
                listOf(
                    ActivityItem("t", "bot", "DSH 请求部署到生产", "高风险 · 1 分钟前"),
                    ActivityItem("r", "bot", "Codex · 修邮件翻译", "50%", 0.5f),
                    ActivityItem("m", "at-sign", "Alice 里有人 @我", "周末那个备份脚本"),
                ),
                {},
                Modifier.padding(horizontal = PAGE_MARGIN, vertical = 8.dp),
            )
            // 同 App BusRoot: 列表底部给 dock 留白
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = IslandSize.reserve)) {
                rows.forEachIndexed { i, r ->
                    if (!unreadOnly && i == 2) {
                        item(key = "system") {
                            MetaRow("系统", "电池优化没关", lead = { GlassGlyph("settings", Aioa.colors.textSecondary) }, end = { CountChip(2) })
                        }
                        // 同 App CloudRow: 有云 Agent 空间时跟在 "系统" 后面, 第二行是运行中数或最近回复
                        item(key = "cloud") {
                            MetaRow("云 Agent", "1 个运行中", lead = { GlassGlyph("bot") }, end = { CountChip(1) })
                        }
                    }
                    item(key = r.title) { ConvRow(r) }
                }
            }
        }
        CompositionLocalProvider(LocalBackdrop provides glass) {
            IslandDock(
                IslandSpec("circle-plus", "快速开始"), IslandSpec("arrow-left-right", "切换工作区"), IslandSpec("bell", "需要我知道的事", 3),
                sheet, {}, Modifier.align(Alignment.BottomCenter),
            )
        }
        if (sheet != null) {
            // 同 kit Sheet 的岛弹层: 遮罩 + 强材质面 (窗口在截图里不开, 直接画面)
            Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = 0.4f)))
            SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp), strong = true) {
                when (sheet) {
                    Island.Start -> QuickSheetBody()
                    Island.Switch -> SwitchSheetBody()
                    Island.Bell -> BellSheetBody()
                }
            }
        }
    }
}

/** 同 App QuickStartSheet: 头 (当前工作区) + 大输入框 + "或者" + 动作格 (原镜头菜单的动作 + 参与者 / 资源 / Agent 任务)。 */
@Composable
private fun ColumnScope.QuickSheetBody() {
    val c = Aioa.colors
    SheetHeader("快速开始") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon("folder", c.textSecondary, 14.dp)
            Text("总线", c.textSecondary, 12)
        }
    }
    Field("", {}, Modifier.fillMaxWidth().padding(horizontal = 20.dp), placeholder = "想让 Agent 做什么? 先记到备忘", singleLine = false, minLines = 3)
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 8.dp), horizontalArrangement = Arrangement.End) {
        HxButton("记到备忘", {}, size = HxButtonSize.Sm, icon = "arrow-up", enabled = false)
    }
    SheetLabel("或者", Modifier.padding(top = 8.dp))
    QuickGrid(
        listOf(
            QuickAction("g", "message-square-plus", "新建群"), QuickAction("j", "scan-line", "加入群"), QuickAction("f", "layers", "新建域"),
            QuickAction("s", "star", "收藏"), QuickAction("t", "tag", "管理标签"), QuickAction("p", "users", "参与者"),
            QuickAction("r", "server", "资源"), QuickAction("a", "bot", "任务"),
        ),
        {},
    )
    Box(Modifier.padding(bottom = 16.dp))
}

/** 同 App SwitchSheet: 全部会话 + 每个域, 当前主色淡底 + ✓。 */
@Composable
private fun ColumnScope.SwitchSheetBody() {
    SheetHeader("切换工作区") { TopBarRound("plus", false) {} }
    WorkspaceRow("总线", "24 个会话", true, {}, icon = "inbox")
    WorkspaceRow("HX-AIOA", "6 个会话", false, {})
    WorkspaceRow("家里", "3 个会话", false, {})
    WorkspaceRow("价格监控", "2 个会话", false, {})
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
    MetaRow("系统", "电池优化没关", lead = { GlassGlyph("settings", c.textSecondary) }, end = { CountChip(2) })
    Box(Modifier.padding(bottom = 16.dp))
}
