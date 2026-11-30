package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.launch

// 会话切换 (#187, 对照 Web SessionPicker.tsx): 顶部一个按钮显示当前会话, 点开是底部抽屉里的列表,
// 抽屉内滚动, 一次只给一页, 滚到底再加; 聊天对话在最上, 其余按最近更新; 可搜索, 可只看工作中, 每行可删
private const val PAGE = 30
private const val LOAD_AHEAD = 5

/** 对话页顶部的会话按钮: 当前会话名, 工作中转圈, 有几个在工作。 */
@Composable
internal fun SessionBar(projects: List<CaProject>?, session: String?, onOpen: () -> Unit) {
    val c = Aioa.colors
    val cur = projects?.firstOrNull { it.id == session }
    val working = projects?.count { it.working() } ?: 0
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).clip(RoundedCornerShape(10.dp)).border(1.dp, c.border, RoundedCornerShape(10.dp)).pressable(onOpen).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (cur?.working() == true) Spinner(16.dp) else Icon(if (cur?.kind == MAIN_KIND) "message-circle" else "folder", c.textSecondary, 16.dp)
        Text(if (projects == null) "加载会话中" else cur?.titleText() ?: "选择会话", c.text, 14, Modifier.weight(1f))
        if (working > 0) SoftTag("$working 工作中", WORKING_BLUE)
        Icon("chevron-down", c.textSecondary, 16.dp)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SessionSheet(
    projects: List<CaProject>, session: String?, liveText: String?,
    onPick: (String) -> Unit, onDelete: suspend (CaProject) -> Unit, onNew: () -> Unit, onClose: () -> Unit,
) {
    val c = Aioa.colors
    var q by remember { mutableStateOf("") }
    var onlyWorking by remember { mutableStateOf(false) }
    var count by remember { mutableIntStateOf(PAGE) }
    var asking by remember { mutableStateOf<CaProject?>(null) }
    val list = remember(projects, q, onlyWorking) { filterProjects(projects, q, onlyWorking) }
    val state = rememberLazyListState()
    LaunchedEffect(q, onlyWorking) { count = PAGE; state.scrollToItem(0) }
    val nearEnd by remember { derivedStateOf { (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= count - LOAD_AHEAD } }
    LaunchedEffect(nearEnd, list.size) { if (nearEnd && count < list.size) count += PAGE }
    val working = projects.count { it.working() }
    ModalBottomSheet(onClose, containerColor = c.popover) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 14.dp).padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SearchBox(q, "搜索 ${projects.size} 个会话", { q = it })
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Chip("全部 ${projects.size}", !onlyWorking) { onlyWorking = false }
                Chip("工作中 $working", onlyWorking) { onlyWorking = true }
                Box(Modifier.weight(1f))
                HxButton("新建项目", { onClose(); onNew() }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "plus")
            }
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 480.dp), state) {
                items(list.take(count), key = { it.id }) { p ->
                    SessionRow(p, p.id == session, liveText, { onPick(p.id); onClose() }, if (p.kind == MAIN_KIND) null else ({ asking = p }))
                }
                if (list.isEmpty()) item { Text(if (onlyWorking) "没有正在工作的会话" else "没有匹配的会话", c.textSecondary, 13, Modifier.padding(vertical = 24.dp).fillMaxWidth()) }
                if (count < list.size) item { Text("继续下滑加载更多 (${list.size - count})", c.textSecondary, 11, Modifier.padding(vertical = 8.dp).fillMaxWidth()) }
            }
        }
    }
    asking?.let { p -> DeleteAsk(p, { asking = null }) { onDelete(p) } }
}

@Composable
private fun SessionRow(p: CaProject, active: Boolean, liveText: String?, onPick: () -> Unit, onDelete: (() -> Unit)?) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (active) c.surfaceAlt else c.popover).pressable(onPick).padding(start = 10.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(if (p.kind == MAIN_KIND) "message-circle" else "folder", if (p.working()) WORKING_BLUE else c.textSecondary, 18.dp)
        Column(Modifier.weight(1f)) {
            Text(p.titleText(), c.text, 14, weight = if (active) FontWeight.SemiBold else FontWeight.Normal)
            val sub = when {
                p.working() && !liveText.isNullOrEmpty() -> liveText
                p.kind == MAIN_KIND -> "聊天对话"
                p.activityAt > 0 -> "${when0(p.activityAt)} 更新"
                else -> "项目对话"
            }
            Text(sub, if (p.working()) WORKING_BLUE else c.textSecondary, 11)
        }
        when {
            p.working() -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { Spinner(12.dp); Text("工作中", WORKING_BLUE, 11) }
            p.status == "unread" -> Box(Modifier.size(8.dp).clip(CircleShape).background(WORKING_BLUE))
        }
        if (onDelete != null) Box(Modifier.size(36.dp).clip(CircleShape).pressable(onDelete), contentAlignment = Alignment.Center) { Icon("trash-2", c.textSecondary, 16.dp) }
    }
}

@Composable
private fun DeleteAsk(p: CaProject, onDismiss: () -> Unit, onConfirm: suspend () -> Unit) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("删除 \"${p.titleText()}\"?", c.text, 17) },
        text = { Text("会从云端删除这个对话, 不能恢复。", c.textSecondary, 13, maxLines = 3) },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    runCatching { onConfirm() }.onSuccess { onDismiss() }.onFailure { toastOf(context, it.message) }
                    busy = false
                }
            }, enabled = !busy) { Text(if (busy) "删除中" else "删除", c.danger, 14) }
        },
        dismissButton = { TextButton(onDismiss, enabled = !busy) { Text("取消", c.textSecondary, 14) } },
    )
}

/** Hark 403 的提示: 直接给换 IP 与重试。 */
@Composable
internal fun ForbiddenNotice(rotating: Boolean, onRotate: () -> Unit, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.warning.copy(alpha = 0.12f)).border(1.dp, c.warning.copy(alpha = 0.35f), RoundedCornerShape(12.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("alert-triangle", c.warning, 18.dp)
            Text("$FORBIDDEN_TEXT, 换一个可用 IP 后重试。", c.text, 13, Modifier.weight(1f), maxLines = 4)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton(if (rotating) "换 IP 中" else "随机换一个可用 IP", onRotate, size = HxButtonSize.Sm, icon = "repeat", enabled = !rotating)
            HxButton("重试", onRetry, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "refresh-cw")
        }
    }
}
