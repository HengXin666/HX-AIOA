package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import com.hengxin.aioa.kit.Island
import com.hengxin.aioa.kit.IslandDock
import com.hengxin.aioa.kit.IslandSpec
import com.hengxin.aioa.kit.islandOffset
import com.hengxin.aioa.proto.bellCount
import com.hengxin.aioa.proto.creatable
import com.hengxin.aioa.proto.manageHere
import com.hengxin.aioa.proto.ownsActivity
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ListDialog
import com.hengxin.hxui.GlassBackdrop
import com.hengxin.hxui.LocalLiuli
import com.hengxin.hxui.Sheet

const val NEW_TITLE = "新建"
const val SWITCH_TITLE = "切换项目"

/** 三岛弹层的状态机: 至多一个开着; 点开着的岛 = 关上, 点别的岛 = 换过去。返回由弹层自己关。 */
fun Island?.tap(island: Island): Island? = if (this == island) null else island

/** ⊕ 新建 (#256 第二轮): 只放新建; 加入群, 收藏, 标签, 参与者, 资源, 任务不是新建。新建项目也是对话框 (#310 #461), 不推入整页; 域并入项目 (#2426), 新建域只在项目设置里, 同 Web。 */
internal enum class Quick(val icon: String, val label: String, val dialog: ListDialog) {
    NEW_GROUP("message-square-plus", "新建群", ListDialog.NewGroup),
    NEW_PROJECT("folder", NEW_PROJECT_TITLE, ListDialog.NewProject),
}

/** 新建弹层的项: 服务端说我在某个工作区能建项目 (create 不是 no) 才有 "新建项目"。 */
internal fun quickItems(canCreateProject: Boolean): List<Quick> =
    Quick.entries.filter { it != Quick.NEW_PROJECT || canCreateProject }

/** 首页底部的灵动岛 dock 与它打开的弹层; 弹层从对应的岛升起, 关掉回首页。needs 与 alerts 只算当前项目 (#334)。 */
@Composable
internal fun HomeDock(
    chat: ChatModel,
    needs: List<Need>,
    system: List<SystemItem>,
    sheet: Island?,
    setSheet: (Island?) -> Unit,
    project: String,
    title: String,
    alerts: Int,
    setProject: (String) -> Unit,
    open: (BusPage) -> Unit,
    dialog: (ListDialog) -> Unit,
    backdrop: GlassBackdrop?,
    modifier: Modifier = Modifier,
) {
    // 数据道只算本项目的 (#334), 角标只加没确认的 critical (#270)
    val view by chat.projects.view.collectAsState()
    val data = bellData(chat).filter { view.ownsActivity(project, it.channel) }
    IslandDock(
        start = IslandSpec("circle-plus", NEW_TITLE),
        main = IslandSpec("menu", SWITCH_TITLE, alerts, title),
        end = IslandSpec("bell", "需要我知道的事", bellCount(needs.size, data.map { it.severity to false })),
        open = sheet,
        onTap = { setSheet(sheet.tap(it)) },
        modifier = modifier,
        backdrop = backdrop,
    )
    val island = sheet ?: return
    val close = { setSheet(null) }
    // 铃铛是新稿的实底升起弹层 (NeedSheet, #2559), 新建与切换项目仍是从岛长出的琉璃弹层
    if (island == Island.Bell) {
        BellSheet(chat, needs, data, view.ownsActivity(project, null), system, close) { p -> close(); open(p) }
        return
    }
    Sheet(close, rise = islandOffset(island)) {
        CompositionLocalProvider(LocalLiuli provides true) {
            when (island) {
                Island.Start -> NewSheet(quickItems(view.creatable().isNotEmpty())) { q ->
                    close()
                    dialog(q.dialog)
                }
                Island.Switch -> SwitchSheet(chat, project, { setProject(it); close() }, { p -> close(); open(p) }, { id -> close(); open(BusPage(BusPage.Kind.PROJECT, id)) }) { id -> close(); open(BusPage(BusPage.Kind.WORKSPACE, id)) }
                Island.Bell -> Unit
            }
        }
    }
}
