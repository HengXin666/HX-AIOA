package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.LocalMascot
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.page
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CountUp
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap

// 群聊设置 / 成员 / Agent 设置共用的小件, 照画廊 GroupInfoDemo 搬过来
internal const val ICON_NEXT = "chevron-right"
private val TILE = 52.dp

/** 群聊设置里叠的子页: 成员与 Agent, Agent 设置, 查找记录, 群文件, 精选。 */
sealed interface GsPage {
    data class Members(val agents: Boolean = false) : GsPage
    data class Agent(val keyId: String) : GsPage
    data object Search : GsPage
    data object Files : GsPage
    data object Picks : GsPage
}

/** 子页栈: 返回只退一级, 退到根就交给外层 (群会话)。 */
data class GsStack(val pages: List<GsPage> = emptyList()) {
    val top: GsPage? get() = pages.lastOrNull()
    val canBack: Boolean get() = pages.isNotEmpty()
    fun push(p: GsPage): GsStack = if (top == p) this else GsStack(pages + p)
    fun pop(): GsStack = GsStack(pages.dropLast(1))
}

/** 子页顶栏: Kit 页头 (返回, 标题与小字), 右边可选圆形菜单钮, 下面一道分隔线。 */
@Composable
internal fun GiBar(title: String, sub: String, onBack: () -> Unit, right: String = "", onRight: () -> Unit = {}) {
    Column {
        PageBar(title, onBack, sub = sub) { if (right.isNotEmpty()) TopBarRound(right, false, onRight) }
        Hairline()
    }
}

/** 子页骨架: 顶栏 + 可滚动的一列。 */
@Composable
internal fun GiPage(title: String, sub: String, onBack: () -> Unit, right: String = "", onRight: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(Aioa.colors.page)) {
        GiBar(title, sub, onBack, right, onRight)
        Column(Modifier.weight(1f).imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp)) {
            content()
            Spacer(Modifier.height(24.dp))
        }
    }
}

/** 资料行: 左标题, 右当前值 + 箭头; 不能改时不画箭头。 */
@Composable
internal fun GiValue(label: String, value: String, divider: Boolean, onClick: (() -> Unit)?) {
    val c = Aioa.colors
    HomeRow(label, divider = divider, onClick = onClick, end = {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (value.isNotEmpty()) Text(value, c.textSecondary, 14, Modifier.padding(start = 24.dp))
            if (onClick != null) Icon(ICON_NEXT, c.textSecondary, 14.dp)
        }
    })
}

@Composable
internal fun GiToggle(label: String, on: Boolean, divider: Boolean, sub: String = "", enabled: Boolean = true, set: (Boolean) -> Unit) {
    HomeRow(label, sub, divider = divider, onClick = { if (enabled) set(!on) }, end = { FlatSwitch(on, enabled, set) })
}

/** 危险操作行: 红字, 上面一道细线 (第一行不画)。 */
@Composable
internal fun GiDanger(label: String, divider: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().pointerTap(onClick)) {
        if (divider) Hairline(Modifier.padding(start = 14.dp))
        Text(label, c.danger, 15, Modifier.padding(14.dp), weight = FontWeight.Medium)
    }
}

@Composable
internal fun GiStat(n: Int, label: String, modifier: Modifier) {
    val c = Aioa.colors
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        CountUp(n, 22, c.text, delayMs = 200)
        Text(label, c.textSecondary, 12)
    }
}

/** 成员横排末尾的虚线框 "邀请"。 */
@Composable
internal fun InviteTile(onClick: () -> Unit) {
    val c = Aioa.colors
    val line = c.border
    Column(Modifier.width(60.dp).pointerTap(onClick), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.size(TILE).drawBehind {
                drawRoundRect(line, cornerRadius = CornerRadius(14.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))))
            },
            contentAlignment = Alignment.Center,
        ) { Icon("user-plus", c.textSecondary, 20.dp) }
        Text("邀请", c.textSecondary, 12)
    }
}

/**
 * Agent 的头像: 主人给这个来源 (sid) 设了图片头像 (#121) 就用图片; 否则认得出品牌 (名字里的 claude / codex ...) 用品牌头像,
 * 再不然用吉祥物 (按 sid 固定一张)。不用通用机器人图标。
 */
@Composable
internal fun AgentGlyph(name: String?, size: Int = 36, sid: String? = null) {
    if (sid != null && com.hengxin.aioa.ui.chat.Senders.avatarOf(sid) != null) {
        com.hengxin.aioa.ui.chat.SenderFace(sid, "", size.dp, agent = true)
        return
    }
    val brand = brandOf(name, sid)
    val mascot = LocalMascot.current
    when {
        brand != null -> BrandAvatar(brand, size.dp)
        mascot != null -> mascot(sid ?: name.orEmpty(), size.dp)
        else -> GlassGlyph("user", Aioa.colors.textSecondary, size.dp)
    }
}

@Composable
internal fun Quick(icon: String, label: String, modifier: Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    Panel(modifier.pointerTap(onClick)) {
        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(icon, c.text, 20.dp)
            Text(label, c.textSecondary, 12)
        }
    }
}

/** 空状态或说明的一行小字。 */
@Composable
internal fun GiNote(text: String, color: Color = Aioa.colors.textSecondary) {
    Text(text, color, 13, Modifier.padding(horizontal = 14.dp, vertical = 12.dp), maxLines = 4)
}
