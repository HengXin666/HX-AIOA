package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.OverlayTier
import com.hengxin.aioa.kit.liuli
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
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable

// 账号列表 (#187, 对照 Web AccountList.tsx): 搜索, 分组 (数量与工作中, 折叠存本机并写回云端), 每行头像, 名字为主邮箱为辅, 实时动态或会话标题, 额度条与刷新提示。
// 手机上没有悬停菜单: 长按行出账号菜单, 长按分组标题出分组菜单
private const val LOW_PCT = 20
private const val ROW_AVATAR = 44
private const val RECENT_N = 3

/** 列表页用到的状态, 一次传进来。 */
internal class CaListState(
    val list: CaAccountList,
    val quotas: Map<String, CaQuotaEntry>,
    val runs: List<CaRun>,
    val live: Map<String, CaLive>,
)

@Composable
internal fun SearchBox(value: String, hint: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(
        modifier.height(38.dp).liuli(RoundedCornerShape(10.dp), OverlayTier.input).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon("search", c.textSecondary, 16.dp)
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(hint, c.textSecondary, 14)
            BasicTextField(value, onChange, Modifier.fillMaxWidth(), singleLine = true, textStyle = TextStyle(color = c.text, fontSize = 14.sp), cursorBrush = SolidColor(c.accent))
        }
        if (value.isNotEmpty()) Box(Modifier.size(28.dp).clip(CircleShape).pressable { onChange("") }, contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 14.dp) }
    }
}

@Composable
internal fun AccountGroups(
    s: CaListState, gw: String, query: String, onPick: (CaAccount) -> Unit, onMenu: (CaAccount) -> Unit, onGroupMenu: (CaGroup) -> Unit,
    onCollapse: (CaGroup, Boolean) -> Unit,
) {
    val c = Aioa.colors
    val prefs = LocalContext.current.getSharedPreferences(CA_PREFS, android.content.Context.MODE_PRIVATE)
    // 折叠状态本机记住 (重进不丢), 没记过的用云端给的初值
    val shut = remember(gw) { mutableStateMapOf<String, Boolean>().apply { putAll(shutFromJson(prefs.getString(shutKey(gw), null))) } }
    if (s.list.accounts.isEmpty()) return Text("这条接入下还没有账号", c.textSecondary, 13)
    val q = query.trim()
    s.list.groups.forEach { g ->
        val all = rowsOf(s.list, g.id)
        val rows = all.filter { matches(it, q) }
        if (all.isEmpty() && g.id == UNGROUPED) return@forEach
        if (q.isNotEmpty() && rows.isEmpty()) return@forEach
        val closed = q.isEmpty() && (shut[g.id] ?: g.collapsed)
        val busy = rows.count { isWorking(it, s.live[it.id], s.runs) }
        GroupHeader(g, all.size, busy, closed, onToggle = {
            shut[g.id] = !closed
            prefs.edit().putString(shutKey(gw), shutToJson(shut.toMap())).apply()
            onCollapse(g, !closed)
        }, onMenu = { if (g.id != UNGROUPED) onGroupMenu(g) })
        if (closed) return@forEach
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.surface)) {
            if (rows.isEmpty()) Text("空分组", c.textSecondary, 12, Modifier.padding(14.dp))
            rows.forEach { a -> AccountRow(a, s, a.id == rows.first().id, onPick, onMenu) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GroupHeader(g: CaGroup, count: Int, busy: Int, closed: Boolean, onToggle: () -> Unit, onMenu: () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).combinedClickable(onLongClick = onMenu, onClick = onToggle).padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(if (closed) "chevron-right" else "chevron-down", c.textSecondary, 14.dp)
        Text(g.name, c.textSecondary, 12, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
        SoftTag("$count", c.textSecondary)
        if (busy > 0) SoftTag("$busy 工作中", c.accent)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AccountRow(a: CaAccount, s: CaListState, first: Boolean, onPick: (CaAccount) -> Unit, onMenu: (CaAccount) -> Unit) {
    val c = Aioa.colors
    val entry = s.quotas[a.id]
    val q = quotaState(entry?.q)
    val live = s.live[a.id]
    val working = isWorking(a, live, s.runs)
    val activity = live?.text ?: a.activity ?: if (working) "正在工作中…" else ""
    val session = live?.sessionTitle ?: a.sessionTitle
    val qErr = entry?.q?.error != null
    Column(Modifier.fillMaxWidth().combinedClickable(onLongClick = { onMenu(a) }, onClick = { onPick(a) })) {
        if (!first) Box(Modifier.padding(start = (ROW_AVATAR + 26).dp).fillMaxWidth().height(1.dp).background(c.border.copy(alpha = 0.5f)))
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AccountAvatar(a.id, ROW_AVATAR.dp, moodOf(a, working, qErr))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (a.pinned) Icon("pin", c.textSecondary, 12.dp)
                    Text(a.label, c.text, 15, Modifier.weight(1f), weight = FontWeight.Medium)
                    if (q != null && q.remaining < LOW_PCT) SoftTag(if (q.band == QuotaBand.Unavailable) "不可用" else "${q.remaining}%", if (q.band == QuotaBand.Unavailable) c.textSecondary else c.danger)
                    if (qErr) SoftTag("额度出错", c.danger)
                    if (!working && a.lastActivityAt > 0) Text(when0(a.lastActivityAt), c.textSecondary, 11)
                }
                if (working) Text(activity, c.accent, 13, weight = FontWeight.Medium)
                else {
                    val sub = listOfNotNull(session, a.email.takeIf { it.isNotEmpty() && it != a.label }).joinToString(" · ")
                    Text(sub.ifEmpty { if (a.status == "offline") "离线" else "空闲" }, c.textSecondary, 13)
                }
                Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BandBar(q, Modifier.weight(1f))
                    if (q != null && q.hint.isNotEmpty()) Text(q.hint, c.textSecondary, 10)
                }
            }
        }
    }
}

/** 各账号正在回复与最近落定的: 实时看完成情况, 点一下跳到那个会话。 */
@Composable
internal fun RecentRuns(runs: List<CaRun>, list: CaAccountList, onOpen: (CaRun) -> Unit) {
    val c = Aioa.colors
    val show = recentRuns(runs, RECENT_N)
    if (show.isEmpty()) return
    val live = show.count { it.status == RUN_RUNNING }
    HomeSection("最近的回复", count = live) {
        show.forEachIndexed { i, r ->
            val who = list.accounts.firstOrNull { it.id == r.accountId }?.label ?: r.accountId ?: "云端"
            HomeRow(
                who, r.text, divider = i > 0,
                lead = { r.accountId?.let { AccountAvatar(it, 28.dp, runMood(r.status)) } },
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
