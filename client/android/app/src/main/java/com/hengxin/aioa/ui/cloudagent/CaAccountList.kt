package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.kit.SectionTitle
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable

// 账号列表 (#187, 对照 Web AccountList.tsx): 搜索, 分组 (数量与工作中, 折叠存本机并写回云端), 每行头像, 名字为主邮箱为辅, 实时动态或会话标题, 额度条与刷新提示。
// #906 分组是三级树 (一级 AIOA使用中 / 本地使用中 / 未使用), 子分组缩进一级, 组头计数是子孙账号数, 账号行带平台徽标。
// 手机上没有悬停菜单: 长按行出账号菜单, 长按分组标题出分组菜单; 菜单里的改名在这一行就地改 (CaRename)
private const val LOW_PCT = 20
private const val ROW_AVATAR = 40
private val BAR_INSET = 68.dp
private const val RECENT_N = 3

/** 列表页用到的状态, 一次传进来。 */
internal class CaListState(
    val list: CaAccountList,
    val quotas: Map<String, CaQuotaEntry>,
    val runs: List<CaRun>,
    val live: Map<String, CaLive>,
)

/** 列表里正在就地改名的一行 (账号 a:<id> / 分组 g:<id>) 与保存 (抛错留在输入框)。 */
internal class CaRename(
    val editing: String?,
    val end: () -> Unit,
    val account: suspend (CaAccount, String) -> Unit,
    val group: suspend (CaGroup, String) -> Unit,
)

@Composable
internal fun SearchBox(value: String, hint: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    Field(value, onChange, modifier, placeholder = hint)
}

@Composable
internal fun AccountGroups(
    s: CaListState, gw: String, query: String, onPick: (CaAccount) -> Unit, onMenu: (CaAccount) -> Unit, onGroupMenu: (CaGroup) -> Unit,
    onCollapse: (CaGroup, Boolean) -> Unit, rename: CaRename? = null,
) {
    val c = Aioa.colors
    val prefs = LocalContext.current.getSharedPreferences(CA_PREFS, android.content.Context.MODE_PRIVATE)
    // 折叠状态本机记住 (重进不丢), 没记过的用云端给的初值
    val shut = remember(gw) { mutableStateMapOf<String, Boolean>().apply { putAll(shutFromJson(prefs.getString(shutKey(gw), null))) } }
    if (s.list.accounts.isEmpty()) return Text("这条接入下还没有账号", c.textSecondary, 13)
    val q = query.trim()
    val ctx = TreeCtx(s, q, rename, onPick, onMenu, onGroupMenu, isClosed = { g -> q.isEmpty() && (shut[g.id] ?: g.collapsed) }) { g, closed ->
        shut[g.id] = closed
        prefs.edit().putString(shutKey(gw), shutToJson(shut.toMap())).apply()
        onCollapse(g, closed)
    }
    // #906 按 parentId 画三级树 (与 Web / CLI 同口径); 扁平分组时就是原来的一层
    groupKids(s.list.groups, null).forEach { g -> key(g.id) { GroupBranch(g, 0, ctx) } }
}

/** 画树要的, 一次往下传。 */
private class TreeCtx(
    val s: CaListState, val q: String, val rename: CaRename?, val onPick: (CaAccount) -> Unit, val onMenu: (CaAccount) -> Unit,
    val onGroupMenu: (CaGroup) -> Unit, val isClosed: (CaGroup) -> Boolean, val toggle: (CaGroup, Boolean) -> Unit,
)

private val TREE_INDENT = 14.dp

