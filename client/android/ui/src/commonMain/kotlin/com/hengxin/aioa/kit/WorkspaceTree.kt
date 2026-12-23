// HX-UI: Tree。切换弹层的项目树 (#309, 主人 2026-12-05 "要以那种树形的方式呈现"): 工作区 → 项目两层, 展开 / 收起; 域和群在进项目后的首页里。
// 主次靠大小分: 工作区行 56 高, 圆形图标 40, 标题 17 半粗; 项目行缩进, 48 高, 圆形图标 28, 标题 15。树顶固定行 (私聊) 与工作区同级同大小。
// 每个工作区收起时只露 星标 + 当前 + 最近活跃前 3 个 (同 Web 侧栏 #399), 其余在 "更多" 行后面, 点开全部。
// 头像只画设的那张: 自选图片 (img: / svg:, 宿主经 LocalIconImage 给) 或早先选的图标库名字, 没设画该类中性图形 (PlaceGlyph, 与 Web 同值, #457); 全圆, 不配吉祥物, 不画首字。
// 排法照 qqnt-liuli-theme 联系人分组头 (layout.css 480-497: 圆角 10, 外边距 0 6, 按下 brand 8%); 选中 = 主色淡底 + ✓ + 品牌微光, 无光条; 未读 = 名字加粗 + 未读数 (不带光圈)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

private val PAD = 20.dp
private val ROW_MARGIN = 6.dp
private val ROW_PAD = 14.dp
private val WS_FACE = META_LEAD
private val PROJECT_FACE = 28.dp
private val PROJECT_ROW = AioaSize.touch
private val MORE_ROW = 40.dp
// 项目图标的圆心对齐工作区标题的起点: ROW_PAD + WS_FACE + 间距 12 - PROJECT_FACE / 2
private val INDENT = 52.dp
private val TAIL = 40.dp
private val MONO_INSET = 6.dp
private val PLUGIN_LEAD = 36.dp

/** 每个工作区收起时露出几个最近活跃的项目 (星标与当前另算)。 */
const val WS_TOP = 3

/** 弹层顶部页签。 */
enum class WsTab(val label: String) { PROJECTS("项目"), PLUGINS("插件") }

/** 项目树的筛选, 与页签同一行靠右: 全部 = 树原样; 星标只留星标的项目; 最近只留有消息的, 按最近活跃倒序。 */
enum class WsFilter(val label: String) { ALL("全部"), STARRED("星标"), RECENT("最近") }

/**
 * 一个项目行 (树顶固定行也是它)。icon 是自选图标引用, 空就画项目图形; note 是次行 (群数, 未加入); tag 是可见性标签; pending 显示 "等审批";
 * starable 为假时不画星; latest 给 "最近活跃" 排序; unread 是项目里我的未读合计。
 */
data class WsProject(
    val id: String,
    val name: String,
    val icon: String,
    val note: String,
    val tag: String? = null,
    val pending: Boolean = false,
    val joined: Boolean = true,
    val starred: Boolean = false,
    val starable: Boolean = true,
    val current: Boolean = false,
    val latest: Long = 0L,
    val unread: Int = 0,
)

/** 一个工作区: icon 是自选图标引用 (协议 WorkspaceView.icon), 空就画工作区图形; manage 为真才有 ⋯ 菜单 (换图标, 工作区设置); 没有星标。 */
data class WsGroup(val id: String, val name: String, val projects: List<WsProject>, val icon: String = "", val manage: Boolean = false)

/** 整棵树: 固定行在上, 再是各工作区。 */
data class WsTree(val fixed: List<WsProject>, val groups: List<WsGroup>)

/** 插件页签的一行: 插件空间, 平铺。 */
data class WsPlugin(val id: String, val title: String, val icon: String, val note: String)

/** 一个工作区收起时的两段: shown 是 星标 + 当前 + 其余里最近活跃的前 top 个, hidden 进 "更多"; 两段都保持原顺序, 项目不会跳位。 */
data class WsFold(val shown: List<WsProject>, val hidden: List<WsProject>)

/** 按筛选取树: 全部原样; 其余每层只留符合的, 没剩项目的工作区不画。 */
fun wsVisible(tree: WsTree, filter: WsFilter): WsTree {
    if (filter == WsFilter.ALL) return tree
    fun keep(p: WsProject) = if (filter == WsFilter.STARRED) p.starred else p.latest > 0L
    fun pick(ps: List<WsProject>) = ps.filter(::keep).let { if (filter == WsFilter.RECENT) it.sortedByDescending { p -> p.latest } else it }
    return WsTree(pick(tree.fixed), tree.groups.map { it.copy(projects = pick(it.projects)) }.filter { it.projects.isNotEmpty() })
}

