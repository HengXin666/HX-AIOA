package com.hengxin.aioa.kit

import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawBehind
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp

/**
 * 首页的一个 "空间": 日常, 开发, 服务器, 点子待办是内置的, 插件也可以加 (plugin 为插件 id)。
 * pinned 的出现在顶部切换条, 其余收进侧栏的 "更多"。
 */
data class HomeSpace(
    val id: String,
    val title: String,
    val icon: String,
    val hint: String = "",
    val badge: Int = 0,
    val plugin: String? = null,
    val pinned: Boolean = true,
    /** 插件空间对顶部标签的提示 (primary / auto / none), 内置页面为空。 */
    val tab: String? = null,
    /** 侧栏树形 (#167): 子页, 点名字进本页, 点右边箭头展开; 顶部标签不显示子页 */
    val children: List<HomeSpace> = emptyList(),
)

/** 侧栏里的固定入口 (消息, Agent, 资源...) 或底部工具钮。 */
data class SideLink(val key: String, val title: String, val icon: String, val badge: Int = 0)

/** 侧栏 "最近" 里的一个群或会话; avatar 为真实头像 (#147), 为空时画中性人形。 */
data class SideRecent(
    val key: String, val title: String, val sub: String, val unread: Int = 0,
    val avatar: (@Composable () -> Unit)? = null,
)

/** 侧栏头部的账号: 名字, 连的服务端, 是否在线。 */
/** 侧栏账号头 (#139): 我的头像与昵称, 下面一行连接状态与服务器; avatar 为空时画中性人形。 */
data class SideAccount(val name: String, val server: String, val online: Boolean, val avatar: (@Composable () -> Unit)? = null)

/** 点按, 不带缩放动效 (列表行用; 卡片才用 pressable)。 */
fun Modifier.pointerTap(onTap: () -> Unit): Modifier = this.then(
    Modifier.pointerInput(onTap) { detectTapGestures(onTap = { onTap() }) },
)

private val ROW_SHAPE = RoundedCornerShape(10.dp)
private const val MORE_KEY = "#more"

/** 侧栏 "最近" 的头像边长 (dp), 调用方传真实头像时用同一尺寸。 */
const val RECENT_AVATAR = 28

/** Telegram 结构 + ChatGPT 样子的侧栏: 账号头, 搜索, 固定入口, 空间 (可编辑), 最近, 底部工具钮。 */
@Composable
fun HomeSidebar(
    account: SideAccount,
    links: List<SideLink>,
    spaces: List<HomeSpace>,
    recents: List<SideRecent>,
    tools: List<SideLink>,
    selected: String,
    onSelect: (String) -> Unit,
    onEditSpaces: () -> Unit,
    onAccount: () -> Unit,
    modifier: Modifier = Modifier,
    // 点搜索框 (#139): 打开搜索页; 为 null 时搜索框只是摆设 (画廊)
    onSearch: (() -> Unit)? = null,
) {
    val c = Aioa.colors
    Column(modifier.fillMaxSize().background(c.sidebar)) {
        AccountHead(account, onAccount)
        Row(
            Modifier.padding(horizontal = 12.dp, vertical = 6.dp).fillMaxWidth().height(40.dp).clip(RoundedCornerShape(12.dp))
                .background(c.surface).then(if (onSearch != null) Modifier.pointerTap(onSearch) else Modifier).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon("search", c.textSecondary, 17.dp)
            Text("搜索群, 会话与消息", c.textSecondary, 14)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp)) {
            links.forEach { SideRow(it.icon, it.title, it.badge, it.key == selected) { onSelect(it.key) } }
            SectionHead("空间", "编辑", onEditSpaces)
            val pinned = spaces.filter { it.pinned }
            pinned.forEach { s -> SpaceTree(s, selected, onSelect) }
            val rest = spaces.size - pinned.size
            if (rest > 0) SideRow("layers", "更多空间", rest, false, muted = true) { onSelect(MORE_KEY) }
            if (recents.isNotEmpty()) {
                SectionHead("最近", "", null)
                recents.forEach { r -> RecentRow(r, r.key == selected) { onSelect(r.key) } }
            }
            Spacer(Modifier.height(12.dp))
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.border.copy(alpha = 0.5f)))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            tools.forEach { t ->
                Row(
                    Modifier.weight(1f).height(40.dp).clip(ROW_SHAPE).pointerTap { onSelect(t.key) },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                ) {
                    Icon(t.icon, c.textSecondary, 17.dp)
                    Text(t.title, c.textSecondary, 13)
                }
            }
        }
    }
}

