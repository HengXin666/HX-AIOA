package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CountChip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitMenuBox
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.KitNameDialog
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.ui.cloudagent.CloudAccountAvatar

/** 网关里的一个分组 (#747): id 写回网关, name 是段头。 */
data class TargetGroup(val id: String, val name: String)

/**
 * 账号列表的编辑 (#741 #745 #747, 同 Web TargetEdit): 长按行出 重命名 / 移动到分组 / 新建分组 / 更换头像 / 恢复默认头像; 标题行 ⋯, 长按组头与列表底部空白出 新建分组。
 * App 写进网关的分组与账号名, 头像写账号设置 caFaces, 之后重读; groupOf 的键是 "网关/账号"。
 */
class TargetEdit(
    val groups: Map<String, List<TargetGroup>> = emptyMap(),
    val groupOf: Map<String, String> = emptyMap(),
    val faces: Set<String> = emptySet(),
    val rename: suspend (ConnectTarget, String) -> Unit = { _, _ -> },
    val move: (ConnectTarget, String) -> Unit = { _, _ -> },
    val addGroup: suspend (String, String, ConnectTarget?) -> Unit = { _, _, _ -> },
    val face: (ConnectTarget) -> Unit = {},
    val faceReset: (ConnectTarget) -> Unit = {},
)

// 账号列表占满手机的大半屏 (#747 主人: 列表要用上大面积), 列表自己滚
private val TARGET_LIST_MAX = 560.dp
private val TARGET_TAIL = 40.dp
private const val NEW_GROUP = "新建分组"
private const val EMPTY_GROUP = "空分组, 长按账号 移动到分组 把账号放进来"

@Composable
private fun TargetLabel(text: String, n: Int, modifier: Modifier = Modifier) = Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Text(text, Aioa.colors.text, 13, weight = FontWeight.Medium)
    CountChip(n)
}

/**
 * 接哪个账号 (#640 #653 #747, 同 Web TargetPick): 标题写总数, 列表在一张框里 (ListGroup, 空的也框住); 组头是 文件夹图标 + 加粗名 + 数量, 组间分隔线, 空分组也列;
 * 账号行 (头像, 名称, 邮箱 · 忙闲, 额度标签), 选中行高亮打勾; 账号多时列表内搜索; 选中后标题行右侧直达云 Agent。menuOf 只给截图: 打开时弹这一行的菜单。
 */
@Composable
internal fun TargetPick(
    list: List<ConnectTarget>?, value: String?, quotas: Map<String, ConnectQuota>, enabled: Boolean, onChange: (String) -> Unit, onGo: (ConnectTarget?) -> Unit,
    edit: TargetEdit? = null, menuOf: String? = null,
) {
    val c = Aioa.colors
    var query by remember { mutableStateOf("") }
    var renaming by remember { mutableStateOf<String?>(null) }
    var askGw by remember { mutableStateOf<String?>(null) }
    var asking by remember { mutableStateOf<ConnectTarget?>(null) }
    val all = list.orEmpty()
    val selected = all.firstOrNull { it.value == value }
    val canEdit = edit != null && enabled && all.isNotEmpty()
    val newGroup = { gw: String -> listOf(KitMenuItem(NEW_GROUP, "plus") { askGw = gw }) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TargetLabel(ConnectWs.TARGET_PICK, all.size, Modifier.weight(1f))
            selected?.let { t -> HxButton(ConnectWs.MANAGE, onClick = { onGo(t) }, variant = HxButtonVariant.Link, size = HxButtonSize.Xs) }
            if (canEdit) KitMenuBox({ newGroup(selected?.gateway ?: all.first().gateway) }, alignEnd = true) { open -> HxButton(onClick = open, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = "ellipsis") }
        }
        if (all.size > 5) Field(query, { query = it }, Modifier.fillMaxWidth(), placeholder = "搜索 ${all.size} 个账号", enabled = enabled)
        val needle = query.trim().lowercase()
        val shown = all.filter { t -> needle.isEmpty() || listOf(t.label, t.gatewayName, t.accountName, t.accountEmail, t.target.accountId).any { it?.lowercase()?.contains(needle) == true } }
        val many = all.map { it.gateway }.distinct().size > 1
        ListGroup {
            when {
                list == null -> Box(Modifier.padding(8.dp)) { KitLoading(rows = 2) }
                all.isEmpty() -> KitQuiet(ConnectWs.TARGET_NONE, Modifier.padding(12.dp), icon = "cloud", action = { HxButton(ConnectWs.TARGET_GO, onClick = { onGo(null) }, variant = HxButtonVariant.Secondary) })
                shown.isEmpty() -> KitQuiet("没有匹配的账号。", Modifier.padding(12.dp))
                else -> LazyColumn(Modifier.fillMaxWidth().heightIn(max = TARGET_LIST_MAX)) {
                    var first = true
                    shown.map { it.gateway }.distinct().forEach { g ->
                        val rows = shown.filter { it.gateway == g }
                        val secs = ConnectWs.sections(rows)
                        // 还没有账号的分组也成段 (#745 #747: 新建后看得到); 搜索时不列
                        val empty = if (needle.isNotEmpty() || edit == null) emptyList() else edit.groups[g].orEmpty().filter { x -> secs.none { it.first == x.name } }.map { it.name to emptyList<ConnectTarget>() }
                        (secs + empty).forEach { (sec, items) ->
                            val head = listOf(if (many) "${ConnectWs.TARGET_GATEWAY} · ${rows.first().gatewayName}" else "", sec).filter { it.isNotEmpty() }.joinToString(" · ")
                            val sep = !first
                            first = false
                            if (head.isNotEmpty() || sep) item(key = "s_${g}_$sec") {
                                Column {
                                    if (sep) Hairline(Modifier.padding(top = 6.dp))
                                    if (head.isNotEmpty()) KitMenuBox({ if (canEdit) newGroup(g) else emptyList() }) { open ->
                                        Row(
                                            Modifier.fillMaxWidth().pressable(null, if (canEdit) open else null).padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            Icon(if (sec.isNotEmpty()) "folder" else "cloud", c.textSecondary, 16.dp)
                                            Text(head, c.text, 13, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
                                            CountChip(items.size)
                                        }
                                    }
                                    if (items.isEmpty()) KitText(EMPTY_GROUP, Modifier.padding(horizontal = 12.dp, vertical = 6.dp), color = c.textSecondary)
                                }
                            }
                            items(items, key = { it.value }) { t -> TargetRow(t, t.value == value, quotas[t.value] ?: ConnectQuota.LOADING, enabled, edit.takeIf { canEdit }, renaming == t.value, menuOf == t.value, { renaming = if (it) t.value else null }, { asking = t }, onChange) }
                        }
                    }
                    // 列表底部的空白: 长按新建分组 (Web 是空白处右键)
                    if (canEdit) item(key = "tail") { KitMenuBox({ newGroup(selected?.gateway ?: all.first().gateway) }) { open -> Box(Modifier.fillMaxWidth().height(TARGET_TAIL).pressable(null, open)) } }
                }
            }
        }
        // 选中账号额度偏低或出错: 列表下一条提醒, 不拦着发
        ConnectWs.quotaWarn(value?.let { quotas[it] }).takeIf { it.isNotEmpty() }?.let { KitNotice(it, KitTone.Warning) }
    }
    val e = edit ?: return
    KitNameDialog(askGw != null, NEW_GROUP, { v -> askGw?.let { e.addGroup(it, v, null) } }, { askGw = null }, placeholder = "分组名称")
    KitNameDialog(asking != null, NEW_GROUP, { v -> asking?.let { e.addGroup(it.gateway, v, it) } }, { asking = null }, placeholder = "分组名称", description = asking?.let { "建好后把 ${it.label} 移进去" }.orEmpty())
}

