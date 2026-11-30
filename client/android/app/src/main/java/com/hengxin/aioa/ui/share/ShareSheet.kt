package com.hengxin.aioa.ui.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.OneRow
import com.hengxin.aioa.ui.RowAction
import com.hengxin.aioa.ui.settings.NoteRow
import com.hengxin.aioa.ui.settings.PrimaryAction
import kotlinx.coroutines.launch

/** 挂在外壳上: 有打开请求 (插件按钮, 命令 run.share, 待办看板) 就弹内核共享面板。 */
@Composable
fun ShareSheetHost() {
    val t = ShareState.request ?: return
    ShareSheet(t) { ShareState.request = null }
}

/**
 * 内核共享面板 (#204, 对照 Web ui/share/ShareSheet.tsx): 全部插件共用。选资源, 选角色 (只列该类型声明的), 选本部署的账号邀请;
 * 下面是这个资源现有成员, 可改角色或移除。底部弹层, 返回键关闭。
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ShareSheet(target: ShareTarget, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var data by remember { mutableStateOf<ShareSheetData?>(null) }
    var rid by remember { mutableStateOf(target.rid.orEmpty()) }
    var role by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf(setOf<String>()) }
    var message by remember { mutableStateOf("") }
    val reload: () -> Unit = {
        scope.launch {
            val (d, err) = ShareState.sheet(context, target.plugin, target.type)
            data = d
            if (d != null) {
                if (rid.isEmpty()) rid = d.resources.firstOrNull()?.first.orEmpty()
                if (role.isEmpty()) role = d.roles.lastOrNull().orEmpty()
            }
            if (err != null) message = err
        }
    }
    LaunchedEffect(target) { reload() }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onClose, sheetState = sheet, containerColor = c.surface) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val d = data
            Text("共享${d?.label.orEmpty()}", c.text, 17, Modifier.padding(horizontal = 16.dp))
            NoteRow("数据仍归你, 只给你选的人看或改; 随时可以撤销。", c.textSecondary)
            if (d == null) NoteRow(message.ifEmpty { "加载中..." }, c.textSecondary)
            else if (d.resources.isEmpty()) NoteRow("还没有可共享的${d.label}", c.textSecondary)
            else {
                FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    d.resources.forEach { (id, title) -> Chip(title, rid == id) { rid = id } }
                }
                FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    d.roles.forEach { r -> Chip(roleText(r), role == r) { role = r } }
                }
                val members = d.members.filter { it.rid == rid }
                val taken = members.map { it.member }.toSet()
                d.people.filter { it.id !in taken }.forEach { p ->
                    OneRow(if (p.id in picked) "check" else "user", p.display, pad = 16, onClick = { picked = if (p.id in picked) picked - p.id else picked + p.id })
                }
                PrimaryAction(if (picked.isEmpty()) "选人后邀请" else "邀请 ${picked.size} 人", enabled = picked.isNotEmpty() && role.isNotEmpty() && rid.isNotEmpty()) {
                    scope.launch {
                        val errs = picked.mapNotNull { ShareState.invite(context, d.plugin, d.type, rid, it, role) }
                        message = errs.firstOrNull() ?: "邀请已发出, 对方接受后生效"
                        picked = emptySet()
                        reload()
                    }
                }
                if (members.isNotEmpty()) Text("已共享给", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp))
                members.forEach { m ->
                    val pending = if (m.state == SHARE_PENDING) " · 待接受" else ""
                    OneRow("user", m.memberName, roleText(m.role) + pending, pad = 16) {
                        val other = d.roles.firstOrNull { it != m.role }
                        if (other != null) RowAction("改为${roleText(other)}") { scope.launch { message = ShareState.setRole(context, m, other) ?: "已改为${roleText(other)}"; reload() } }
                        RowAction("移除", danger = true) { scope.launch { message = ShareState.drop(context, m) ?: "已移除"; reload() } }
                    }
                }
                if (message.isNotEmpty()) NoteRow(message, c.textSecondary)
            }
        }
    }
}
