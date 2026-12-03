package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 复刻 app/.../ui/bus (BusRoot, BusRows, TrayViews, SystemConv) 的排法, 数据是假的
private data class FakeConv(val title: String, val preview: String, val time: String, val unread: Int = 0, val pinned: Boolean = false, val muted: Boolean = false, val tint: Long = 0xFF7DD3FC)

private val CONVS = listOf(
    FakeConv("HX-AIOA 开发", "Codex: PR #240 的截图测试过了", "22:41", 3, pinned = true, tint = 0xFFFF6A3D),
    FakeConv("家里服务器", "巡检: nas-01 磁盘 82%, 比昨天多 1.2 GB", "22:30", pinned = true, tint = 0xFF34D3B4),
    FakeConv("Alice", "周末那个备份脚本跑通了吗", "21:58", 1, tint = 0xFF7DD3FC),
    FakeConv("CI 通知", "安卓构建 #512 成功 · 4 分 12 秒", "21:40", tint = 0xFFA78BFA),
    FakeConv("邮件", "Cloudflare: 本月 Workers 用量报告", "20:15", 12, muted = true, tint = 0xFFFBBF24),
    FakeConv("老周", "好, 我也进那个群看看", "昨天", tint = 0xFFFB7185),
    FakeConv("价格监控", "AirPods Pro 降到 ¥1,299", "昨天", tint = 0xFF4ADE80),
    FakeConv("备忘", "Neon.kt 的光晕再降一档", "周一", tint = 0xFF9DB4FF),
)

// 同 App TaskSnapshot.approval(): 高风险又没声明命令, 主键也要二次确认
private val DEPLOY = ChatApproval(
    id = "deploy-42", title = "部署到生产", command = "切换生产流量?", who = Who("dsh", "DSH", WhoKind.Agent, Color(0xFF34D3B4)),
    commandNote = "未声明命令", target = "web-prod", why = "镜像已推送, 健康检查通过", risk = ApprovalRisk.High,
    once = ApprovalOption("approve", "批准一次"), deny = ApprovalOption("reject", "拒绝"), more = listOf(ApprovalOption("later", "稍后再切")), confirmOnce = true,
)

/** 会话头像: App 里是群头像 (首字 + 群色), 这里用 kit 的 ChatAvatar。 */
@Composable
private fun ConvFace(r: FakeConv) = ChatAvatar(Who(r.title, r.title, WhoKind.Person, Color(r.tint)), META_LEAD)

@Composable
private fun ConvRow(r: FakeConv) {
    MetaRow(
        r.title, r.preview, status = r.time, dim = r.muted,
        lead = { ConvFace(r) },
        end = {
            when {
                r.unread > 0 -> CountChip(r.unread)
                r.pinned -> Icon("pin", Aioa.colors.textSecondary, 14.dp)
            }
        },
    )
}

/** S01 总线根: 顶栏 + 会话列表 (系统行插在置顶之后) + 镜头条 + 总线台 (托盘 + 搜索井 + 站键)。 */
@Composable
fun BusRootPage(trayOpen: Boolean, unreadLens: Boolean = false) {
    val rows = if (unreadLens) CONVS.filter { it.unread > 0 } else CONVS
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            BusTopBar("总线", "在线", online = true)
            Column(Modifier.fillMaxWidth()) {
                rows.forEachIndexed { i, r ->
                    if (!unreadLens && i == 2) MetaRow(
                        "系统", "电池优化没关", lead = { GlassGlyph("settings", Aioa.colors.textSecondary) }, end = { CountChip(2) },
                    )
                    ConvRow(r)
                }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
            val lenses = listOf(BusLens("ALL", "全部"), BusLens("TALK", "对话"), BusLens("RUNNING", "运行中", 2), BusLens("SOURCE", "来源"))
            LensBar(lenses, if (unreadLens) "TALK" else "ALL", {}, {}, filtering = unreadLens)
            BusDesk(
                listOf(BusKey("p", "参与者", "users", {}), BusKey("r", "资源", "server", {}), BusKey("m", "我", "user", {})),
                {},
                tray = { if (trayOpen) TrayOpen() else TrayStrip(3, "bot", "DSH 请求部署到生产", "高风险 · 1 分钟前", {}) },
            )
        }
    }
}

/** 托盘展开: 头行 + 第一件 (审批卡, S04) + 下一件提示。 */
@Composable
private fun TrayOpen() {
    Column(Modifier.fillMaxWidth()) {
        TrayHead(3, "1 / 3", {}, {}, "仅本机", lit = false)
        Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { ChatApprovalCard(DEPLOY, {}) }
        Text("下一件 · @我: Alice 问备份脚本 ›", Aioa.colors.textSecondary, 12, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp))
    }
}

/** S14 我 根页: 账号卡 + 分组, 行是 40 玻璃图标块 + 标题 + 右侧当前值。 */
@Composable
fun MeRootPage() {
    val c = Aioa.colors
    PageFrame("我", {}, gap = 24.dp) {
        ListGroup {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ChatAvatar(Who("me", "恒心", WhoKind.Me, Color(0xFF9DB4FF)), 48.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("恒心 · 主人", c.text, 17, weight = FontWeight.SemiBold)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Dot(c.success)
                        Text("aioa.example.com · 在线", c.textSecondary, 13)
                    }
                }
                TopBarRound("chevrons-up-down", false) {}
            }
        }
        MeGroup("总线", listOf("bell" to ("通知" to "已开"), "activity" to ("来源" to "6 个"), "plug" to ("集成" to ""), "link" to ("共享" to "1 条邀请")))
        MeGroup("插件", listOf("puzzle" to ("插件" to "已装 · 市场"), "layout-dashboard" to ("工作区" to "4 个")))
        MeGroup("设备与服务器", listOf("server" to ("服务器" to "aioa.example.com"), "globe" to ("代理" to "直连"), "hard-drive" to ("存储" to "用量与路由"), "monitor" to ("系统" to "待设置")))
        MeGroup("外观与关于", listOf("palette" to ("外观" to "壁纸与样式"), "download" to ("更新" to "0.1.512"), "circle-dot" to ("关于" to "")))
    }
}

@Composable
private fun MeGroup(title: String, rows: List<Pair<String, Pair<String, String>>>) {
    // 同 App SettingsGroup: 小标题 13 次要色在外, 行 = NavRow (MetaRow 状态位放当前值)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.padding(start = 16.dp)) { Text(title, Aioa.colors.textSecondary, 13, weight = FontWeight.Medium) }
        ListGroup { rows.forEach { (icon, tv) -> MetaRow(tv.first, status = tv.second, lead = { GlassGlyph(icon) }, end = { MetaChevron() }) } }
    }
}