/** 一个分组: 组头 (计数是子孙里的账号), 子分组缩进一级, 再列直属账号。 */
@Composable
private fun GroupBranch(g: CaGroup, depth: Int, t: TreeCtx) {
    val c = Aioa.colors
    val list = t.s.list
    val own = groupSubtree(list.groups, g.id)
    val all = list.accounts.filter { it.groupId in own }
    val hits = all.filter { matches(it, t.q) }
    val rows = rowsOf(list, g.id).filter { matches(it, t.q) }
    val kids = groupKids(list.groups, g.id)
    // 循环体里不能 return@forEach 再接 composable lambda: 只重组本函数 (点分组头) 时槽表错位而崩溃 (#444), 跳过一律用 if, 每组按 id 记
    val hidden = (all.isEmpty() && g.id == UNGROUPED) || (t.q.isNotEmpty() && hits.isEmpty())
    if (!hidden) Column(Modifier.fillMaxWidth().padding(start = if (depth > 0) TREE_INDENT else 0.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val closed = t.isClosed(g)
        val busy = hits.count { isWorking(it, t.s.live[it.id], t.s.runs) }
        val rg = t.rename?.takeIf { it.editing == groupKey(g) }
        if (rg != null) KitInlineEdit(g.name, { v -> rg.group(g, v) }, Modifier.fillMaxWidth().padding(vertical = 6.dp),
            editing = true, onEditingChange = { if (!it) rg.end() }, label = "分组名称")
        else GroupHeader(g, all.size, busy, closed, root = depth == 0 && isTree(list.groups), onToggle = { t.toggle(g, !closed) },
            onMenu = { if (g.id != UNGROUPED) t.onGroupMenu(g) })
        if (!closed) {
            kids.forEach { k -> key(k.id) { GroupBranch(k, depth + 1, t) } }
            if (rows.isNotEmpty() || kids.isEmpty()) ListGroup {
                if (rows.isEmpty()) Text("空分组", c.textSecondary, 12, Modifier.padding(14.dp))
                rows.forEach { a ->
                    key(a.id) {
                        val ra = t.rename?.takeIf { it.editing == accountKey(a) }
                        if (ra != null) KitInlineEdit(a.name, { v -> ra.account(a, v) }, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                            editing = true, onEditingChange = { if (!it) ra.end() }, label = "账号名称", placeholder = a.label)
                        else AccountRow(a, t.s, t.onPick, t.onMenu)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GroupHeader(g: CaGroup, count: Int, busy: Int, closed: Boolean, root: Boolean, onToggle: () -> Unit, onMenu: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(AioaShape.tag)).combinedClickable(onLongClick = onMenu, onClick = onToggle).padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(if (closed) "chevron-right" else "chevron-down", c.textSecondary, 14.dp)
        // 一级三类用正文色加粗, 下级用次级色 (一眼分出归属)
        Text(g.name, if (root) c.text else c.textSecondary, 13, Modifier.weight(1f, fill = false), weight = if (root) FontWeight.SemiBold else FontWeight.Medium)
        SoftTag("$count", c.textSecondary)
        if (busy > 0) SoftTag("$busy 工作中", c.accent)
    }
}

/** 一个账号: KitRow (头像 + 名字 / 实时动态或会话 + 右侧剩余额度 / 时间), 下面一条细额度刻度条, 行间不画线; 长按出账号菜单。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AccountRow(a: CaAccount, s: CaListState, onPick: (CaAccount) -> Unit, onMenu: (CaAccount) -> Unit) {
    val c = Aioa.colors
    val entry = s.quotas[a.id]
    val q = quotaState(entry?.q)
    val live = s.live[a.id]
    val working = isWorking(a, live, s.runs)
    val activity = live?.text ?: a.activity ?: if (working) "正在工作中…" else ""
    val session = live?.sessionTitle ?: a.sessionTitle
    val qErr = entry?.q?.error != null
    val idle = listOfNotNull(session, a.email.takeIf { it.isNotEmpty() && it != a.label }).joinToString(" · ").ifEmpty { if (a.status == "offline") "离线" else "空闲" }
    val tags = buildList {
        if (a.pinned) add(KitTag("置顶"))
        a.platform?.let { add(KitTag(it, KitTone.Muted)) }
        if (q != null && q.remaining < LOW_PCT) add(KitTag(if (q.band == QuotaBand.Unavailable) "不可用" else "${q.remaining}%", if (q.band == QuotaBand.Unavailable) KitTone.Muted else KitTone.Danger))
        if (qErr) add(KitTag("额度出错", KitTone.Danger))
    }
    KitRow(
        a.label, if (working) activity else idle, subColor = if (working) c.accent else null,
        status = if (!working && a.lastActivityAt > 0) when0(a.lastActivityAt) else "", tags = tags,
        lead = { AccountAvatar(a.id, ROW_AVATAR.dp, moodOf(a, working, qErr)) },
        onClick = { onPick(a) }, onLong = { onMenu(a) },
        below = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BandBar(q, Modifier.weight(1f))
                if (q != null && q.hint.isNotEmpty()) Text(q.hint, c.textSecondary, 11)
            }
        },
    )
}

/** 各账号正在回复与最近落定的: 实时看完成情况, 点一下跳到那个会话。 */
@Composable
internal fun RecentRuns(runs: List<CaRun>, list: CaAccountList, onOpen: (CaRun) -> Unit) {
    val c = Aioa.colors
    val show = recentRuns(runs, RECENT_N)
    if (show.isEmpty()) return
    val live = show.count { it.status == RUN_RUNNING }
    SectionTitle("最近的回复", count = live)
    KitRowGroup {
        show.forEach { r ->
            val who = list.accounts.firstOrNull { it.id == r.accountId }?.label ?: r.accountId ?: "云端"
            KitRow(
                who, r.text,
                lead = { r.accountId?.let { AccountAvatar(it, ROW_AVATAR.dp, runMood(r.status)) } ?: KitAvatar(who, ROW_AVATAR.dp, com.hengxin.aioa.kit.Face.Other()) },
                end = { SoftTag(RUN_TEXT[r.status] ?: r.status, runColor(r.status)) },
                onClick = { onOpen(r) },
            )
        }
    }
}

internal fun runMood(status: String) = when (status) {
    RUN_RUNNING -> AvatarMood.Working
    "done" -> AvatarMood.Idle
    else -> AvatarMood.Error
}
