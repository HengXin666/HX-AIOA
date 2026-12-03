package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** S14 我 根页: 账号卡 + 分组, 行是 40 玻璃图标块 + 标题 + 右侧当前值。 */
@Composable
fun MeRootPage() {
    val c = Aioa.colors
    // 同 App SettingsLiuli: 琉璃画法, 页面登记在壁纸取样源的 CONTENT_LAYER 上
    val backdrop = LocalBackdrop.current
    CompositionLocalProvider(LocalLiuli provides true) { Box(if (backdrop != null) Modifier.fillMaxSize().glassBackdrop(backdrop, CONTENT_LAYER) else Modifier.fillMaxSize()) {
    PageFrame("我", {}, gap = 24.dp) {
        // 同 App AccountCard: kit MetaRow + 账号头像 (SelfAvatar, 这里用吉祥物图代替), 在线状态在右侧状态位 (语义色)
        MeGlass {
            MetaRow(
                "恒心 · 主人", "aioa.example.com", status = "在线", statusColor = c.success,
                lead = { ConvAvatar(mascot(0), "恒", size = 48.dp) },
                end = { TopBarRound("chevrons-up-down", false) {} },
            )
        }
        MeGroup("总线", listOf("bell" to ("通知" to "已开"), "activity" to ("来源" to "6 个"), "plug" to ("集成" to ""), "link" to ("共享" to "1 条邀请")))
        MeGroup("插件", listOf("puzzle" to ("插件" to "已装 · 市场"), "layout-dashboard" to ("工作区" to "4 个")))
        MeGroup("设备与服务器", listOf("server" to ("服务器" to "aioa.example.com"), "globe" to ("代理" to "直连"), "hard-drive" to ("存储" to "用量与路由"), "monitor" to ("系统" to "待设置")))
        MeGroup("外观与关于", listOf("palette" to ("外观" to "壁纸与样式"), "download" to ("更新" to "0.1.512"), "circle-dot" to ("关于" to "")))
    }
    } }
}

/** 同 App GlassGroup (settings/SettingsGlass.kt): 琉璃停靠卡 = liuliShadow + liuli, 圆角 Liuli.radius。 */
@Composable
private fun MeGlass(content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Liuli.radius)
    Column(Modifier.fillMaxWidth().liuliShadow(shape).liuli(shape), content = content)
}

@Composable
private fun MeGroup(title: String, rows: List<Pair<String, Pair<String, String>>>) {
    // 同 App SettingsGroup: 小标题 13 次要色在外, 琉璃停靠卡里行 = NavRow (MetaRow 状态位放当前值)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.padding(start = 16.dp)) { Text(title, Aioa.colors.textSecondary, 13, weight = FontWeight.Medium) }
        MeGlass { rows.forEach { (icon, tv) -> MetaRow(tv.first, status = tv.second, lead = { GlassGlyph(icon) }, end = { MetaChevron() }) } }
    }
}