@Composable
private fun TargetRow(
    t: ConnectTarget, on: Boolean, q: ConnectQuota, enabled: Boolean, edit: TargetEdit?, renaming: Boolean, menuOpen: Boolean,
    onRename: (Boolean) -> Unit, onAsk: () -> Unit, onChange: (String) -> Unit,
) {
    val c = Aioa.colors
    val acc = t.target.accountId
    if (renaming && edit != null) {
        Box(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) { KitInlineEdit(t.label, { v -> edit.rename(t, v) }, editing = true, onEditingChange = onRename, label = "账号名") }
        return
    }
    // 切点 ui.connect.target-menu (#741) 与 ui.agent.face (#745): 编辑项后接 更换头像 / 恢复默认头像; 没绑账号的候选没有菜单
    val items = {
        if (edit == null || acc == null) emptyList() else {
            val cur = edit.groupOf["${t.gateway}/$acc"]
            listOf(KitMenuItem("重命名", "pencil") { onRename(true) }, KitMenuItem.Sep) +
                edit.groups[t.gateway].orEmpty().map { g -> KitMenuItem("移到 ${g.name}", "folder", checked = g.id == cur) { if (g.id != cur) edit.move(t, g.id) } } +
                listOf(KitMenuItem(NEW_GROUP, "plus") { onAsk() }, KitMenuItem.Sep, KitMenuItem("更换头像", "image") { edit.face(t) }, KitMenuItem("恢复默认头像", "undo-2", hidden = acc !in edit.faces) { edit.faceReset(t) })
        }
    }
    KitMenuBox(items) { open ->
        androidx.compose.runtime.LaunchedEffect(menuOpen) { if (menuOpen) open() }
        KitRow(
            title = t.label,
            sub = listOfNotNull(t.accountEmail ?: t.accountName, ConnectWs.targetStatusLabel(t.status).takeIf { t.status == "working" || t.status == "busy" || t.status == "unread" }).joinToString(" · "),
            tags = quotaTags(q),
            selected = on,
            dim = !enabled && !on,
            lead = { CloudAccountAvatar(acc ?: t.value, 32.dp) },
            end = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (q.state == ConnectQuota.State.LOADING) KitLoading(inline = true)
                    if (on) Icon("circle-check", c.accent, 18.dp)
                }
            },
            onClick = { if (enabled && !on) onChange(t.value) },
            onLong = if (edit != null && acc != null) open else null,
        )
    }
}
