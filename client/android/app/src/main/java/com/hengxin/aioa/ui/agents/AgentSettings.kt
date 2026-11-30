package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.Constants
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.ChatAgent
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.chat.Onboard
import com.hengxin.aioa.ui.chat.SenderEditSheet
import com.hengxin.aioa.ui.chat.Senders
import com.hengxin.aioa.ui.groupinfo.AgentGlyph
import com.hengxin.aioa.ui.groupinfo.GiDanger
import com.hengxin.aioa.ui.groupinfo.GiPage
import com.hengxin.aioa.ui.groupinfo.GiValue
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val CANCEL = "取消"
private const val NAME_IDLE_MS = 700L

// 当前打开的弹层
private sealed interface Layer {
    data class Guide(val text: String) : Layer
    data class Send(val ob: Onboard) : Layer
    data object Edit : Layer
    data object Remove : Layer
    data object Rotate : Layer
    data class Auto(val on: Boolean) : Layer
    data class Sender(val sid: String) : Layer
}

/** 本群 + 其它几个; 空为只能发不能读。 */
fun readsText(group: String, reads: List<String>): String = when {
    reads.isEmpty() -> "只能发, 不能读"
    group in reads -> if (reads.size == 1) "本群" else "本群 + ${reads.size - 1} 个"
    else -> "${reads.size} 个群"
}

/** 可读的群列出群名 (#139, 旧版就是这样): 本群在前, 其余按群名。 */
fun readsNames(group: String, reads: List<String>, title: (String) -> String): String = when {
    reads.isEmpty() -> "只能发, 不能读"
    else -> (listOfNotNull("本群".takeIf { group in reads }) + reads.filter { it != group }.map(title).sorted()).joinToString(", ")
}

/**
 * Agent 设置 (#137, 按 #117 定论): 云 Agent 靠 skill 干活, 记忆在它自己那边, 触发方式由它上报。
 * 能改的只有名字, 可读的群, 大更新自动执行; 其余只读; 操作是复制接入语, 重新接入, 移出本群。
 */