@Composable
private fun AccountHead(a: SideAccount, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 14.dp, bottom = 6.dp).clip(RoundedCornerShape(12.dp))
            .pointerTap(onClick).padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        a.avatar?.invoke() ?: KitAvatar(a.name, 40.dp, Face.Person(null))
        Column(Modifier.weight(1f)) {
            Text(a.name, c.text, 16, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(if (a.online) c.success else c.textSecondary))
                Text(listOf(if (a.online) "已连接" else "未连接", a.server).filter { it.isNotEmpty() }.joinToString(" · "), c.textSecondary, 12, maxLines = 1)
            }
        }
        Icon("chevrons-up-down", c.textSecondary, 16.dp)
    }
}

@Composable
private fun SectionHead(title: String, action: String, onAction: (() -> Unit)?) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 6.dp, top = 18.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, c.textSecondary, 13, Modifier.weight(1f), weight = FontWeight.Medium)
        if (onAction != null) Text(action, c.textSecondary, 13, Modifier.clip(ROW_SHAPE).pointerTap(onAction).padding(4.dp))
    }
}

@Composable
private fun SideRow(icon: String, title: String, badge: Int, on: Boolean, muted: Boolean = false, small: Boolean = false, onClick: () -> Unit) {
    val c = Aioa.colors
    val tint = if (muted) c.textSecondary else c.text
    Row(
        Modifier.fillMaxWidth().clip(ROW_SHAPE).background(rowFill(on)).pointerTap(onClick)
            .padding(horizontal = 10.dp, vertical = if (small) 8.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, tint, if (small) 16.dp else 19.dp)
        Text(title, tint, if (small) 14 else 15, Modifier.weight(1f))
        PopCount(badge)
    }
}

// 有子页的空间: 展开状态按 id 记住; 当前选中的是它或它的子页时默认展开
@Composable
private fun SpaceTree(s: HomeSpace, selected: String, onSelect: (String) -> Unit) {
    val c = Aioa.colors
    if (s.children.isEmpty()) return SpaceRow(s, s.id == selected, { onSelect(s.id) })
    var open by rememberSaveable(s.id) { mutableStateOf(s.id == selected || s.children.any { it.id == selected }) }
    val turn by animateFloatAsState(if (open) 90f else 0f, hxSpec(HxMotion.snappy()), label = "tree-turn")
    SpaceRow(s, s.id == selected, { onSelect(s.id) }) {
        Box(Modifier.size(30.dp).clip(ROW_SHAPE).pointerTap { open = !open }, contentAlignment = Alignment.Center) {
            Icon("chevron-right", c.textSecondary, 16.dp, Modifier.graphicsLayer { rotationZ = turn })
        }
    }
    AnimatedVisibility(open, enter = kitRevealIn(), exit = kitRevealOut()) {
        Column(Modifier.padding(start = 22.dp).drawBehind {
            // 树的竖线
            drawRect(c.border.copy(alpha = 0.7f), topLeft = androidx.compose.ui.geometry.Offset(0f, 4f), size = androidx.compose.ui.geometry.Size(1.dp.toPx(), size.height - 8f))
        }.padding(start = 8.dp)) {
            s.children.forEach { k -> SideRow(k.icon, k.title, k.badge, k.id == selected, small = true) { onSelect(k.id) } }
        }
    }
}


