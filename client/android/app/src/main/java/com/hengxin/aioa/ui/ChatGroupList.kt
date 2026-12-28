package com.hengxin.aioa.ui

import com.hengxin.hxui.hxItem
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.KitMenuBox
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.Field
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.Alignment
import com.hengxin.hxui.TopBarRound
import com.hengxin.aioa.ui.bus.BusConvRow
import com.hengxin.aioa.kit.PinFold
import com.hengxin.hxui.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import com.hengxin.hxui.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.enter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val LIST_PAD = 14.dp
private const val TICK_MS = 1000L
private const val MAX_ENTER = 12

/** 消息列表 v2 (#135): 一列; 置顶超过 3 个折叠; 顶部按标签筛选。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GroupList(model: ChatModel) {
    val g = model.groups
    var dialog by remember { mutableStateOf<ListDialog?>(null) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    var unreadOnly by rememberSaveable { mutableStateOf(false) }
    var pinsOpen by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(g.pendingInvite) { if (g.pendingInvite != null) dialog = ListDialog.Join }
    LaunchedEffect(g.pendingNewGroup) { if (g.pendingNewGroup) { g.pendingNewGroup = false; dialog = ListDialog.NewGroup } }
    val tags = g.tags.tags
    LaunchedEffect(tags.keys) { if (tag != null && tag !in tags) tag = null }
    // 插件空间接管了的群 (#2284, 如邮件群) 不列
    val rows = listedRows(g.rows(), rememberAllMounts())
    val filter = ListFilter(tag?.let { tags[it]?.toSet() }, unreadOnly)
    val entries = remember(rows, filter, pinsOpen) { layoutList(rows, filter, pinsOpen) }
    // 每秒的时钟只在行里读 (#139): 读 State 的是调用 live 的那一行, 不再每秒整表重组
    val clock = produceState(System.currentTimeMillis()) { while (true) { delay(TICK_MS); value = System.currentTimeMillis() } }
    val live: (String) -> String? = remember(g, model) { { key -> if (model.online && g.presence.has(key)) g.presence.line(key, clock.value) else null } }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (!LocalShellBar.current) Header("消息", model.online)
            val err = g.error ?: g.directory.error ?: g.tags.error
            if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = LIST_PAD, vertical = 4.dp), onDismiss = { g.clearError() })
            PullToRefreshBox(g.syncing, g::syncNow, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize()) {
                    item(key = "tags") {
                        TagFilter(tags.keys.toList(), tag, unreadOnly, unreadCount(rows), { tag = it; unreadOnly = false }, { unreadOnly = !unreadOnly; tag = null }) {
                            listOf(
                                KitMenuItem("新建群", "message-square-plus") { dialog = ListDialog.NewGroup },
                                KitMenuItem("加入群", "scan-line") { dialog = ListDialog.Join },
                                KitMenuItem.Sep,
                                KitMenuItem("收藏", "star") { g.favoritesOpen = true },
                                KitMenuItem("管理标签", "tag") { dialog = ListDialog.Tags(null) },
                            )
                        }
                    }
                    entries.forEachIndexed { i, e ->
                        item(key = e.key) {
                            val mod = hxItem().enter(minOf(i, MAX_ENTER))
                            when (e) {
                                is ListEntry.Conv -> BusConvRow(e.row, live(e.row.key), false, { g.openGroup(e.row.key) }, { dialog = ListDialog.Actions(e.row.key) }, mod)
                                is ListEntry.Fold -> PinFold(e.hidden, e.open, { pinsOpen = !pinsOpen }, mod)
                            }
                        }
                    }
                    if (entries.isEmpty()) item(key = "empty") {
                        ListNote(
                            if (filter.active) "没有符合筛选的会话。长按会话可以打标签。"
                            else "还没有群。右上角 + 新建群, 再在群设置里接入 Agent; 推送时带上 channel 也会自动进对应的群。",
                            Modifier.padding(horizontal = LIST_PAD),
                        )
                    }
                }
            }
        }
    }
    ListDialogs(model, dialog) { dialog = it }
}

/** 平板列表顶部的标签筛选: 全部, 各个标签, 未读 (kit Chip); 右端 "+" 菜单。 */
private const val UNREAD_CHIP = "\u0000unread"

@Composable
private fun TagFilter(tags: List<String>, selected: String?, unreadOnly: Boolean, unread: Int, onPick: (String?) -> Unit, onUnread: () -> Unit, menu: () -> List<KitMenuItem>) {
    Row(Modifier.fillMaxWidth().padding(start = LIST_PAD, end = 8.dp, top = 10.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // 标签后面跟一个 "未读" 开关
        KitChips(
            tags + UNREAD_CHIP,
            { if (it == UNREAD_CHIP) unreadOnly else selected == it },
            { if (it == UNREAD_CHIP) "未读" else it },
            { if (it == UNREAD_CHIP) onUnread() else onPick(it) },
            Modifier.weight(1f),
            all = "全部",
            allOn = selected == null && !unreadOnly,
            onAll = { onPick(null) },
            count = { if (it == UNREAD_CHIP && unread > 0) unread else null },
        )
        KitMenuBox(menu, alignEnd = true) { open -> TopBarRound("plus", false, onClick = open) }
    }
}

/** 删除群确认: 说清楚会删掉什么。 */
@Composable
internal fun DeleteGroupDialog(g: ChatGroups, group: String, close: () -> Unit) {
    KitConfirm(
        true, "删除群 \"${g.directory.title(group)}\"?", {
        val err = kotlinx.coroutines.CompletableDeferred<String?>()
        g.deleteGroup(group) { err.complete(it) }
        err.await()?.let { throw IllegalStateException(it) }
        }, close,
        action = "删除", description = "聊天记录, 文件, 接入的 Agent (密钥作废), 插件与待办, 群成员都会删掉, 所有设备同步, 不能恢复。之后再有推送进这个群, 它会重新出现。", danger = true,
    )
}

/** 粘贴邀请链接或邀请码进群; 成功后打开那个群, 历史由云端补。 */
@Composable
internal fun JoinDialog(initial: String, close: () -> Unit, joined: (String) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var text by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("加入群") },
        text = {
            Column {
                Field(text, { text = it }, Modifier.fillMaxWidth(), label = "邀请链接或邀请码", singleLine = false)
                error?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    com.hengxin.aioa.ui.chat.RoomApi(context).join(text).onSuccess(joined).onFailure { error = it.message }
                    busy = false
                }
            }, enabled = !busy && text.isNotBlank()) { Text(if (busy) "加入中..." else "加入") }
        },
        dismissButton = { TextButton(close) { Text("取消") } },
    )
}