private fun emptyNote(filter: WsFilter) = when (filter) {
    WsFilter.ALL -> "还没有项目"
    WsFilter.STARRED -> "还没有星标的项目, 点行尾的星收藏"
    WsFilter.RECENT -> "最近没有活跃的项目"
}

fun wsFold(projects: List<WsProject>, top: Int = WS_TOP): WsFold {
    val recent = projects.filter { !it.starred && !it.current }.sortedByDescending { it.latest }.take(top).map { it.id }.toSet()
    val (shown, hidden) = projects.partition { it.starred || it.current || it.id in recent }
    return WsFold(shown, hidden)
}

/**
 * 项目页签的树: 固定行 + 每个工作区 (点行展开 / 收起, 长按或 ⋯ = 工作区菜单) + 它的项目 (点 = 进入, 长按 = 项目菜单, 星 = 星标)。
 * closed / expanded 是开始时收起的工作区与已点开 "更多" 的工作区 (截图用), 之后由树自己记。filter 不是全部时列出全部符合的, 不折叠。
 */
@Composable
fun WorkspaceTree(
    tree: WsTree,
    onPick: (String) -> Unit,
    onStar: (String) -> Unit,
    onLong: (String) -> Unit,
    onWorkspace: (String) -> Unit,
    closed: Set<String> = emptySet(),
    expanded: Set<String> = emptySet(),
    filter: WsFilter = WsFilter.ALL,
) {
    var shut by remember { mutableStateOf(closed) }
    var more by remember { mutableStateOf(expanded) }
    val shown = wsVisible(tree, filter)
    if (shown.fixed.isEmpty() && shown.groups.isEmpty()) KitQuiet(emptyNote(filter), Modifier.padding(horizontal = PAD, vertical = 12.dp))
    Column(Modifier.padding(top = 4.dp)) {
        shown.fixed.forEach { p -> TopProject(p, { onPick(p.id) }, { onStar(p.id) }) { onLong(p.id) } }
        shown.groups.forEach { g ->
            val open = g.id !in shut
            WsHead(g, open, { shut = if (open) shut + g.id else shut - g.id }) { onWorkspace(g.id) }
            // 组合循环里不用 return@forEach 跳过后面的件, 会让槽表错位 (#444)
            // 展开 / 收起与 "更多" 都是高度 smooth + 淡入淡出 (motion.md 2 卡片展开); 首次组合不播
            AnimatedVisibility(open, enter = kitRevealIn(), exit = kitRevealOut()) {
                Column {
                    val fold = if (filter == WsFilter.ALL) wsFold(g.projects) else WsFold(g.projects, emptyList())
                    val all = g.id in more
                    val folded = fold.hidden.map { it.id }.toSet()
                    g.projects.forEach { p ->
                        key(p.id) {
                            AnimatedVisibility(all || p.id !in folded, enter = kitRevealIn(), exit = kitRevealOut()) {
                                ProjectRow(p, { onPick(p.id) }, { onStar(p.id) }) { onLong(p.id) }
                            }
                        }
                    }
                    if (fold.hidden.isNotEmpty()) MoreRow(if (all) "收起" else "更多 ${fold.hidden.size} 个", all) { more = if (all) more - g.id else more + g.id }
                }
            }
        }
    }
}

/** 插件页签: 插件空间平铺, 点了推入它的页面或看板。 */
@Composable
fun PluginSpaces(items: List<WsPlugin>, onOpen: (String) -> Unit) {
    if (items.isEmpty()) KitQuiet("还没有插件空间", Modifier.padding(horizontal = PAD, vertical = 12.dp))
    Column(Modifier.padding(top = 4.dp)) {
        items.forEach { p ->
            TreeLine(false, { onOpen(p.id) }, null, AioaSize.row, ROW_PAD) {
                GlassGlyph(p.icon, Aioa.colors.text, PLUGIN_LEAD)
                Titles(p.title, p.note, AppleType.SUBHEAD, FontWeight.Medium, Modifier.weight(1f))
            }
        }
    }
}

/**
 * 工作区或项目的圆形头像: 自选图片 (img: 原色铺满, svg: 单色按字色着色放在薄涂圆里) 加载好了就画它, 否则画 kind 的图形 (选了图标库名字画那个名字)。
 */