@Composable
fun AgentSettingsPage(model: ChatModel, group: String, keyId: String, onBack: () -> Unit) {
    val dir = model.groups.directory
    // 按来源找 (#201): 重新接入后 keyId 会换, 按 keyId 找会把页面当成 "被移出" 关掉, 连带丢了新接入语
    val sourceId = remember(keyId) { dir.metas[group]?.agents?.firstOrNull { it.keyId == keyId }?.sourceId }
    val meta = dir.metas[group]
    val index = meta?.agents?.indexOfFirst { if (sourceId != null) it.sourceId == sourceId else it.keyId == keyId } ?: -1
    val a = meta?.agents?.getOrNull(index)
    if (a == null) {
        // 被移出或群没了: 退回上一级
        LaunchedEffect(keyId) { onBack() }
        return
    }
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val now = rememberNow()
    val listening = a.keyId in model.groups.presence.listening(group, now)
    val state = stateOf(a, listening)
    val access = agentAccess(a, now, listening, group)
    val fresh = OneTimePrompts.get(a.sourceId, a.keyId)
    var layer by remember { mutableStateOf<Layer?>(null) }
    var copied by remember { mutableStateOf(false) }
    val fail = { e: Throwable -> dir.error = e.message }
    // 用新密钥报到后, 一次性接入语就没用了
    LaunchedEffect(fresh, access.steps[2].state) { if (fresh != null && access.steps[2].state == StepState.DONE) OneTimePrompts.drop(a.sourceId) }
    val copyPrompt = { scope.launch { dir.savedPrompt(group, a.keyId).onSuccess { clipboard.setText(AnnotatedString(it)); copied = true }.onFailure(fail) } }
    // 主人起的显示名 (发送者别名) 优先 (#121)
    val shown = MentionOps.agentName(a)
    GiPage("${Constants.CLOUD_AGENT} 设置", "$shown · ${meta.title ?: group}", onBack) {
        Panel(Modifier.padding(top = 14.dp).fillMaxWidth()) {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                AgentGlyph(agentTone(index), 56, a.sourceId)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(shown, c.text, 20, weight = FontWeight.SemiBold)
                    Text(stateLine(a, state, now) + if (a.pending) " · 指令待更新" else if (a.joined != null) " · 指令已同步" else "", c.textSecondary, 13)
                }
                AgentStateTag(a, state, access.worst == AccessLevel.ERROR)
            }
        }
        dir.error?.let { e -> com.hengxin.aioa.ui.ErrorNote(e, Modifier.padding(top = 8.dp), onDismiss = { dir.error = null }) }
        // 接入 (#201): 步骤, 中间态, 接入语, 重新接入放最上面, 出问题一眼能看到
        HomeSection("接入") {
            AccessStepsRow(access.steps, now)
            access.issues.forEach { i ->
                val fix = if (i.key == ISSUE_REVOKED && fresh == null) AccessFix.ROTATE else i.fix?.takeIf { it != AccessFix.PROMPT || fresh == null }
                AccessIssueCard(i, fix) { f ->
                    when (f) {
                        AccessFix.PROMPT -> copyPrompt()
                        AccessFix.ROTATE -> layer = Layer.Rotate
                        AccessFix.SETTINGS -> layer = Layer.Edit
                        AccessFix.WAIT -> Unit
                    }
                }
            }
            if (access.issues.isEmpty()) HomeRow("接入正常", if (listening) "它正在监听本群" else "密钥, 报到与运行都对得上", end = { Icon("circle-check", c.success, 16.dp) })
            fresh?.let { ob -> HomeRow("新接入语 (含密钥)", "只在本次打开 App 期间保留, 发给它后自动清掉", divider = true, end = { Icon("key-round", c.danger, 16.dp) }, onClick = { layer = Layer.Send(ob) }) }
            HomeRow(if (copied) "已复制接入语" else "复制接入语 (不含密钥)", "给已经拿着当前密钥的 Agent; 它没有密钥就只能重新接入", divider = true, end = { Icon("copy", c.textSecondary, 16.dp) }, onClick = { copyPrompt() })
            HomeRow("查看指令", "按段展示当前接入语", divider = true, end = { Icon("file-text", c.textSecondary, 16.dp) }, onClick = {
                scope.launch { dir.savedPrompt(group, a.keyId).onSuccess { layer = Layer.Guide(it) }.onFailure(fail) }
            })
            // 会作废旧密钥, 先确认 (#139)
            HomeRow("重新接入", a.rotated?.let { "作废旧密钥, 换一份新的接入语 · 上次 ${ago(it, now)}" } ?: "作废旧密钥, 换一份新的接入语", divider = true, end = { Icon("refresh-cw", hxPalette().chart3, 16.dp) }, onClick = { layer = Layer.Rotate })
        }
        HomeSection("基本") {
            // 名字只有一处 (#139): 这里改的就是发言时的名字, 头像单独一行; 改动实时保存 (#201)
            GiValue("名字", shown, false) { layer = Layer.Edit }
            a.sourceId?.let { sid -> GiValue("头像", if (Senders.avatarOf(sid) != null) "已设置" else "默认", true) { layer = Layer.Sender(sid) } }
            GiValue("可读的群", readsNames(group, a.reads, dir::title) + (a.plugin?.let { " · 插件 $it" } ?: ""), true) { layer = Layer.Edit }
        }
        AgentRunSection(group, a, now)
        AgentVersionSection(group, a, now) { layer = Layer.Auto(it) }
        AgentRecordSection(model, group, a, now)
        HomeSection("") { GiDanger("移出本群", false) { layer = Layer.Remove } }
    }
    val rotate: () -> Unit = { scope.launch { dir.rotate(group, a.keyId).onSuccess { OneTimePrompts.put(it); layer = Layer.Send(it) }.onFailure(fail) } }
    AgentLayers(model, group, a, layer, rotate, { layer = null }) { copied = false }
}