@Composable
private fun SpaceRow(s: HomeSpace, on: Boolean, onClick: () -> Unit, trailing: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(ROW_SHAPE).background(rowFill(on)).pointerTap(onClick)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier.size(30.dp).clip(RoundedCornerShape(8.dp)).background(if (on) c.surfaceAlt else c.surface),
            contentAlignment = Alignment.Center,
        ) { Icon(s.icon, c.text, 16.dp) }
        Column(Modifier.weight(1f)) {
            Text(s.title, c.text, 15)
            if (s.hint.isNotEmpty()) Text(s.hint, c.textSecondary, 12)
        }
        if (s.plugin != null) Text("插件", c.textSecondary, 11, Modifier.clip(RoundedCornerShape(5.dp)).background(c.surfaceAlt).padding(horizontal = 5.dp, vertical = 1.dp))
        PopCount(s.badge)
        trailing?.invoke()
    }
}

@Composable
private fun RecentRow(r: SideRecent, on: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(ROW_SHAPE).background(rowFill(on)).pointerTap(onClick)
            .padding(horizontal = 9.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        r.avatar?.invoke() ?: KitAvatar(r.key, RECENT_AVATAR.dp, Face.Other())
        Column(Modifier.weight(1f)) {
            Text(r.title, c.text, 14)
            Text(r.sub, c.textSecondary, 12)
        }
        PopCount(r.unread)
    }
}

/** 点中间标题弹出的空间切换 (ChatGPT 的模型选择): 每项有说明, 当前项打勾, 底部管理入口。 */
@Composable
fun SpaceSwitcher(
    visible: Boolean,
    spaces: List<HomeSpace>,
    selected: String,
    onPick: (String) -> Unit,
    onManage: () -> Unit,
    onDismiss: () -> Unit,
    offset: IntOffset,
) {
    val entries = spaces.map { MenuEntry(it.id, it.title, it.icon, hint = if (it.id == selected) "✓" else it.plugin?.let { "插件" } ?: "") } +
        MenuEntry(MANAGE_KEY, "管理空间与排序", "sliders-horizontal", divider = true)
    DropMenu(
        visible = visible,
        entries = entries,
        onPick = { if (it.key == MANAGE_KEY) onManage() else onPick(it.key) },
        onDismiss = onDismiss,
        alignment = Alignment.TopCenter,
        offset = offset,
        width = 280.dp,
    )
}

private const val MANAGE_KEY = "#manage"

/** 底部输入条: 记点子或交给 Agent, 圆角矩形, 发送键是圆角方块 (不用正圆)。 */
@Composable
fun HomeComposer(placeholder: String, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(
        modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).clip(RoundedCornerShape(22.dp))
            .background(c.surface).border(1.dp, c.border, RoundedCornerShape(22.dp)).padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon("plus", c.text, 20.dp) }
        Text(placeholder, c.textSecondary, 15, Modifier.weight(1f))
        Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon("mic", c.text, 19.dp) }
        Box(
            Modifier.size(36.dp).clip(RoundedCornerShape(12.dp)).background(c.accent),
            contentAlignment = Alignment.Center,
        ) { Icon("arrow-up", c.onAccent, 19.dp) }
    }
}

/** 侧栏行的底色: 选中 surface, 否则侧栏色; 切换走 color 补间 (motion.md 1.3)。 */
@Composable
private fun rowFill(on: Boolean): androidx.compose.ui.graphics.Color {
    val c = Aioa.colors
    val k by animateColorAsState(if (on) c.surface else c.sidebar, hxSpec(HxMotion.color()), label = "side-row")
    return k
}

/** 会显隐的 [CountChip]: 出现 0.6 -> 1 snappy, 消失缩回 (motion.md 3.9); 首次组合直接是终态, 停稳时不套动画图层。 */
@Composable
internal fun PopCount(n: Int) {
    val vis = androidx.compose.runtime.remember { androidx.compose.animation.core.MutableTransitionState(n > 0) }
    vis.targetState = n > 0
    val keep = androidx.compose.runtime.remember { IntArray(1) }
    if (n > 0) keep[0] = n
    if (vis.isIdle) { if (vis.currentState) CountChip(keep[0]) }
    else AnimatedVisibility(vis, enter = kitPopIn(HxMotion.BADGE_SCALE), exit = kitPopOut(HxMotion.BADGE_SCALE)) { CountChip(keep[0]) }
}
