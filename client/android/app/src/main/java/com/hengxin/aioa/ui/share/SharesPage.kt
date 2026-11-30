package com.hengxin.aioa.ui.share

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.ui.OneRow
import com.hengxin.aioa.ui.RowAction
import com.hengxin.aioa.ui.settings.NoteRow
import com.hengxin.aioa.ui.settings.RowDivider
import com.hengxin.aioa.ui.settings.SettingsGroup
import com.hengxin.aioa.ui.settings.SettingsPage
import com.hengxin.aioa.ui.settings.SettingsPageFrame
import kotlinx.coroutines.launch

private const val ROW_PAD = 16
private const val ICON_SHARE = "users"

// 资源怎么称呼: "点子待办 · 分区 "生活""
private fun what(s: ShareRow) = "${s.pluginName} · ${s.label} \"${s.title}\""

/**
 * 我的 → 共享 (#204, 对照 Web ui/me/Shares.tsx): 跨插件统一。待处理的邀请 (接受 / 拒绝), 共享给我的 (退出),
 * 我共享出去的 (撤销, 管理打开共享面板)。数据始终归所有者。
 */
@Composable
fun SharesPage(onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var message by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { ShareState.refresh(context) }
    val run: (suspend () -> String?, String) -> Unit = { fn, ok -> scope.launch { message = fn() ?: ok } }
    val inbox = ShareState.incoming.filter { it.state == SHARE_PENDING }
    val joined = ShareState.incoming.filter { it.state != SHARE_PENDING }
    SettingsPageFrame(SettingsPage.SHARES.title, onBack) {
        SettingsGroup("待处理的邀请 (${inbox.size})") {
            if (inbox.isEmpty()) NoteRow("没有待处理的邀请", c.textSecondary)
            inbox.forEachIndexed { i, s ->
                if (i > 0) RowDivider()
                OneRow(ICON_SHARE, "${s.ownerName} 邀请你${if (s.role == SHARE_WRITE) "一起编辑" else "查看"}", pad = ROW_PAD, sub = what(s)) {
                    RowAction("接受") {
                        scope.launch {
                            val (err, on) = ShareState.accept(context, s)
                            message = err ?: if (on) "已加入 ${s.title}" else "已加入 ${s.title}; 先在 我的 > 插件市场 里启用 ${s.pluginName} 才看得到"
                        }
                    }
                    RowAction("拒绝", danger = true) { run({ ShareState.decline(context, s) }, "已拒绝") }
                }
            }
        }
        SettingsGroup("共享给我的") {
            if (joined.isEmpty()) NoteRow("还没有人共享给你", c.textSecondary)
            joined.forEachIndexed { i, s ->
                if (i > 0) RowDivider()
                OneRow(ICON_SHARE, what(s), "${s.ownerName} · ${roleText(s.role)}", pad = ROW_PAD) {
                    RowAction("退出", danger = true) { run({ ShareState.drop(context, s) }, "已退出") }
                }
            }
        }
        SettingsGroup("我共享出去的", "改角色在共享面板里。") {
            if (ShareState.outgoing.isEmpty()) NoteRow("还没有共享给别人; 在插件里点 \"共享\" 发起", c.textSecondary)
            ShareState.outgoing.forEachIndexed { i, s ->
                if (i > 0) RowDivider()
                val pending = if (s.state == SHARE_PENDING) " · 待接受" else ""
                OneRow(ICON_SHARE, what(s), "${s.memberName} · ${roleText(s.role)}$pending", pad = ROW_PAD) {
                    RowAction("管理") { ShareState.open(ShareTarget(s.plugin, s.type, s.rid)) }
                    RowAction("撤销", danger = true) { run({ ShareState.drop(context, s) }, "已撤销") }
                }
            }
        }
        if (message.isNotEmpty()) SettingsGroup { NoteRow(message, c.textSecondary) }
    }
}
