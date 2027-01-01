package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

/** S14 我 根页: 账号卡 + 分组, 行是 40 玻璃图标块 + 标题 + 右侧当前值。 */
@Composable
fun MeRootPage() {
    val c = Aioa.colors
    // 同 App MeHost: 琉璃页根
    LiuliPage {
    PageFrame("我", {}, gap = 24.dp) {
        // 同 App AccountCard: kit KitRow + 账号头像 (SelfAvatar, 这里用吉祥物图代替), 在线状态在右侧状态位 (语义色)
        ListGroup {
            KitRow(
                "恒心 · 主人", "aioa.example.com", status = "在线", statusColor = c.success,
                lead = { KitAvatar("恒", 48.dp, Face.Person(samplePhoto(0))) },
                end = { TopBarRound("chevrons-up-down", false) {} },
            )
        }
        MeGroup("总线", listOf("bell" to ("通知" to "已开"), "activity" to ("来源" to "6 个"), "plug" to ("集成" to ""), "key-round" to ("外接令牌" to "2 个"), "link" to ("共享" to "1 条邀请")))
        MeGroup("插件", listOf("puzzle" to ("插件" to "已装 · 市场"), "layout-dashboard" to ("工作区" to "4 个")))
        MeGroup("设备与服务器", listOf("server" to ("服务端" to "aioa.example.com"), "globe" to ("代理" to "直连"), "key-round" to ("网站与登录" to "内置浏览器"), "hard-drive" to ("存储" to "用量与路由"), "monitor" to ("系统权限" to "待设置")))
        // 同 App MeRoot (#2601): 主人看到的 管理 5 行, 维护 收调试模式与域迁成项目; 每组不超过 5 行
        MeGroup("管理", listOf("user" to ("成员与邀请" to ""), "folder" to ("工作区" to "1 个待审批"), "gauge" to ("CF 总览" to ""), "bell" to ("系统发送者" to ""), "scroll-text" to ("提示词" to "只读")))
        MeGroup("维护", listOf("file-text" to ("调试模式" to ""), "folder" to ("域迁成项目" to "")))
        MeGroup("外观与关于", listOf("palette" to ("外观" to "壁纸与样式"), "download" to ("更新" to "0.1.512"), "circle-dot" to ("关于" to "")))
    }
    }
}

@Composable
private fun MeGroup(title: String, rows: List<Pair<String, Pair<String, String>>>) {
    // 同 App SettingsGroup: 小标题 13 次要色在外, 琉璃停靠卡里行 = NavRow (KitRow 状态位放当前值)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.padding(start = 16.dp)) { Text(title, Aioa.colors.textSecondary, 13, weight = FontWeight.Medium) }
        ListGroup { rows.forEach { (icon, tv) -> KitRow(tv.first, status = tv.second, lead = { GlassGlyph(icon) }, end = { MetaChevron() }) } }
    }
}
