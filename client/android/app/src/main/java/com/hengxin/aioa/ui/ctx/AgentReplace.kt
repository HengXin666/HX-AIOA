package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentReplaces
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxReplace
import com.hengxin.aioa.proto.ReplacePhase
import com.hengxin.aioa.proto.ReplaceReq
import com.hengxin.aioa.proto.ReplaceWait
import com.hengxin.aioa.proto.picks
import com.hengxin.aioa.proto.products
import com.hengxin.aioa.ui.groupinfo.AgentReplaceData
import com.hengxin.aioa.ui.groupinfo.AgentReplaceTarget
import com.hengxin.aioa.ui.groupinfo.AgentReplaceView
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 无损替换 (#2153): 选产品与账号, 点替换后原地变七步进度; 新的接上并确认之前旧的一点不动, 切换后宽限 10 分钟可撤回。
 * 画法在 pages 的 AgentReplaceView, 这里只接状态与接口。
 */
@Composable
fun AgentReplaceSheet(bot: CtxChatBot, targets: List<ConnectTarget>, featured: AgentFeatured = AgentFeatured.DEFAULT, onClose: () -> Unit, onChanged: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val scope = rememberCoroutineScope()
    val id = bot.id.removePrefix(Ctx.MENTION_PREFIX)
    var st by remember { mutableStateOf<CtxReplace?>(null) }
    var product by remember { mutableStateOf(bot.product) }
    var pick by remember { mutableStateOf("") }
    var wait by remember { mutableStateOf(ReplaceWait.TURN) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    fun run(req: ReplaceReq, quiet: Boolean = false) {
        if (!quiet) { busy = true; err = "" }
        scope.launch {
            api.replaceBot(id, req)
                .onSuccess { r ->
                    if (r != null) st = r
                    if (r?.phase == ReplacePhase.GRACE || r?.phase == ReplacePhase.DONE || r?.phase == ReplacePhase.UNDONE) onChanged()
                    if (r?.phase == ReplacePhase.FAILED) r.error?.let { err = it }
                }
                .onFailure { e -> if (!quiet) err = e.message ?: "替换没成" }
            if (!quiet) busy = false
        }
    }
    // 打开时问一次: 正在替换的接着显示进度
    LaunchedEffect(id) { run(ReplaceReq("tick"), quiet = true) }
    // 等报到 / 等这一回合时弹窗开着才问进度
    LaunchedEffect(st?.phase) {
        while (st?.phase == ReplacePhase.JOINING || st?.phase == ReplacePhase.HOLDING) {
            delay(AgentReplaces.POLL_MS)
            run(ReplaceReq("tick"), quiet = true)
        }
    }
    // 宽限倒计时
    LaunchedEffect(st?.phase) {
        while (st?.phase == ReplacePhase.GRACE) {
            now = System.currentTimeMillis()
            delay(1_000L)
        }
    }
    val list = targets.filter { !(it.target.gateway == bot.target?.gateway && it.target.agentId == bot.target?.agentId) }
    val family = bot.kind?.family ?: AgentFamily.CLOUD
    val products = family.picks(featured)
    val from = "${productTitle(bot.product)} · ${bot.name}"
    val to = list.firstOrNull { it.value == pick }?.let { "${productTitle(product)} · ${it.label}" } ?: "…"
    AgentReplaceView(
        data = AgentReplaceData(
            botName = bot.name,
            from = from,
            targets = list.map { AgentReplaceTarget(it.value, "${it.gatewayName} / ${it.label}", it.target) },
            products = products,
            product = product,
            pick = pick,
            wait = wait,
            st = st,
            busy = busy,
            err = err,
            now = now,
        ),
        onClose = onClose,
        onProduct = { product = it; err = "" },
        onPick = { pick = it; err = "" },
        onWait = { wait = it },
        onStart = {
            val t = list.firstOrNull { it.value == pick }?.target ?: return@AgentReplaceView
            run(ReplaceReq("start", t, product, wait))
        },
        onUndo = { run(ReplaceReq("undo")) },
    )
}

/** 产品名 (同 Web productName): 认不出的与旧记录显示 其他。 */
private fun productTitle(wire: String?): String =
    (AgentFamily.CLOUD.products + AgentFamily.LOCAL.products).firstOrNull { it.wire == (wire ?: com.hengxin.aioa.proto.OTHER_PRODUCT) }?.title ?: AgentKinds.UNKNOWN
