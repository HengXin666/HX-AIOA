package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitNameDialog
import com.hengxin.aioa.kit.Capsule
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalClipboardManager
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.copyTo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// 列表页的长按菜单与弹窗 (#187): 账号 (改名, 移到分组, 置顶, 复制邮箱, 刷新额度, 换 IP), 分组 (改名, 删除), 新建分组。
// 改名, 分组, 置顶都 PATCH 写回云端, 成功后重取账号列表 (改名先在本地改上, 不等重取); 改名在列表的那一行就地改 (#535 inline-edit)
internal sealed interface BoardSheet {
    data class Account(val a: CaAccount) : BoardSheet
    data class Move(val a: CaAccount) : BoardSheet
    data class Group(val g: CaGroup) : BoardSheet
    data class DropGroup(val g: CaGroup) : BoardSheet
    data object AddGroup : BoardSheet
}

internal fun toastOf(context: Context, msg: String?) = Capsule.show(msg ?: "操作失败")

internal fun accountKey(a: CaAccount) = "a:${a.id}"
internal fun groupKey(g: CaGroup) = "g:${g.id}"

internal class BoardActions(
    val api: CloudAgentApi, val gw: String, private val scope: CoroutineScope, val context: Context,
    val queue: CaQuotaQueue, private val reload: () -> Unit, val open: (BoardSheet?) -> Unit,
    // 让列表里的一行 (账号 a:<id> / 分组 g:<id>) 进入就地改名
    val editName: (String?) -> Unit = {},
    // 本地先改一个账号 (乐观更新), 云端重取回来再以云端为准
    val local: (String, (CaAccount) -> CaAccount) -> Unit = { _, _ -> },
) {
    /** 写回云端; 失败提示并抛出 (弹窗据此不关)。 */
    suspend fun write(block: suspend () -> Unit) {
        runCatching { block() }.onSuccess { reload() }.onFailure { toastOf(context, it.message); throw it }
    }
    /** 就地改名的保存: 失败抛给输入框显示原因, 不另弹提示。 */
    suspend fun save(block: suspend () -> Unit) {
        block()
        reload()
    }
    fun fire(block: suspend () -> Unit) {
        scope.launch { runCatching { write(block) } }
    }
    fun refreshQuota(a: CaAccount) {
        scope.launch { queue.fetchOne(a.id) }
        Capsule.show("正在刷新 ${a.label} 的额度")
    }
    fun rotate(a: CaAccount) {
        Capsule.show("正在为 ${a.label} 探测可用节点")
        scope.launch { Capsule.show(rotateIp(api, gw, a.id).second) }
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
                add(SheetAction("pencil", "改名", a.name) { close(); act.editName(accountKey(a)) })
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
        is BoardSheet.Group -> {
            val n = list?.accounts?.count { it.groupId == s.g.id } ?: 0
            ActionSheet(s.g.name, listOf(
                SheetAction("pencil", "改名") { close(); act.editName(groupKey(s.g)) },
                SheetAction("trash-2", "删除分组", if (n > 0) "先把 $n 个账号移走" else "只删空分组, 云端同步生效", danger = n == 0) { if (n == 0) act.open(BoardSheet.DropGroup(s.g)) },
            ), close)
        }
        BoardSheet.AddGroup -> KitNameDialog(true, "新建分组", { v -> act.write { act.api.addGroup(act.gw, v) } }, close, placeholder = "分组名称")
        is BoardSheet.DropGroup -> {
            KitConfirm(
                true, "删除分组 ${s.g.name}?", { act.fire { act.api.dropGroup(act.gw, s.g.id) } }, close,
                action = "删除", description = "只删空分组, 云端同步生效。", danger = true,
            )
        }
    }
}