@Composable
fun WsFace(icon: String, key: String, size: Dp, kind: PlaceKind = PlaceKind.PROJECT) {
    val img = if (IconRef.isCustom(icon)) LocalIconImage.current(icon) else null
    when {
        img != null && icon.startsWith(IconRef.MONO) -> Box(Modifier.size(size).liuliWash(CircleShape), contentAlignment = Alignment.Center) {
            Image(img, null, Modifier.size(size - MONO_INSET * 2), colorFilter = ColorFilter.tint(Aioa.colors.text))
        }
        img != null -> Image(img, null, Modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
        else -> PlaceGlyph(kind, size, icon.takeIf { it.isNotEmpty() && !IconRef.isCustom(it) })
    }
}

/** 工作区行: 大图标 | 名字 17 + "N 个项目" (收起且当前项目在里面时加 "· 当前 名字") | 收起箭头 | ⋯ (工作区菜单, 能管理才有, 长按同它)。点行展开 / 收起。 */
@Composable
private fun WsHead(g: WsGroup, open: Boolean, onToggle: () -> Unit, onMenu: () -> Unit) {
    val c = Aioa.colors
    val turn = liuliTurn(open)
    val unread = g.projects.sumOf { it.unread }
    TreeLine(false, onToggle, onMenu.takeIf { g.manage }, AioaSize.row, ROW_PAD, Modifier.padding(top = 4.dp)) {
        WsFace(g.icon, g.name, WS_FACE, PlaceKind.WORKSPACE)
        val here = g.projects.firstOrNull { it.current }?.takeIf { !open }
        Titles(g.name, "${g.projects.size} 个项目" + (here?.let { " · 当前 ${it.name}" } ?: ""), AppleType.HEADLINE, if (unread > 0) FontWeight.Bold else FontWeight.SemiBold, Modifier.weight(1f))
        PopBadge(if (open) 0 else unread, glow = false)
        Icon("chevron-down", c.textSecondary, 18.dp, Modifier.rotate(turn))
        if (g.manage) Box(Modifier.size(TAIL).clip(CircleShape).iconButton("${g.name} 工作区菜单", onMenu).pressState({}, onMenu), contentAlignment = Alignment.Center) {
            Icon("ellipsis", c.textSecondary, 18.dp)
        } else Spacer(Modifier.width(TAIL / 2))
    }
}

/** 树顶固定行 (私聊): 与工作区同级同大小, 点了直接进入。 */
@Composable
private fun TopProject(p: WsProject, onPick: () -> Unit, onStar: () -> Unit, onLong: () -> Unit) {
    TreeLine(p.current, onPick, onLong, AioaSize.row, ROW_PAD) {
        WsFace(p.icon, p.name, WS_FACE)
        Titles(p.name, p.note, AppleType.HEADLINE, titleWeight(p, FontWeight.SemiBold), Modifier.weight(1f))
        ProjectEnd(p, onStar)
    }
}

/** 项目行: 缩进, 小图标 | 名字 15 + 次行 | 等审批 | 可见性 | 未读 | 当前 ✓ | 星标。 */
@Composable
private fun ProjectRow(p: WsProject, onPick: () -> Unit, onStar: () -> Unit, onLong: () -> Unit) {
    TreeLine(p.current, onPick, onLong, PROJECT_ROW, INDENT) {
        WsFace(p.icon, p.name, PROJECT_FACE)
        Titles(p.name, p.note, AppleType.SUBHEAD, titleWeight(p, FontWeight.Medium), Modifier.weight(1f))
        ProjectEnd(p, onStar)
    }
}

private fun titleWeight(p: WsProject, base: FontWeight) = when {
    p.unread > 0 -> FontWeight.Bold
    p.current -> FontWeight.SemiBold
    else -> base
}

@Composable
private fun ProjectEnd(p: WsProject, onStar: () -> Unit) {
    val c = Aioa.colors
    if (p.pending) SoftTag("等审批", c.warning)
    p.tag?.let { SoftTag(it, c.text.copy(alpha = Label.SECONDARY)) }
    PopBadge(p.unread, glow = false)
    if (p.current) Icon("check", c.accent, 18.dp)
    if (p.starable) LiuliStar(p.starred, onStar) else Spacer(Modifier.width(8.dp))
}

/** "更多 N 个" / "收起": 与项目同缩进, 次要色小字 + 箭头。 */
@Composable
private fun MoreRow(label: String, open: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    TreeLine(false, onClick, null, MORE_ROW, INDENT) {
        // 箭头转向走 snappy (motion.md 2), 转 180° 的 chevron-down 即 chevron-up
        val turn by animateFloatAsState(if (open) 180f else 0f, hxSpec(HxMotion.snappy()), label = "more")
        Box(Modifier.size(PROJECT_FACE), contentAlignment = Alignment.Center) { Icon("chevron-down", c.textSecondary, 16.dp, Modifier.graphicsLayer { rotationZ = turn }) }
        Text(label, c.textSecondary, AppleType.FOOTNOTE, modifier = Modifier.weight(1f).padding(start = 6.dp))
    }
}

@Composable
private fun Titles(title: String, note: String, sp: Int, weight: FontWeight, modifier: Modifier) {
    val ink = Aioa.colors.text
    Column(modifier.padding(start = 6.dp)) {
        Text(title, ink, sp, weight = weight)
        if (note.isNotEmpty()) Text(note, ink.copy(alpha = Label.SECONDARY), AppleType.CAPTION1)
    }
}

/** 树的一行: 圆角 10 的按下 / 选中底, 外边距 0 6; 选中 = 主色淡底 + 品牌微光。 */
@Composable
private fun TreeLine(
    current: Boolean,
    onClick: () -> Unit,
    onLong: (() -> Unit)?,
    height: Dp,
    start: Dp,
    modifier: Modifier = Modifier,
    content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Liuli.radiusSm)
    // 选中底色走 color 补间 (motion.md 1.3); 按下整行微缩 0.98 (press 弹簧)
    val fill by animateColorAsState(if (current) c.accent.copy(alpha = Liuli.SELECTED_ALPHA) else Color.Transparent, hxSpec(HxMotion.color()), label = "tree-sel")
    val selected = if (current) Modifier.liuliShadow(shape).clip(shape).background(fill) else Modifier.clip(shape).background(fill)
    Row(
        modifier.liuliRise().hxPressed(pressed, HxMotion.CARD_SCALE).fillMaxWidth().padding(horizontal = ROW_MARGIN).then(selected).background(liuliStateTint(pressed, ms = LiuliMotion.FAST_MS))
            .pressState({ pressed = it }, onClick, onLong).height(height).padding(start = start, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        content = content,
    )
}

/** 换图标的一个候选: key 选吉祥物, image 是仓库里的头像图 (宿主读好给)。 */
data class WsIconChoice(val key: String, val image: androidx.compose.ui.graphics.ImageBitmap?)

private val PICK_FACE = 52.dp
private val PICK_HEAD = 56.dp
private const val PICK_COLS = 5
private val PICK_BADGE = 18.dp

/**
 * 换工作区图标的弹层内容 (#399): 头行 当前图标 + "换图标" + 工作区名; 一格格圆形候选 (仓库头像), 点了就用;
 * 底下 上传图片 与 恢复默认 (设过才有)。busy 是正在上传的候选 key (那格转圈, 别的不能点); error 写在按钮下。
 */
@Composable
fun WsIconPicker(
    title: String,
    current: String,
    choices: List<WsIconChoice>,
    busy: String?,
    error: String?,
    onChoice: (String) -> Unit,
    onUpload: () -> Unit,
    onReset: (() -> Unit)?,
) {
    val c = Aioa.colors
    Column(Modifier.padding(horizontal = PAD).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            WsFace(current, title, PICK_HEAD)
            Column(Modifier.weight(1f)) {
                Text("换图标", c.text, AppleType.HEADLINE, weight = FontWeight.SemiBold)
                Text(title, c.textSecondary, AppleType.CAPTION1)
            }
        }
        Text("仓库头像", c.textSecondary, AppleType.CAPTION1, weight = FontWeight.SemiBold)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            choices.chunked(PICK_COLS).forEach { line ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    line.forEach { ch -> PickFace(ch, busy == ch.key, busy == null) { onChoice(ch.key) } }
                    repeat(PICK_COLS - line.size) { Spacer(Modifier.size(PICK_FACE)) }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("上传图片", onUpload, icon = "image", variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, enabled = busy == null)
            onReset?.let { HxButton("恢复默认", it, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, enabled = busy == null) }
        }
        Text("可传 PNG, JPEG, WebP 或 SVG, 会缩成 96px; 显示成圆形", c.textSecondary, AppleType.CAPTION1, maxLines = 2)
        error?.let { Text(it, c.danger, AppleType.CAPTION1, maxLines = 2) }
    }
}

@Composable
private fun PickFace(ch: WsIconChoice, loading: Boolean, enabled: Boolean, onClick: () -> Unit) {
    var pressed by remember { mutableStateOf(false) }
    Box(
        Modifier.size(PICK_FACE).clip(CircleShape).background(liuliStateTint(pressed, ms = LiuliMotion.FAST_MS))
            .then(if (enabled) Modifier.iconButton("用这个头像", onClick).pressState({ pressed = it }, onClick) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        val img = ch.image
        if (img != null) Image(img, null, Modifier.size(PICK_FACE).clip(CircleShape), contentScale = ContentScale.Crop)
        else WsFace("", ch.key, PICK_FACE)
        if (loading) Box(Modifier.size(PICK_FACE).liuliWash(CircleShape, LiuliWeight.Dialog), contentAlignment = Alignment.Center) { Spinner(PICK_BADGE) }
    }
}