@Composable
private fun AgentLayers(model: ChatModel, group: String, a: ChatAgent, layer: Layer?, rotate: () -> Unit, close: () -> Unit, onAuto: () -> Unit) {
    val dir = model.groups.directory
    val scope = rememberCoroutineScope()
    val danger = MaterialTheme.colorScheme.error
    when (layer) {
        is Layer.Guide -> GuideSheet(a.name, layer.text, close)
        is Layer.Send -> SendDialog(model, group, a.name, layer.ob, close)
        Layer.Edit -> EditDialog(model, group, a, { name, reads -> scope.launch { dir.editAgent(group, a.keyId, name, reads)?.let { dir.error = it } } }, close)
        Layer.Rotate -> AlertDialog(
            onDismissRequest = close,
            title = { androidx.compose.material3.Text("重新接入 ${a.name}?") },
            text = { androidx.compose.material3.Text("旧密钥立即作废, 它在新接入语发过去之前都连不上。新接入语会留在这一页的 \"接入\" 区, 关掉弹窗也能回来复制。") },
            confirmButton = { TextButton({ close(); rotate() }) { androidx.compose.material3.Text("重新接入", color = danger) } },
            dismissButton = { TextButton(close) { androidx.compose.material3.Text(CANCEL) } },
        )
        Layer.Remove -> AlertDialog(
            onDismissRequest = close,
            title = { androidx.compose.material3.Text("移出 ${a.name}?") },
            text = { androidx.compose.material3.Text("它的密钥会立即作废, 已发的消息保留。") },
            confirmButton = { TextButton({ scope.launch { dir.removeAgent(group, a.keyId)?.let { dir.error = it } ?: OneTimePrompts.drop(a.sourceId) }; close() }) { androidx.compose.material3.Text("移出", color = danger) } },
            dismissButton = { TextButton(close) { androidx.compose.material3.Text(CANCEL) } },
        )
        is Layer.Auto -> AlertDialog(
            onDismissRequest = close,
            title = { androidx.compose.material3.Text(if (layer.on) "开启大更新自动执行?" else "关闭大更新自动执行?") },
            text = { androidx.compose.material3.Text("开着时 Agent 遇到大版本也自己运行 hxaioa update (只装 GitHub 官方 release 并校验 sha256); 关着时它会等你在群里回 \"同意更新\"。拨开关马上生效, 不用重发接入语。") },
            confirmButton = {
                TextButton({ scope.launch { dir.setAutoMajor(group, a.keyId, layer.on)?.let { dir.error = it } }; onAuto(); close() }) {
                    androidx.compose.material3.Text(if (layer.on) "开启" else "关闭")
                }
            },
            dismissButton = { TextButton(close) { androidx.compose.material3.Text(CANCEL) } },
        )
        is Layer.Sender -> SenderEditSheet(layer.sid, MentionOps.agentName(a), dir, close)
        null -> Unit
    }
}

/** 名字与可读的群 (#201): 改了就存, 不用点保存; 名字停手 0.7 秒或关掉时存。 */
@Composable
private fun EditDialog(model: ChatModel, group: String, agent: ChatAgent, save: (String, List<String>) -> Unit, close: () -> Unit) {
    var name by remember { mutableStateOf(MentionOps.agentName(agent)) }
    var reads by remember { mutableStateOf(agent.reads.toSet()) }
    var saved by remember { mutableStateOf(name to reads) }
    val flush = {
        if (name.isNotBlank() && (name.trim() to reads) != saved) {
            saved = name.trim() to reads
            save(name.trim(), reads.toList())
        }
    }
    LaunchedEffect(reads) { flush() }
    LaunchedEffect(name) {
        delay(NAME_IDLE_MS)
        flush()
    }
    AlertDialog(
        onDismissRequest = { flush(); close() },
        title = { androidx.compose.material3.Text("编辑 ${agent.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AgentForm(model, group, name, { name = it }, reads, { reads = it })
                androidx.compose.material3.Text(if ((name.trim() to reads) == saved) "已自动保存" else "正在保存...", color = MaterialTheme.colorScheme.outline, fontSize = 12.sp)
            }
        },
        confirmButton = { TextButton({ flush(); close() }) { androidx.compose.material3.Text("完成") } },
    )
}
