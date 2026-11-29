package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ItemType
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 云 Agent 网关插件空间整页 (#187, 组件类型 cloud_agent, 对照 Web ui/cloudagent/CloudAgentSpace.tsx):
// 接入切换, 额度, 在盯的回复, 分组 -> Agent; 点 Agent 用状态切到整页对话 (返回键退回列表), 接入管理是弹窗。
private const val PREFS = "cloud-agent"
private const val KEY_GATEWAY = "gateway"
private const val REFRESH_MS = 10_000L
private const val QUOTA_EVERY = 6
private val HIDDEN = setOf(403, 404)

/** 整个空间里有 cloud_agent 组件就整页显示, 按组件类型认, 不认插件 id。 */
fun isCloudAgentSpace(s: Space): Boolean = s.panels.any { p -> p.items.any { it.type == ItemType.CLOUD_AGENT } }

private fun savedGateway(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_GATEWAY, null)
private fun saveGateway(context: Context, id: String) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_GATEWAY, id).apply()

@Composable
fun CloudAgentBoard(modifier: Modifier = Modifier) {
    val context = LocalContext.current.applicationContext
    val api = remember { CloudAgentApi(context) }
    val scope = rememberCoroutineScope()
    var gws by remember { mutableStateOf<List<CaGateway>?>(null) }
    var off by remember { mutableStateOf(false) }
    var gw by rememberSaveable { mutableStateOf(savedGateway(context).orEmpty()) }
    var ws by remember { mutableStateOf<CaWorkspace?>(null) }
    var quota by remember { mutableStateOf<List<CaQuotaAccount>?>(null) }
    var watches by remember { mutableStateOf<List<CaWatch>>(emptyList()) }
    var agentId by rememberSaveable { mutableStateOf<String?>(null) }
    var manage by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    var evt by remember { mutableStateOf<CaEvent?>(null) }

    suspend fun loadGws() {
        runCatching { api.gateways() }.onSuccess { l ->
            gws = l
            if (l.none { it.id == gw }) gw = l.firstOrNull()?.id.orEmpty()
        }.onFailure { e -> if ((e as? CloudAgentApi.CaError)?.code in HIDDEN) off = true else { gws = gws ?: emptyList(); error = e.message } }
    }
    suspend fun loadWs() {
        if (gw.isEmpty()) return
        runCatching { api.workspace(gw) }.onSuccess { ws = it; error = null }.onFailure { error = it.message }
        runCatching { api.watches() }.onSuccess { watches = it }
    }
    suspend fun loadQuota() {
        if (gw.isNotEmpty()) quota = runCatching { api.quota(gw) }.getOrNull() ?: emptyList()
    }

    val stream = rememberCloudStream(api, gw) { e ->
        evt = e
        if (e is CaEvent.Done) scope.launch { loadWs() }
    }

    LaunchedEffect(Unit) { loadGws() }
    LaunchedEffect(gw) {
        if (gw.isEmpty()) return@LaunchedEffect
        saveGateway(context, gw)
        ws = null
        quota = null
        loadQuota()
        // 页面开着时刷新 Agent 状态与在盯列表, 额度慢一些
        while (true) {
            loadWs()
            delay(REFRESH_MS)
            if (++tick % QUOTA_EVERY == 0) loadQuota()
        }
    }

    val c = Aioa.colors
    val current = gws?.firstOrNull { it.id == gw }
    val agent = ws?.agents?.firstOrNull { it.id == agentId }
    BackHandler(enabled = agent != null) { agentId = null }
    if (agent != null) {
        return CloudAgentChat(
            api, gw, agent, stream, evt,
            notify = current?.notify,
            onNotify = { v -> gws = gws?.map { if (it.id == gw) it.copy(notify = v) else it } },
            modifier = modifier,
            onBack = { agentId = null },
        )
    }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        when {
            off -> Text("云 Agent 网关插件还没启用, 在 \"我的 · 插件\" 里启用后再来。", c.textSecondary, 13, maxLines = 3)
            gws == null -> Text("加载中", c.textSecondary, 13)
            gws!!.isEmpty() -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("还没有接入, 填服务地址与访问令牌新增一条。", c.textSecondary, 13, maxLines = 3)
                HxButton("新增接入", { manage = true }, icon = "plus")
            }
            else -> {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        gws!!.forEach { g -> Chip(g.name, g.id == gw) { gw = g.id; agentId = null } }
                    }
                    HxButton("管理接入", { manage = true }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "settings")
                }
                error?.let { Text(it, c.danger, 12, maxLines = 3) }
                QuotaSection(quota)
                if (watches.isNotEmpty()) WatchSection(watches) { id -> scope.launch { runCatching { api.dropWatch(id) }; watches = watches.filter { it.id != id } } }
                ws?.let { AgentSection(it) { a -> agentId = a.id } } ?: Text("加载中", c.textSecondary, 13)
            }
        }
        Spacer(Modifier.height(24.dp))
    }
    if (manage) GatewaysDialog(api, { manage = false }) { scope.launch { loadGws() } }
}

@Composable
private fun QuotaSection(list: List<CaQuotaAccount>?) {
    val c = Aioa.colors
    HomeSection("额度") {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when {
                list == null -> Text("加载中", c.textSecondary, 12)
                list.isEmpty() -> Text("远端没有给出额度", c.textSecondary, 12)
                else -> list.forEach { a ->
                    Text(a.name.ifEmpty { a.id.ifEmpty { "账号" } }, c.textSecondary, 12)
                    a.error?.let { Text(it, c.danger, 12, maxLines = 2) } ?: a.meters.forEach { QuotaBar(it) }
                }
            }
        }
    }
}

@Composable
private fun WatchSection(list: List<CaWatch>, onDrop: (String) -> Unit) {
    val c = Aioa.colors
    HomeSection("在盯的回复", count = list.size) {
        list.forEachIndexed { i, w ->
            HomeRow(w.agentName, w.text, divider = i > 0, lead = { Icon("bell", c.textSecondary, 18.dp) }, end = {
                Box(Modifier.size(36.dp).clip(CircleShape).pressable { onDrop(w.id) }, contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 16.dp) }
            })
        }
    }
}

@Composable
private fun AgentSection(ws: CaWorkspace, onPick: (CaAgent) -> Unit) {
    val c = Aioa.colors
    if (ws.agents.isEmpty()) return Text("这条接入下还没有 Agent", c.textSecondary, 13)
    val shut = remember { mutableStateMapOf<String, Boolean>() }
    ws.groups.forEach { g ->
        val list = ws.agents.filter { it.groupId == g.id }.sortedWith(compareByDescending<CaAgent> { it.pinned }.thenByDescending { it.lastActivityAt })
        if (list.isEmpty()) return@forEach
        val closed = shut[g.id] ?: g.collapsed
        HomeSection(g.name, count = list.size, action = if (closed) "展开" else "收起", onAction = { shut[g.id] = !closed }) {
            if (!closed) list.forEachIndexed { i, a ->
                HomeRow(
                    (if (a.pinned) "置顶 · " else "") + a.name,
                    a.sessionTitle ?: "没有当前会话",
                    trail = when0(a.lastActivityAt),
                    divider = i > 0,
                    lead = { Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) { Dot(statusColor(a.status)) } },
                    onClick = { onPick(a) },
                )
            }
        }
    }
}
