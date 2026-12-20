package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.KitMenuBox
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.LiuliPage
import com.hengxin.aioa.kit.ListGroup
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.CountUp
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.KitInlineEdit

// 群聊设置 / 成员 / Agent 设置共用的小件, 照画廊 GroupInfoDemo 搬过来
internal const val ICON_NEXT = "chevron-right"
private val TILE = 52.dp

/** 群聊设置里叠的子页: 成员与 Agent, Agent 设置, 查找记录, 群文件, 群相册 (#691), 精选, 接入 Agent (#534)。 */
sealed interface GsPage {
    data class Members(val agents: Boolean = false) : GsPage
    data class Agent(val keyId: String) : GsPage
    data object Search : GsPage
    data object Files : GsPage
    data object Album : GsPage
    data object Picks : GsPage
    data object Connect : GsPage
    // 议题列表 (#833), 与群顶栏 "议题 N" 同一页
    data object Topics : GsPage
}

/** 子页栈: 返回只退一级, 退到根就交给外层 (群会话)。 */
data class GsStack(val pages: List<GsPage> = emptyList()) {
    val top: GsPage? get() = pages.lastOrNull()
    val canBack: Boolean get() = pages.isNotEmpty()
    fun push(p: GsPage): GsStack = if (top == p) this else GsStack(pages + p)
    fun pop(): GsStack = GsStack(pages.dropLast(1))

    /** 返回键: 退一级; 接入 Agent 页例外, 只有它右上的关闭能关 (#534, 主人: "只能点击关闭才能关闭, 需小心误触")。 */
    fun back(): GsStack = if (top == GsPage.Connect) this else pop()
}

/** 子页顶栏: Kit PageBar (返回方块 + 左对齐标题与小字, 同设置页与首页顶栏), 右边可选圆钮。 */
@Composable
internal fun GiBar(title: String, sub: String, onBack: () -> Unit, right: String = "", onRight: () -> Unit = {}) {
    PageBar(title, onBack, sub = sub, action = right.takeIf { it.isNotEmpty() }?.let { PageAction(it, it, onClick = onRight) })
}

/** 子页骨架: 顶栏 + 可滚动的一列 (页边距同 PageFrame)。 */
@Composable
internal fun GiPage(title: String, sub: String, onBack: () -> Unit, right: String = "", onRight: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    LiuliPage {
        Column(Modifier.fillMaxSize().background(Aioa.colors.page)) {
            GiBar(title, sub, onBack, right, onRight)
            Column(Modifier.weight(1f).imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp)) {
                content()
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

/** 一组: 小标题 (空串不画) + KitRowGroup 板, 行间不画线 (布局 v2)。 */
@Composable
internal fun GiSection(title: String, count: Int = 0, action: String = "", onAction: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    if (title.isNotEmpty()) SectionTitle(title, count, action = action, onAction = onAction) else Spacer(Modifier.height(16.dp))
    KitRowGroup(content = content)
}

/** 资料行: 左标题, 右当前值 + 箭头; 不能改时不画箭头。divider 只为旧调用点保留, 行间不再画线。 */
@Composable
@Suppress("UNUSED_PARAMETER")
internal fun GiValue(label: String, value: String, divider: Boolean, onClick: (() -> Unit)?) {
    KitRow(label, status = value, end = if (onClick != null) ({ MetaChevron() }) else null, onClick = onClick)
}

/** 就地改的值行 (#535, 同 Web 群资料): 点了原地换成 KitInlineEdit; startEditing 给长按菜单 "重命名" 直达用。 */
@Composable
internal fun GiEdit(label: String, value: String, enabled: Boolean, startEditing: Boolean = false, allowEmpty: Boolean = false, placeholder: String = "", validate: (String) -> String? = { null }, ghost: String = "", sub: String = "", shown: (String) -> String = { it }, onSave: suspend (String) -> Unit) {
    var editing by remember { mutableStateOf(startEditing && enabled) }
    val open: (() -> Unit)? = if (enabled) ({ editing = true }) else null
    if (editing) KitInlineEdit(value, onSave, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), editing = true, onEditingChange = { editing = it }, validate = validate, allowEmpty = allowEmpty, placeholder = placeholder, label = label)
    else if (ghost.isEmpty() && sub.isEmpty()) GiValue(label, value, false, open)
    // 没填时灰显继承来的值 (ghost, #845), 次行写来源与怎么覆盖
    else KitRow(label, sub, status = if (value.isEmpty()) ghost else shown(value), statusColor = if (value.isEmpty()) Aioa.colors.textTertiary else null, subLines = 3, end = if (open != null) ({ MetaChevron() }) else null, onClick = open)
}

@Composable
@Suppress("UNUSED_PARAMETER")
internal fun GiToggle(label: String, on: Boolean, divider: Boolean, sub: String = "", enabled: Boolean = true, set: (Boolean) -> Unit) {
    KitRow(label, sub, subLines = 3, onClick = { if (enabled) set(!on) }, end = { FlatSwitch(on, enabled, onChange = set) })
}

/** 危险操作行: 红字, 行间不画线。 */
@Composable
@Suppress("UNUSED_PARAMETER")
internal fun GiDanger(label: String, divider: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().pointerTap(onClick)) {
        if (divider) Hairline(Modifier.padding(start = 14.dp))
        Text(label, c.danger, 15, Modifier.padding(14.dp), weight = FontWeight.Medium)
    }
}

/** 成员横排末尾的虚线框 + (#534, 主人: "在群聊里面接入 Agent, 你直接让用户去点那个加号"): 菜单 邀请成员 / 接入 Agent; 只能接 Agent 时直接打开接入页。 */
@Composable
internal fun AddTile(invite: Boolean, agents: Boolean, onInvite: () -> Unit, onAgent: () -> Unit) {
    val c = Aioa.colors
    val line = c.border
    val items = { listOf(KitMenuItem("邀请成员", "user-plus", hidden = !invite, onClick = onInvite), KitMenuItem(com.hengxin.aioa.Constants.CONNECT_AGENT, "agent", hidden = !agents, onClick = onAgent)) }
    KitMenuBox(items) { open ->
        Column(Modifier.width(60.dp).pointerTap { if (invite) open() else onAgent() }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(
                Modifier.size(TILE).drawBehind {
                    drawRoundRect(line, cornerRadius = CornerRadius(14.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))))
                },
                contentAlignment = Alignment.Center,
            ) { Icon("plus", c.textSecondary, 20.dp) }
            Text("添加", c.textSecondary, 12)
        }
    }
}

/** Agent 的头像: 主人给这个来源 (sid) 设了图片头像 (#121) 就用图片; 否则品牌头像 (brandOf), 没有品牌时中性人形 (KitAvatar); 一律圆形, 不用通用机器人图标。 */
@Composable
internal fun AgentGlyph(name: String, size: Int = 36, sid: String? = null) {
    if (sid != null && com.hengxin.aioa.ui.chat.Senders.avatarOf(sid) != null) {
        com.hengxin.aioa.ui.chat.SenderFace(sid, "", size.dp, agent = true)
        return
    }
    val brand = brandOf(name, sid)
    KitAvatar(sid ?: name, size.dp, com.hengxin.aioa.kit.Face.Agent(brand))
}

/** 空状态或说明的一行小字。 */
@Composable
internal fun GiNote(text: String, color: Color = Aioa.colors.textSecondary) {
    Text(text, color, 13, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), maxLines = 4)
}
