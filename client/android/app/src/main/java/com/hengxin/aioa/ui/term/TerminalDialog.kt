package com.hengxin.aioa.ui.term

import com.hengxin.aioa.kit.kitClickable
import android.content.ClipboardManager
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.zIndex
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.MetricsState

private const val ESC = "\u001b"
private val KEY_SHAPE = RoundedCornerShape(AioaShape.tag)
// 平板 / 横屏 (WindowSizeClass 的 medium 起): 状态写在标签栏右边, 不另占一行
private val MEDIUM_WIDTH = 600.dp
// expanded 起: 左栏 (文件) 常驻在终端左边; 更窄时盖在终端上
private val EXPANDED_WIDTH = 840.dp
private val FILES_WIDTH = 300.dp

private fun quote(p: String) = "'" + p.replace("'", "'\\''") + "'"

/** 快捷键栏: 软键盘上没有或不好按的键。 */
private val KEYS = listOf(
    "Esc" to ESC, "Tab" to "\t", "↑" to "$ESC[A", "↓" to "$ESC[B", "←" to "$ESC[D", "→" to "$ESC[C",
    "|" to "|", "~" to "~", "/" to "/", "-" to "-", "Home" to "$ESC[H", "End" to "$ESC[F",
)

private fun b64(text: String) = Base64.encodeToString(text.toByteArray(), Base64.NO_WRAP)

/**
 * 全屏终端 (#206): 多个标签 (每个一个会话, 可以是不同主机), 断线显示重连中并自动接回;
 * 关标签结束那个会话, 关窗口结束全部。onAdd 让页面再开一个 (同一台主机或选别的), 要不要输密码由页面决定。
 * 左栏 (#206): 文件加底部主机占用, 平板常驻, 手机盖在终端上; Docker 是资源页里的独立页面 (ui/docker)。
 */
@Composable
fun TerminalDialog(
    hub: TermHub,
    metrics: MetricsState,
    tabs: List<TermTab>,
    active: String,
    onSelect: (String) -> Unit,
    onAdd: (String) -> Unit,
    onCloseTab: (String) -> Unit,
    onClose: () -> Unit,
) {
    val states = remember { mutableMapOf<String, TermPaneState>() }
    fun stateOf(sid: String) = states.getOrPut(sid) { TermPaneState() }
    states.keys.retainAll(tabs.map { it.sid }.toSet())
    val cur = tabs.firstOrNull { it.sid == active } ?: tabs.firstOrNull()
    val curState = cur?.let { stateOf(it.sid) }
    LaunchedEffect(cur?.sid) { curState?.focus() }
    val context = LocalContext.current
    var side by remember { mutableStateOf(false) }
    val c = Aioa.colors
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onClose)
        BoxWithConstraints(Modifier.fillMaxSize().background(c.background)) {
            val wide = maxWidth >= MEDIUM_WIDTH
            val dock = maxWidth >= EXPANDED_WIDTH
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        tabs.forEach { t -> TabChip(t, stateOf(t.sid), t.sid == cur?.sid, { onSelect(t.sid) }, { onCloseTab(t.sid) }) }
                        cur?.let { t -> Key("+") { onAdd(t.subject) } }
                    }
                    if (cur != null) Text(if (side) "收起侧栏" else "侧栏", c.accent, 15, Modifier.padding(start = 10.dp).kitClickable { side = !side })
                    if (wide && curState != null) Text(if (curState.phase == Phase.READY) "已连接" else curState.note, c.textSecondary, 12, Modifier.padding(start = 8.dp))
                    Text("关闭", c.accent, 15, Modifier.padding(start = 14.dp).kitClickable(onClick = onClose))
                }
                if (!wide && curState != null && curState.phase != Phase.READY) Text(curState.note, c.textSecondary, 12, Modifier.padding(horizontal = 12.dp))
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    val panel = @Composable { m: Modifier, close: (() -> Unit)? ->
                        if (cur != null && curState != null) key(cur.sid) {
                            val live = curState.phase == Phase.READY
                            TermSide(close, m, footer = { HostStats(metrics, cur.subject) }) {
                                TermFiles(hub.fs(cur.sid), live, { dir -> hub.input(cur.sid, b64("cd ${quote(dir)}\r")); if (!dock) side = false }, null, Modifier.weight(1f))
                            }
                        }
                    }
                    if (side && dock) panel(Modifier.width(FILES_WIDTH).fillMaxHeight(), null)
                    Box(Modifier.weight(1f).fillMaxHeight()) {
                        // 所有标签都在组合里 (会话和画面都留着), 当前的放最上面, 其余透明
                        tabs.forEach { t ->
                            val on = t.sid == cur?.sid
                            key(t.sid) { TermPane(hub, t, stateOf(t.sid), Modifier.fillMaxSize().zIndex(if (on) 1f else 0f).alpha(if (on) 1f else 0f)) }
                        }
                        if (side && !dock) Box(Modifier.fillMaxSize().zIndex(3f)) { panel(Modifier.fillMaxSize()) { side = false } }
                    }
                }
                if (cur != null && curState != null) {
                    KeyRow(curState, { seq -> hub.input(cur.sid, seq) }) {
                        val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
                        val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
                        if (!text.isNullOrEmpty()) hub.input(cur.sid, b64(text))
                    }
                }
            }
        }
    }
}

@Composable
private fun KeyRow(state: TermPaneState, send: (String) -> Unit, paste: () -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Key("Ctrl", on = state.ctrl) { state.toggleCtrl() }
        KEYS.forEach { (label, seq) -> Key(label) { send(b64(seq)) } }
        Key("粘贴", onClick = paste)
    }
}

@Composable
private fun TabChip(tab: TermTab, state: TermPaneState, on: Boolean, onClick: () -> Unit, onClose: () -> Unit) {
    val c = Aioa.colors
    val dot = when (state.phase) {
        Phase.READY -> c.success
        Phase.CLOSED -> c.textSecondary
        else -> c.warning
    }
    Row(
        Modifier.clip(KEY_SHAPE).background(if (on) c.surfaceAlt else Color.Transparent).kitClickable(onClick = onClick)
            .padding(start = 10.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
        Text(tab.title, if (on) c.text else c.textSecondary, 13, Modifier.padding(start = 6.dp), if (on) FontWeight.SemiBold else FontWeight.Normal)
        Text("×", c.textSecondary, 15, Modifier.padding(start = 6.dp).kitClickable(onClick = onClose).padding(horizontal = 4.dp))
    }
}

@Composable
private fun Key(label: String, on: Boolean = false, onClick: () -> Unit) {
    val c = Aioa.colors
    Box(
        Modifier.clip(KEY_SHAPE).background(if (on) c.accent else c.surfaceAlt).kitClickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) { Text(label, if (on) c.onAccent else c.text, 13) }
}
