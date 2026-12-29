package com.hengxin.aioa.ui.cloudagent

import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.KitNameDialog
import com.hengxin.hxui.kitToast
import android.content.Context
import androidx.compose.runtime.Composable
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.copyTo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// 列表页的长按菜单与弹窗 (#187): 账号 (改名, 移到分组, 置顶, 复制邮箱, 刷新额度, 换 IP), 分组 (新建子分组, 改名, 移动到, 删除, #906), 新建分组。
// #906 与 Web 同规则: 账号只移进叶子分组 (写全路径); 一级三类只能建子分组; 移动只列合法上级 (不成环, 上级无直属账号, 不超三级); 有账号或子分组的不能删
// 改名, 分组, 置顶都 PATCH 写回云端, 成功后重取账号列表 (改名先在本地改上, 不等重取); 改名在列表的那一行就地改 (#535 inline-edit)
internal sealed interface BoardSheet {
    data class Account(val a: CaAccount) : BoardSheet
    data class Move(val a: CaAccount) : BoardSheet
    data class Group(val g: CaGroup) : BoardSheet
    data class DropGroup(val g: CaGroup) : BoardSheet
    data class MoveGroup(val g: CaGroup) : BoardSheet
    // parent: 建在哪个分组下 (空是一级, 仅扁平分组时)
    data class AddGroup(val parent: CaGroup? = null) : BoardSheet
}

internal fun toastOf(context: Context, msg: String?) = kitToast(msg ?: "操作失败")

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
        kitToast("正在刷新 ${a.label} 的额度")
    }
    fun rotate(a: CaAccount) {
        kitToast("正在为 ${a.label} 探测可用节点")
        scope.launch { kitToast(rotateIp(api, gw, a.id).second) }
    }
}

@Composable
internal fun BoardSheets(s: BoardSheet, list: CaAccountList?, act: BoardActions, close: () -> Unit) {
    val groups = list?.groups.orEmpty()
    when (s) {
        is BoardSheet.Account -> {
            val a = s.a
            ActionSheet(a.label, buildList {
                add(SheetAction("pencil", "改名", a.name) { close(); act.editName(accountKey(a)) })
                add(SheetAction("folder", "移到分组", groupPath(groups, a.groupId)) { act.open(BoardSheet.Move(a)) })
                // 头像统一 (#2123): 与设置 → 头像, 接哪个账号 长按同一个换头像弹层
                add(SheetAction("image", "更换头像") { close(); com.hengxin.aioa.ui.settings.AvatarPick.open(com.hengxin.aioa.proto.AvatarModel.acct(act.gw, a.id), a.label) })
                add(SheetAction("pin", if (a.pinned) "取消置顶" else "置顶") { close(); act.fire { act.api.patchAccount(act.gw, a.id, pinned = !a.pinned) } })
                if (a.email.isNotEmpty()) add(SheetAction("copy", "复制邮箱", a.email) { close(); copyTo(act.context, a.email, "邮箱") })
                add(SheetAction("refresh-cw", "刷新额度") { close(); act.refreshQuota(a) })
                add(SheetAction("repeat", "随机换一个可用 IP", "经该账号的代理探测后切换") { close(); act.rotate(a) })
            }, close)
        }
        is BoardSheet.Move -> ActionSheet("把 ${s.a.label} 移到", leafGroups(groups).map { g ->
            SheetAction("folder", groupPath(groups, g.id), on = g.id == s.a.groupId) {
                close()
                if (g.id != s.a.groupId) act.fire { act.api.patchAccount(act.gw, s.a.id, groupId = g.id) }
            }
        }, close)
        is BoardSheet.Group -> ActionSheet(groupPath(groups, s.g.id), groupActions(s.g, list ?: CaAccountList(emptyList(), emptyList()), act, close), close)
        is BoardSheet.MoveGroup -> ActionSheet("把 ${s.g.name} 移到", moveTargets(groups, list?.accounts.orEmpty(), s.g).map { t ->
            SheetAction("folder", groupPath(groups, t.id), on = t.id == s.g.parentId) {
                close()
                if (t.id != s.g.parentId) act.fire { act.api.moveGroup(act.gw, s.g.id, t.id) }
            }
        }, close)
        is BoardSheet.AddGroup -> KitNameDialog(
            true, if (s.parent != null) "在 ${groupPath(groups, s.parent.id)} 下新建分组" else "新建分组",
            { v -> act.write { act.api.addGroup(act.gw, v, s.parent?.id) } }, close, placeholder = "分组名称",
        )
        is BoardSheet.DropGroup -> {
            KitConfirm(
                true, "删除分组 ${s.g.name}?", { act.fire { act.api.dropGroup(act.gw, s.g.id) } }, close,
                action = "删除", description = "只删空分组, 云端同步生效。", danger = true,
            )
        }
    }
}

/** 长按分组的菜单项 (#906): 一级三类只有 新建子分组; 其余 改名 / 移动到 / 删除 (有账号或子分组时写原因不能删)。 */
private fun groupActions(g: CaGroup, list: CaAccountList, act: BoardActions, close: () -> Unit): List<SheetAction> {
    val groups = list.groups
    val root = isRoot(groups, g)
    val n = list.accounts.count { it.groupId in groupSubtree(groups, g.id) }
    val kids = groupKids(groups, g.id).size
    val canSub = isTree(groups) && groupChain(groups, g.id).size < GROUP_DEPTH_MAX && list.accounts.none { it.groupId == g.id }
    val targets = if (isTree(groups) && !root) moveTargets(groups, list.accounts, g) else emptyList()
    return buildList {
        if (canSub) add(SheetAction("circle-plus", "新建子分组") { act.open(BoardSheet.AddGroup(g)) })
        if (!root) add(SheetAction("pencil", "改名") { close(); act.editName(groupKey(g)) })
        if (targets.isNotEmpty()) add(SheetAction("corner-down-right", "移动到", groupPath(groups, g.parentId ?: "")) { act.open(BoardSheet.MoveGroup(g)) })
        val why = when {
            n > 0 -> "先把 $n 个账号移走"
            kids > 0 -> "先删掉 $kids 个子分组"
            else -> "只删空分组, 云端同步生效"
        }
        if (!root) add(SheetAction("trash-2", "删除分组", why, danger = n == 0 && kids == 0) { if (n == 0 && kids == 0) act.open(BoardSheet.DropGroup(g)) })
    }
}
