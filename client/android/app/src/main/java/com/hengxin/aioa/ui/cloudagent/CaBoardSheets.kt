package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import android.widget.Toast
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalClipboardManager
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.copyTo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// 列表页的长按菜单与弹窗 (#187): 账号 (改名, 移到分组, 置顶, 复制邮箱, 刷新额度, 换 IP), 分组 (改名, 删除), 新建分组。
// 改名, 分组, 置顶都 PATCH 写回云端, 成功后重取账号列表 (改名先在本地改上, 不等重取)
internal sealed interface BoardSheet {
    data class Account(val a: CaAccount) : BoardSheet
    data class Move(val a: CaAccount) : BoardSheet
    data class Rename(val a: CaAccount) : BoardSheet
    data class Group(val g: CaGroup) : BoardSheet
    data class RenameGroup(val g: CaGroup) : BoardSheet
    data class DropGroup(val g: CaGroup) : BoardSheet
    data object AddGroup : BoardSheet
}

internal fun toastOf(context: Context, msg: String?) = Toast.makeText(context, msg ?: "操作失败", Toast.LENGTH_SHORT).show()

internal class BoardActions(
    val api: CloudAgentApi, val gw: String, private val scope: CoroutineScope, val context: Context,
    val queue: CaQuotaQueue, private val reload: () -> Unit, val open: (BoardSheet?) -> Unit,
    // 本地先改一个账号 (乐观更新), 云端重取回来再以云端为准
    val local: (String, (CaAccount) -> CaAccount) -> Unit = { _, _ -> },
) {
    /** 写回云端; 失败提示并抛出 (弹窗据此不关)。 */
    suspend fun write(block: suspend () -> Unit) {
        runCatching { block() }.onSuccess { reload() }.onFailure { toastOf(context, it.message); throw it }
    }
    fun fire(block: suspend () -> Unit) {
        scope.launch { runCatching { write(block) } }
    }
    fun refreshQuota(a: CaAccount) {
        scope.launch { queue.fetchOne(a.id) }
        Toast.makeText(context, "正在刷新 ${a.label} 的额度", Toast.LENGTH_SHORT).show()
    }
    fun rotate(a: CaAccount) {
        Toast.makeText(context, "正在为 ${a.label} 探测可用节点", Toast.LENGTH_SHORT).show()
        scope.launch { Toast.makeText(context, rotateIp(api, gw, a.id).second, Toast.LENGTH_SHORT).show() }
    }
}

@Composable
internal fun BoardSheets(s: BoardSheet, list: CaAccountList?, act: BoardActions, close: () -> Unit) {
    val clip = LocalClipboardManager.current
    val groups = list?.groups.orEmpty()
    when (s) {
        is BoardSheet.Account -> {
            val a = s.a
            ActionSheet(a.label, buildList {
                add(SheetAction("pencil", "改名", a.name) { act.open(BoardSheet.Rename(a)) })
                add(SheetAction("folder", "移到分组", groups.firstOrNull { it.id == a.groupId }?.name.orEmpty()) { act.open(BoardSheet.Move(a)) })
                add(SheetAction("pin", if (a.pinned) "取消置顶" else "置顶") { close(); act.fire { act.api.patchAccount(act.gw, a.id, pinned = !a.pinned) } })
                if (a.email.isNotEmpty()) add(SheetAction("copy", "复制邮箱", a.email) { close(); copyTo(act.context, clip, a.email, "邮箱") })
                add(SheetAction("refresh-cw", "刷新额度") { close(); act.refreshQuota(a) })
                add(SheetAction("repeat", "随机换一个可用 IP", "经该账号的代理探测后切换") { close(); act.rotate(a) })
            }, close)
        }
        is BoardSheet.Move -> ActionSheet("把 ${s.a.label} 移到", groups.map { g ->
            SheetAction("folder", g.name, on = g.id == s.a.groupId) {
                close()
                if (g.id != s.a.groupId) act.fire { act.api.patchAccount(act.gw, s.a.id, groupId = g.id) }
            }
        }, close)
        is BoardSheet.Rename -> TextAsk("账号改名", s.a.name, onSubmit = { v -> act.write { act.api.patchAccount(act.gw, s.a.id, name = v); act.local(s.a.id) { it.copy(name = v) } } }, onClose = close)
        is BoardSheet.Group -> {
            val n = list?.accounts?.count { it.groupId == s.g.id } ?: 0
            ActionSheet(s.g.name, listOf(
                SheetAction("pencil", "改名") { act.open(BoardSheet.RenameGroup(s.g)) },
                SheetAction("trash-2", "删除分组", if (n > 0) "先把 $n 个账号移走" else "只删空分组, 云端同步生效", danger = n == 0) { if (n == 0) act.open(BoardSheet.DropGroup(s.g)) },
            ), close)
        }
        is BoardSheet.RenameGroup -> TextAsk("分组改名", s.g.name, onSubmit = { v -> act.write { act.api.renameGroup(act.gw, s.g.id, v) } }, onClose = close)
        BoardSheet.AddGroup -> TextAsk("新建分组", placeholder = "分组名称", onSubmit = { v -> act.write { act.api.addGroup(act.gw, v) } }, onClose = close)
        is BoardSheet.DropGroup -> {
            val c = Aioa.colors
            AlertDialog(
                onDismissRequest = close,
                title = { Text("删除分组 ${s.g.name}?", c.text, 18) },
                text = { Text("只删空分组, 云端同步生效。", c.textSecondary, 13, maxLines = 3) },
                confirmButton = { TextButton({ close(); act.fire { act.api.dropGroup(act.gw, s.g.id) } }) { Text("删除", c.danger, 14) } },
                dismissButton = { TextButton(close) { Text("取消", c.textSecondary, 14) } },
            )
        }
    }
}
