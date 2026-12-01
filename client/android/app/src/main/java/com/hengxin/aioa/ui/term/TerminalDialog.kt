package com.hengxin.aioa.ui.term

import android.content.ClipboardManager
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.zIndex
import com.hengxin.aioa.ui.MetricsState

private const val ESC = "\u001b"
private val BG = Color(0xFF0D1117)
private val KEY_BG = Color(0xFF21262D)
private val KEY_ON = Color(0xFF1F6FEB)
private val FG = Color(0xFFC9D1D9)
private val DIM = Color(0xFF8B949E)
private val OK = Color(0xFF3FB950)
private val WARN = Color(0xFFD29922)
// 平板 / 横屏 (WindowSizeClass 的 medium 起): 状态写在标签栏右边, 不另占一行
private val MEDIUM_WIDTH = 600.dp
// expanded 起: 左栏 (文件 / Docker) 常驻在终端左边; 更窄时盖在终端上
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
 * 左栏 (#206): 文件 / Docker 两页加底部主机占用, 平板常驻, 手机盖在终端上; 容器日志盖在终端区域上。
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
    var pane by remember { mutableStateOf(SidePane.FILES) }
    // 正在看日志的容器 (连同它所在的会话)
    var logs by remember { mutableStateOf<Pair<String, DkContainer>?>(null) }
    if (logs != null && tabs.none { it.sid == logs?.first }) logs = null
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onClose)
        BoxWithConstraints(Modifier.fillMaxSize().background(BG)) {
            val wide = maxWidth >= MEDIUM_WIDTH
            val dock = maxWidth >= EXPANDED_WIDTH
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        tabs.forEach { t -> TabChip(t, stateOf(t.sid), t.sid == cur?.sid, { onSelect(t.sid) }, { onCloseTab(t.sid) }) }
                        cur?.let { c -> Chip("+", KEY_BG) { onAdd(c.subject) } }
                    }
                    if (cur != null) Text(if (side) "收起侧栏" else "侧栏", color = KEY_ON, fontSize = 14.sp, modifier = Modifier.padding(start = 10.dp).clickable { side = !side })
                    if (wide && curState != null) Text(if (curState.phase == Phase.READY) "已连接" else curState.note, color = DIM, fontSize = 12.sp, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
                    Text("关闭", color = KEY_ON, fontSize = 14.sp, modifier = Modifier.padding(start = 14.dp).clickable(onClick = onClose))
                }
                if (!wide && curState != null && curState.phase != Phase.READY) Text(curState.note, color = DIM, fontSize = 12.sp, maxLines = 1, modifier = Modifier.padding(horizontal = 12.dp))
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    val panel = @Composable { m: Modifier, close: (() -> Unit)? ->
                        if (cur != null && curState != null) key(cur.sid) {
                            val live = curState.phase == Phase.READY
                            TermSide(pane, { pane = it }, close, m, footer = { HostStats(metrics, cur.subject) }) {
                                when (pane) {
                                    SidePane.FILES -> TermFiles(hub.fs(cur.sid), live, { dir -> hub.input(cur.sid, b64("cd ${quote(dir)}\r")); if (!dock) side = false }, null, Modifier.weight(1f))
                                    SidePane.DOCKER -> DockerPanel(
                                        hub.docker(cur.sid),
                                        live,
                                        onExec = { c -> hub.input(cur.sid, b64(execCommand(c.name))); if (!dock) side = false; curState.focus() },
                                        onLogs = { c -> logs = cur.sid to c; if (!dock) side = false },
                                        modifier = Modifier.weight(1f),
                                    )
                                }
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
                        logs?.let { (sid, c) -> key(sid, c.id) { DockerLogs(hub.docker(sid), c, { logs = null }, Modifier.fillMaxSize().zIndex(2f)) } }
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
    val dot = when (state.phase) {
        Phase.READY -> OK
        Phase.CLOSED -> DIM
        else -> WARN
    }
    Row(
        Modifier.clip(RoundedCornerShape(6.dp)).background(if (on) KEY_BG else Color.Transparent).clickable(onClick = onClick)
            .padding(start = 10.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
        Text(tab.subject, color = if (on) FG else DIM, fontSize = 13.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp))
        Text("×", color = DIM, fontSize = 15.sp, modifier = Modifier.padding(start = 6.dp).clickable(onClick = onClose).padding(horizontal = 4.dp))
    }
}

@Composable
private fun Chip(label: String, bg: Color, onClick: () -> Unit) {
    Box(Modifier.clip(RoundedCornerShape(6.dp)).background(bg).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp)) {
        Text(label, color = FG, fontSize = 14.sp)
    }
}

@Composable
private fun Key(label: String, on: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.clip(RoundedCornerShape(6.dp)).background(if (on) KEY_ON else KEY_BG).clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) { Text(label, color = FG, fontSize = 13.sp, fontFamily = FontFamily.Monospace) }
}
