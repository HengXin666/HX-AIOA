package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.PluginSpaces
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.kit.WorkspaceTree
import com.hengxin.aioa.kit.WsFilter
import com.hengxin.aioa.kit.WsPlugin
import com.hengxin.aioa.kit.WsTab
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.StarKind
import com.hengxin.aioa.proto.StarRef
import com.hengxin.aioa.proto.domainTarget
import com.hengxin.aioa.proto.switchTree
import com.hengxin.aioa.proto.titleOf
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import androidx.lifecycle.viewModelScope
import org.json.JSONObject

private val TAB_PAD = 20.dp
private const val PLUGIN_ICON = "puzzle"
private const val NOTIFY_PATH = "api/v1/me/notify"
private const val PUT = "PUT"
const val PROJECT_SETTINGS_TITLE = "项目设置"

/**
 * 主岛 切换项目 (#309): 顶部一行 左 页签 项目 | 插件, 右 项目树筛选 全部 / 星标 / 最近 (只在项目页签)。项目页签是 工作区 → 项目 的树 (主人 2026-12-05: 树形, 工作区比项目大, 只露星标 / 当前 / 最近 3 个 + 更多),
 * 点工作区展开收起, 点项目 = 进入 (首页换成它的 域 → 群); 星标只在项目行上, 存服务端; 长按项目: 星标, 免打扰, 项目设置 (能管理时);
 * 工作区 ⋯ / 长按: 换图标, 工作区设置 (能管理时)。插件页签平铺插件空间, 点了推入它的页面或看板; 推不进页面的空间 (日报板) 不列。
 */
@Composable
fun SwitchSheet(
    chat: ChatModel, project: String, onPick: (String) -> Unit, onSpace: (BusPage) -> Unit, onSettings: (String) -> Unit, onWorkspace: (String) -> Unit,
) {
    val view by chat.projects.view.collectAsState()
    val rows = chat.groups.rows()
    var tab by rememberSaveable { mutableStateOf(WsTab.PROJECTS) }
    var filter by rememberSaveable { mutableStateOf(WsFilter.ALL) }
    var menu by remember { mutableStateOf<String?>(null) }
    var wsMenu by remember { mutableStateOf<String?>(null) }
    var icon by remember { mutableStateOf<String?>(null) }
    var joining by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val toast: (String) -> Unit = { e -> scope.launch { kitToast(e) } }
    val tree = remember(view, rows, project) { view.switchTree(rows.associate { it.key to it.order }, project, rows.associate { it.key to if (it.muted) 0 else it.unread }) }
    val spaces = chat.spaces.spaces.filter { !it.layout.hidden && boardPage(it.id, isCloudAgentSpace(it)) != null }
    SheetBody {
        // 右上钥匙: 凭项目邀请码加入 (#366), 只在项目页签
        SheetHeader(SWITCH_TITLE, action = if (tab == WsTab.PROJECTS) ({ TopBarSquare(INVITE_ICON, { joining = true }) }) else null)
        // GitHub Actions 额度 (#766): 底部中间岛一点就看到本月用量与等级色, 点进整页
        if (chat.github.enabled) com.hengxin.aioa.ui.res.GhQuotaEntry({ onSpace(BusPage(BusPage.Kind.GH_QUOTA)) }, Modifier.padding(horizontal = TAB_PAD, vertical = 4.dp), card = true)
        KitTabs(
            WsTab.entries.map { KitTab(it.name, it.label) }, tab.name, { tab = WsTab.valueOf(it) }, Modifier.padding(horizontal = TAB_PAD),
            trailing = { if (tab == WsTab.PROJECTS) KitSegment(WsFilter.entries, filter, { it.label }, { filter = it }) },
        ) {}
        when (tab) {
            WsTab.PROJECTS -> WorkspaceTree(
                tree,
                onPick = onPick,
                onStar = { id -> chat.projects.toggleStar(StarRef(StarKind.PROJECT, id), toast) },
                onLong = { id -> if (view.project(id) != null) menu = id },
                onWorkspace = { id -> wsMenu = id },
                filter = filter,
            )
            WsTab.PLUGINS -> PluginSpaces(spaces.map { WsPlugin(it.id, it.title, it.icon ?: PLUGIN_ICON, "${it.panels.size} 个面板") }) { id ->
                spaces.firstOrNull { it.id == id }?.let { s -> boardPage(s.id, isCloudAgentSpace(s))?.let(onSpace) }
            }
        }
    }
    menu?.let { id -> ProjectMenu(chat, view, id, { menu = null }, toast, onSettings) }
    wsMenu?.let { id -> WorkspaceMenu(view, id, { wsMenu = null }, { icon = id }, onWorkspace) }
    icon?.let { id -> WorkspaceIconSheet(chat, id) { icon = null } }
    JoinProjectDialog(chat, joining, { joining = false }, onPick)
}

/** 长按项目: 星标, 免打扰 (作用于项目里所有域与平铺的群), 项目设置 (服务端说能管理才给)。 */
@Composable
private fun ProjectMenu(chat: ChatModel, view: ProjectsView, id: String, close: () -> Unit, toast: (String) -> Unit, onSettings: (String) -> Unit) {
    val context = LocalContext.current
    val p = view.project(id)
    val star = StarRef(StarKind.PROJECT, id)
    val metas = chat.groups.directory.metas
    val actions = buildList {
        if (p != null) add(SheetAction("star", if (star in view.stars) "取消星标" else "星标") { chat.projects.toggleStar(star, toast); close() })
        if (p != null && p.id != DM_PROJECT_ID && p.joined) {
            val targets = muteTargets(p)
            val muted = targets.isNotEmpty() && p.domains.all { it.notify == NotifyMode.MUTE } &&
                p.chats.filter { it.domain == null }.all { metas[it.channel]?.notify == NotifyMode.MUTE }
            if (targets.isNotEmpty()) add(SheetAction("bell-off", if (muted) "取消免打扰" else "免打扰", "作用于项目里所有域和群, @ 你仍会提醒") {
                setNotify(context, chat.viewModelScope, targets, if (muted) NotifyMode.DEFAULT else NotifyMode.MUTE, toast)
                close()
            })
        }
        if (p?.manage == true) add(SheetAction("settings", PROJECT_SETTINGS_TITLE, "可见性, 成员与邀请, 域") { close(); onSettings(id) })
    }
    ActionSheet(view.titleOf(id), actions, close)
}

/** 项目的提醒目标: 每个域 (d:<域>) 加上不在域里的群。 */
private fun muteTargets(p: ProjectView): List<String> =
    p.domains.map { domainTarget(it.id) } + p.chats.filter { it.domain == null }.map { it.channel }

/** PUT /me/notify 逐个写; 结果随 projects 增量帧与 chat_sync 回来。 */
private fun setNotify(context: Context, scope: CoroutineScope, targets: List<String>, mode: NotifyMode, toast: (String) -> Unit) {
    scope.launch(Dispatchers.IO) {
        val failed = targets.mapNotNull { t -> Api.call(context, PUT, listOf(NOTIFY_PATH), JSONObject().put("target", t).put("mode", mode.wire)).error }
        failed.firstOrNull()?.let { e -> launch(Dispatchers.Main) { toast("提醒没设上: $e") } }
    }
}
