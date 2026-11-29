package com.hengxin.aioa.ui.cloudagent

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 一个 Agent 的对话 (对照 Web ui/cloudagent/Conversation.tsx): 当前会话或账号下的项目会话;
// 发送后页面开着按 3 秒轮询 reply, 离开页面由服务端盯回复, 回完推到插件群 (App 关着也能收到)。
private const val TXT_WATCHED = "已登记盯回复, 回完会推到插件群"
private const val TXT_TIMEOUT = "等了太久, 回复好了会推到插件群"
private const val BUBBLE_MAX = 560
private const val TOOL_SUMMARY_LINES = 4

private data class Waiting(val messageId: String, val target: CaTarget, val since: Long)

@Composable
internal fun CloudAgentChat(api: CloudAgentApi, gateway: String, agent: CaAgent, modifier: Modifier = Modifier, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var projects by remember(agent.id) { mutableStateOf<List<CaProject>>(emptyList()) }
    var session by remember(agent.id) { mutableStateOf<String?>(null) }
    var list by remember(agent.id) { mutableStateOf<List<CaMessage>?>(null) }
    var draft by remember(agent.id) { mutableStateOf("") }
    var wait by remember(agent.id) { mutableStateOf<Waiting?>(null) }
    val target = if (session == null) CaTarget(gateway, agent.id) else CaTarget(gateway, agent.id, agent.accountId, session)
    val toast = { t: String -> Toast.makeText(context, t, Toast.LENGTH_SHORT).show() }
    suspend fun load() {
        runCatching { api.messages(target) }.onSuccess { list = it }.onFailure { list = list ?: emptyList(); toast(it.message ?: "加载失败") }
    }

    LaunchedEffect(agent.id) { projects = runCatching { api.projects(gateway, agent.accountId) }.getOrDefault(emptyList()) }
    LaunchedEffect(agent.id, session) { list = null; load() }
    LaunchedEffect(wait) {
        val w = wait ?: return@LaunchedEffect
        while (wait == w) {
            delay(CA_POLL_MS)
            if (System.currentTimeMillis() - w.since > CA_WAIT_MAX_MS) { wait = null; toast(TXT_TIMEOUT); break }
            // 单次失败不打断, 下一轮再取
            val r = runCatching { api.reply(w.target, w.messageId) }.getOrNull() ?: continue
            r.reply?.let { m -> list = (list ?: emptyList()).let { l -> if (l.any { it.id == m.id }) l.map { if (it.id == m.id) m else it } else l + m } }
            if (!r.pending) { wait = null; load() }
        }
    }

    fun send() {
        val body = draft.trim()
        if (body.isEmpty() || wait != null) return
        draft = ""
        val local = CaMessage("local-${System.currentTimeMillis()}", true, body, emptyList(), System.currentTimeMillis())
        list = (list ?: emptyList()) + local
        scope.launch {
            runCatching { api.send(target, body) }.onSuccess { r ->
                if (r.watched) toast(TXT_WATCHED)
                val t = if (r.accountId != null && r.projectId != null) target.copy(accountId = r.accountId, projectId = r.projectId) else target
                if (r.messageId != null) wait = Waiting(r.messageId, t, System.currentTimeMillis()) else load()
            }.onFailure { e ->
                list = list?.filter { it.id != local.id }
                draft = body
                toast(e.message ?: "发送失败")
            }
        }
    }

    val c = Aioa.colors
    Column(modifier.fillMaxSize().background(c.background).imePadding()) {
        Row(Modifier.fillMaxWidth().background(c.surface).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(CircleShape).pressable(onBack), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 24.dp) }
            Column(Modifier.weight(1f)) {
                Text(agent.name, c.text, 16, weight = FontWeight.SemiBold)
                Text(agent.sessionTitle?.let { "当前会话: $it" } ?: agent.status.orEmpty(), c.textSecondary, 12)
            }
        }
        if (projects.isNotEmpty()) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("当前会话", session == null) { session = null; wait = null }
            projects.forEach { p -> Chip(p.title, session == p.id) { session = p.id; wait = null } }
        }
        val state = rememberLazyListState()
        val rows = list
        LaunchedEffect(rows?.size, wait) { if (!rows.isNullOrEmpty()) state.animateScrollToItem(rows.size - 1 + if (wait != null) 1 else 0) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                rows == null -> Text("加载中", c.textSecondary, 13, Modifier.align(Alignment.Center))
                rows.isEmpty() && wait == null -> Text("这个会话还没有消息", c.textSecondary, 13, Modifier.align(Alignment.Center))
                else -> LazyColumn(Modifier.fillMaxSize(), state, contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(rows, key = { it.id }) { Bubble(it) }
                    if (wait != null) item { Text("等回复中", c.textSecondary, 12) }
                }
            }
        }
        Column(Modifier.fillMaxWidth().background(c.surface).padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedTextField(draft, { draft = it }, Modifier.fillMaxWidth(), placeholder = { Text("发给 ${agent.name}", c.textSecondary, 14) }, maxLines = 6)
            Row(verticalAlignment = Alignment.CenterVertically) {
                HxoaLinkButton(agent.name) { p -> draft = if (draft.isBlank()) p else "$draft\n\n$p" }
                Box(Modifier.weight(1f))
                if (wait != null) HxButton("不等了", { wait = null }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
                HxButton("发送", ::send, size = HxButtonSize.Sm, icon = "send", enabled = draft.isNotBlank() && wait == null)
            }
        }
    }
}

@Composable
private fun Bubble(m: CaMessage) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (m.mine) Alignment.End else Alignment.Start) {
        Column(
            Modifier.widthIn(max = BUBBLE_MAX.dp).clip(RoundedCornerShape(12.dp)).background(if (m.mine) c.accent else c.surface).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (m.mine) Text(m.text, c.onAccent, 14, maxLines = Int.MAX_VALUE)
            else (m.blocks.ifEmpty { listOf(CaBlock.Md(m.text)) }).forEach { Block(it) }
        }
        Text(when0(m.at), c.textSecondary, 11, Modifier.padding(horizontal = 4.dp))
    }
}

@Composable
private fun Block(b: CaBlock) {
    val c = Aioa.colors
    when (b) {
        is CaBlock.Md -> MarkdownText(b.text, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt))
        is CaBlock.Tool -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(c.surfaceAlt).padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon("terminal", c.textSecondary, 14.dp)
                Text(b.name, c.text, 12, Modifier.weight(1f), weight = FontWeight.Medium)
                SoftTag(TOOL_LABEL[b.status] ?: b.status, if (b.status == "error") c.danger else if (b.status == "running") c.accent else c.success)
            }
            b.summary?.let { Text(it, c.textSecondary, 12, maxLines = TOOL_SUMMARY_LINES) }
        }
        is CaBlock.Status -> SoftTag(b.text?.let { "${b.state} · $it" } ?: b.state, c.textSecondary)
        is CaBlock.Err -> Text(b.text, c.danger, 13, maxLines = Int.MAX_VALUE)
    }
}

private val TOOL_LABEL = mapOf("running" to "执行中", "done" to "完成", "error" to "出错")
