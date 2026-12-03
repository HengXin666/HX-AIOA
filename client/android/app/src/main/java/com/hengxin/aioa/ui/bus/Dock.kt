package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.islandOffset
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ListDialog
import dev.chrisbanes.haze.HazeState

const val QUICK_TITLE = "快速开始"
const val SWITCH_TITLE = "切换工作区"
const val BELL_TITLE = "需要我"

/** 三岛弹层的状态机: 至多一个开着; 点开着的岛 = 关上, 点别的岛 = 换过去。返回由弹层自己关。 */
fun Island?.tap(island: Island): Island? = if (this == island) null else island

/**
 * 快速开始的动作 (#256): 原镜头条菜单里的列表动作, 加上原总线台的站键 (参与者, 资源), 保证这些页都还能到。
 * page 不为空的直接推入那一页, 其余由 [runQuick] 分派。
 */
enum class Quick(val icon: String, val label: String, val page: BusPage? = null) {
    NEW_GROUP("message-square-plus", "新建群"),
    JOIN("scan-line", "加入群"),
    NEW_FOLDER("layers", "新建域"),
    FAVORITES("star", "收藏"),
    TAGS("tag", "管理标签"),
    PEOPLE("users", PEOPLE_TITLE, BusPage.People),
    RESOURCES("server", RESOURCES_TITLE, BusPage.Resources),
    TASKS("bot", "任务", BusPage(BusPage.Kind.AGENTS)),
}

/** 首页之外的入口都在这里收口: 推入页, 列表弹窗, 收藏。 */
internal fun runQuick(chat: ChatModel, q: Quick, open: (BusPage) -> Unit, dialog: (ListDialog) -> Unit) {
    q.page?.let { open(it); return }
    when (q) {
        Quick.NEW_GROUP -> dialog(ListDialog.NewGroup)
        Quick.JOIN -> dialog(ListDialog.Join)
        Quick.NEW_FOLDER -> dialog(ListDialog.NewFolder)
        Quick.FAVORITES -> chat.groups.favoritesOpen = true
        Quick.TAGS -> dialog(ListDialog.Tags(null))
        else -> Unit
    }
}

/** 首页底部的灵动岛 dock 与它打开的弹层; 弹层从对应的岛升起, 关掉回首页。 */
@Composable
internal fun HomeDock(
    chat: ChatModel,
    needs: List<Need>,
    system: List<SystemItem>,
    sheet: Island?,
    setSheet: (Island?) -> Unit,
    workspace: String?,
    setWorkspace: (String?) -> Unit,
    open: (BusPage) -> Unit,
    dialog: (ListDialog) -> Unit,
    backdrop: HazeState?,
    modifier: Modifier = Modifier,
) {
    IslandDock(
        start = IslandSpec("circle-plus", QUICK_TITLE),
        main = IslandSpec("arrow-left-right", SWITCH_TITLE),
        end = IslandSpec("bell", "需要我知道的事", needs.size),
        open = sheet,
        onTap = { setSheet(sheet.tap(it)) },
        modifier = modifier,
        backdrop = backdrop,
    )
    val island = sheet ?: return
    val close = { setSheet(null) }
    Sheet(close, rise = islandOffset(island)) {
        when (island) {
            Island.Start -> QuickStartSheet(chat, workspace, close) { q -> close(); runQuick(chat, q, open, dialog) }
            Island.Switch -> SwitchSheet(chat, workspace, { setWorkspace(it); close() }) { close(); dialog(ListDialog.NewFolder) }
            Island.Bell -> BellSheet(chat, needs, system) { p -> close(); open(p) }
        }
    }
}
