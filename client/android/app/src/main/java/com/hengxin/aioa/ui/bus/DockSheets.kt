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
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.QuickAction
import com.hengxin.aioa.kit.QuickGrid
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.WorkspaceTree
import com.hengxin.aioa.kit.WsConv
import com.hengxin.aioa.kit.WsFilter
import com.hengxin.aioa.kit.WsFolder
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.GroupRowData
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.domainRows
import com.hengxin.aioa.ui.listTime
import com.hengxin.aioa.ui.rememberAnswer

// 弹层最高占屏高 80%, 内容多了在里面滚
private const val SHEET_FRACTION = 0.8f
private val SHEET_PAD = 20.dp
private const val META_SP = 12
private const val STAR_PREFS = "workspace"
private const val STAR_KEY = "stars"

@Composable
private fun SheetBody(content: @Composable ColumnScope.() -> Unit) {
    val maxH = LocalConfiguration.current.screenHeightDp.dp * SHEET_FRACTION
    Column(Modifier.fillMaxWidth().heightIn(max = maxH).verticalScroll(rememberScrollState()).padding(bottom = 16.dp), content = content)
}

/** ⊕ 新建 (#256): 标题 "新建", 只有 新建群 / 新建工作区。 */
@Composable
internal fun NewSheet(onPick: (Quick) -> Unit) {
    SheetBody {
        SheetHeader(NEW_TITLE)
        QuickGrid(Quick.entries.map { QuickAction(it.name, it.icon, it.label) }, { a -> onPick(Quick.valueOf(a.id)) })
    }
}

/** 星标的工作区 (域名), 只记在本机。 */
private object WorkspaceStars {
    fun load(context: Context): Set<String> = context.getSharedPreferences(STAR_PREFS, Context.MODE_PRIVATE).getStringSet(STAR_KEY, emptySet()).orEmpty()
    fun save(context: Context, stars: Set<String>) = context.getSharedPreferences(STAR_PREFS, Context.MODE_PRIVATE).edit().putStringSet(STAR_KEY, stars).apply()
}

private fun leaf(context: Context, r: GroupRowData) = WsConv(r.key, r.meta?.title ?: r.key, r.last?.let { listTime(context, it.ts) }.orEmpty())

/**
 * 主岛 切换工作区 (#255 §5.2): 筛选, 星标卡片, 树 (域 → 会话); 不放新建按钮 (新建只在 ⊕)。
 * 点域 = 切到这个工作区; 点会话 = 切工作区并打开会话。"全部会话" 是第一行 (标题 总线)。
 */
@Composable
fun SwitchSheet(chat: ChatModel, workspace: String?, onPick: (String?) -> Unit, onOpen: (String?, String) -> Unit) {
    val g = chat.groups
    val context = LocalContext.current
    val rows = g.rows()
    var filter by rememberSaveable { mutableStateOf(WsFilter.ALL) }
    var stars by remember { mutableStateOf(WorkspaceStars.load(context)) }
    var expanded by remember { mutableStateOf(setOfNotNull(workspace)) }
    val all = WsFolder("", BUS_TITLE, emptyList(), rows.size, false, workspace == null, true, rows.maxOfOrNull { it.order } ?: 0L)
    val folders = listOf(all) + g.folders.map { f ->
        val inside = domainRows(rows, f)
        WsFolder(f.name, f.name, inside.map { leaf(context, it) }, inside.size, f.name in stars, workspace == f.name, inside.any { it.last?.mine == true }, inside.maxOfOrNull { it.order } ?: 0L)
    }
    val byKey = rows.associateBy { it.key }
    SheetBody {
        SheetHeader(SWITCH_TITLE)
        WorkspaceTree(
            folders, filter, { filter = it }, expanded,
            onExpand = { id -> expanded = if (id in expanded) expanded - id else expanded + id },
            onStar = { id -> stars = if (id in stars) stars - id else stars + id; WorkspaceStars.save(context, stars) },
            onPick = { id -> onPick(id.ifEmpty { null }) },
            onOpen = { id, conv -> onOpen(id.ifEmpty { null }, conv.key) },
        ) { conv, size -> GroupAvatar(conv.key, byKey[conv.key]?.meta, size) }
        if (g.folders.isEmpty()) KitQuiet("长按会话可以移进一个域, 每个域就是一个工作区", Modifier.padding(horizontal = SHEET_PAD, vertical = 12.dp))
    }
}

/** 🔔 需要我知道的事: 需要我的卡 (审批, @我, 事件) 一张张排开, 底下是系统会话; 右上 "全部逐条" 进逐条页。 */
@Composable
fun BellSheet(chat: ChatModel, needs: List<Need>, system: List<SystemItem>, open: (BusPage) -> Unit) {
    val c = Aioa.colors
    val answer = rememberAnswer(chat)
    SheetBody {
        SheetHeader(BELL_TITLE) {
            if (needs.isNotEmpty()) Text("全部逐条 ›", c.accent, 13, Modifier.pointerTap { open(BusPage(BusPage.Kind.TRAY)) }.padding(vertical = 8.dp))
        }
        if (needs.isEmpty()) BusEmpty("0", "都处理了")
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            needs.forEach { n -> NeedCard(chat, n, answer) {} }
        }
        if (needs.isNotEmpty()) Text(TRAY_LOCAL_NOTE, c.textSecondary, META_SP, Modifier.padding(horizontal = SHEET_PAD, vertical = 8.dp))
        if (system.isNotEmpty()) Box(Modifier.padding(top = 8.dp)) { SystemRow(system) { open(BusPage(BusPage.Kind.SYSTEM)) } }
    }
}
