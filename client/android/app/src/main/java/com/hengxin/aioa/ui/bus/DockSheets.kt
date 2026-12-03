package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickMenu
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.WorkspaceTree
import com.hengxin.aioa.kit.WsFilter
import com.hengxin.aioa.kit.WsKind
import com.hengxin.aioa.kit.WsLeaf
import com.hengxin.aioa.kit.WsNode
import com.hengxin.aioa.kit.liuliCascade
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace
import com.hengxin.aioa.ui.domainRows
import com.hengxin.aioa.ui.listTime
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private val SHEET_PAD = 20.dp
private const val STAR_PREFS = "workspace"
private const val STAR_KEY = "stars"
// 树节点 id: 消息域 d:<域名>, 插件空间 s:<空间 id>, 全部会话为空
private const val DOMAIN_ID = "d:"
private const val SPACE_ID = "s:"

@Composable
private fun SheetBody(content: @Composable ColumnScope.() -> Unit) {
    val maxH = LocalConfiguration.current.screenHeightDp.dp * SHEET_FRACTION
    Column(Modifier.fillMaxWidth().heightIn(max = maxH).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), content = content)
}

/** ⊕ 新建 (#256): 标题 "新建", 只有 新建群 / 新建工作区, 琉璃菜单项逐项弹出。 */
@Composable
internal fun NewSheet(onPick: (Quick) -> Unit) {
    SheetBody {
        SheetHeader(NEW_TITLE)
        QuickMenu(Quick.entries.map { QuickAction(it.name, it.icon, it.label) }, { a -> onPick(Quick.valueOf(a.id)) })
    }
}

/** 星标的工作区 (树节点 id), 只记在本机: 协议里还没有工作区星标 (见 #256 调查)。第二轮存的是裸域名, 读时补上 d: 前缀。 */
private object WorkspaceStars {
    fun load(context: Context): Set<String> = context.getSharedPreferences(STAR_PREFS, Context.MODE_PRIVATE).getStringSet(STAR_KEY, emptySet()).orEmpty()
        .map { if (it.startsWith(DOMAIN_ID) || it.startsWith(SPACE_ID)) it else DOMAIN_ID + it }.toSet()
    fun save(context: Context, stars: Set<String>) = context.getSharedPreferences(STAR_PREFS, Context.MODE_PRIVATE).edit().putStringSet(STAR_KEY, stars).apply()
}

private fun leaf(context: Context, r: GroupRowData) = WsLeaf(r.key, r.meta?.title ?: r.key, r.last?.let { listTime(context, it.ts) }.orEmpty())

/** 插件空间这棵子树: 面板就是叶子 (图标给面板自己的, 没有用 layout-dashboard)。 */
private fun spaceNode(s: Space, stars: Set<String>): WsNode {
    val id = SPACE_ID + s.id
    val panels = s.orderedPanels().map { p -> WsLeaf(p.id, p.title, "", p.icon ?: PANEL_ICON) }
    return WsNode(id, WsKind.SPACE, s.title, panels, panels.size, id in stars, false, false, 0L)
}

private const val PANEL_ICON = "layout-dashboard"

/**
 * 主岛 切换工作区 (#255 §5.2): 分段筛选 + 树; 不放新建按钮 (新建只在 ⊕)。
 * 工作区: 全部会话, 每个消息域 (展开到群与单聊), 每个可见的插件空间 (展开到面板)。仓库还没有文件夹层, 工作区都在顶层。
 * 点域 = 切到这个工作区; 点会话 = 切过去并打开; 点插件空间或它的面板 = 推入那个空间的看板页。
 * 我参与的: 域里有我是成员的多人群 (ChatMeta.role, 服务端 room_member), 插件空间不算。
 */
@Composable
fun SwitchSheet(chat: ChatModel, workspace: String?, onPick: (String?) -> Unit, onOpen: (String?, String) -> Unit, onSpace: (BusPage) -> Unit) {
    val g = chat.groups
    val context = LocalContext.current
    val rows = g.rows()
    var filter by rememberSaveable { mutableStateOf(WsFilter.ALL) }
    var stars by remember { mutableStateOf(WorkspaceStars.load(context)) }
    var expanded by remember { mutableStateOf(setOfNotNull(workspace?.let { DOMAIN_ID + it })) }
    val all = WsNode("", WsKind.ALL, BUS_TITLE, emptyList(), rows.size, false, workspace == null, false, rows.maxOfOrNull { it.order } ?: 0L)
    val domains = g.folders.map { f ->
        val inside = domainRows(rows, f)
        val id = DOMAIN_ID + f.name
        WsNode(id, WsKind.DOMAIN, f.name, inside.map { leaf(context, it) }, inside.size, id in stars, workspace == f.name, inside.any { it.meta?.role != null }, inside.maxOfOrNull { it.order } ?: 0L)
    }
    val spaces = chat.spaces.spaces.filter { !it.layout.hidden }
    val nodes = listOf(all) + domains + spaces.map { spaceNode(it, stars) }
    val byKey = rows.associateBy { it.key }
    val openSpace: (String) -> Unit = { id -> spaces.firstOrNull { SPACE_ID + it.id == id }?.let { s -> boardPage(s.id, isCloudAgentSpace(s))?.let(onSpace) } }
    SheetBody {
        SheetHeader(SWITCH_TITLE)
        WorkspaceTree(
            nodes, filter, { filter = it }, expanded,
            onExpand = { id -> expanded = if (id in expanded) expanded - id else expanded + id },
            onStar = { id -> stars = if (id in stars) stars - id else stars + id; WorkspaceStars.save(context, stars) },
            onPick = { id ->
                when {
                    id.isEmpty() -> onPick(null)
                    id.startsWith(SPACE_ID) -> openSpace(id)
                    else -> onPick(id.removePrefix(DOMAIN_ID))
                }
            },
            onOpen = { id, leaf -> if (id.startsWith(SPACE_ID)) openSpace(id) else onOpen(id.removePrefix(DOMAIN_ID).ifEmpty { null }, leaf.key) },
        ) { leaf, size -> GroupAvatar(leaf.key, byKey[leaf.key]?.meta, size) }
    }
}

/** 🔔 需要我知道的事: 需要我的卡 (审批, @我, 事件) 一张张排开 (级联入场), 底下是系统会话; 右上 "全部逐条" 进逐条页。 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, open: (BusPage) -> Unit) {
    val answer = rememberAnswer(chat)
    SheetBody {
        SheetHeader(BELL_TITLE) {
            if (needs.isNotEmpty()) HxButton("全部逐条", { open(BusPage(BusPage.Kind.TRAY)) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        if (needs.isEmpty()) BusEmpty("0", "都处理了")
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            needs.forEachIndexed { i, n -> Box(Modifier.liuliCascade(i)) { NeedCard(chat, n, answer) {} } }
        }
        if (needs.isNotEmpty()) SheetLabel(TRAY_LOCAL_NOTE, Modifier.padding(top = 4.dp))
        if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp).liuliCascade(needs.size)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
    }
}
