package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.QuotaLines
import com.hengxin.aioa.proto.QuotaMeter
import com.hengxin.aioa.ui.cloudagent.CaQuotaAccount
import com.hengxin.aioa.ui.cloudagent.CaQuotaQueue
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.followQuotaStale
import com.hengxin.hxui.KitFact

/** 只查我接入且接了网关账号的 (#688, 同 Web railQuotaKeys): 网关账号是接入人的, 别人查会被拒, 也不该看到。 */
private fun CtxChatBot.quotaKey(me: String?): Pair<String, String>? {
    val t = target ?: return null
    return t.accountId?.takeIf { joined && issuer.id == me && it.isNotEmpty() }?.let { t.gateway to it }
}

/** 停止工作 (回合落定) 的 Agent 里我接入且接了网关账号的 (网关, 账号), 它们的额度要失效 (#861 #1495, 同 Web touchRailQuota)。 */
internal fun railTouched(bots: List<CtxChatBot>, me: String?, before: Set<String>, after: Set<String>): List<Pair<String, String>> {
    val hit = com.hengxin.aioa.proto.QuotaRefresh.stopped(before, after)
    return bots.filter { it.id in hit }.mapNotNull { it.quotaKey(me) }
}

private fun CaQuotaAccount.lines(now: Long) = QuotaLines.of(error, meters.map { QuotaMeter(it.id, it.label, it.used, it.limit, it.unit, it.percent, it.resetAt) }, now)

/**
 * 成员页每个云 Agent 行的额度 (切点 ui.chat.rail.agent.quota): 与插件, 接入窗口共用按网关的 CaQuotaQueue 进程内缓存, 两个两个补;
 * 读中一段 "读额度", 取不到不画, 不是我接入的不画。
 */
@Composable
internal fun rememberRailQuota(bots: List<CtxChatBot>, busy: Set<String> = emptySet()): (CtxChatBot) -> List<KitFact> {
    val context = LocalContext.current
    val ca = remember { CloudAgentApi(context) }
    val queues = remember { mutableMapOf<String, CaQuotaQueue>() }
    fun queueOf(gw: String) = queues.getOrPut(gw) { CaQuotaQueue({ id -> ca.quota(gw, id) }, initial = CaQuotaQueue.restore(gw)) }
    val keys = bots.mapNotNull { it.quotaKey(Me.uid) }.distinct()
    DisposableEffect(Unit) { onDispose { queues.forEach { (gw, q) -> CaQuotaQueue.keep(gw, q) } } }
    // 成员页开着就算在看 (#861): 页面在前台时每 2 分钟补一次; 回合开始 (刚 @ 它) 与落定时失效, 3 秒后重取
    val started = com.hengxin.aioa.ui.groupinfo.rememberStarted()
    LaunchedEffect(keys, started) {
        while (started) {
            keys.groupBy({ it.first }, { it.second }).forEach { (gw, ids) -> queueOf(gw).sweep(ids, watched = true) }
            kotlinx.coroutines.delay(com.hengxin.aioa.proto.QuotaRefresh.WATCH_MS)
        }
    }
    val prevBusy = remember { arrayOfNulls<Set<String>>(1) }
    LaunchedEffect(busy) {
        prevBusy[0]?.let { before -> railTouched(bots, Me.uid, before, busy).forEach { (gw, id) -> CaQuotaQueue.invalidate(gw, id) } }
        prevBusy[0] = busy
    }
    LaunchedEffect(keys) { followQuotaStale { gw, id -> if (gw to id in keys) queueOf(gw) else null } }
    return { b ->
        b.quotaKey(Me.uid)?.let { (gw, id) ->
            val q = queueOf(gw)
            if (!q.entries.containsKey(id)) railQuotaFacts(null)
            else q.entries[id]?.q?.let { railQuotaFacts(it.lines(System.currentTimeMillis())) }
        }.orEmpty()
    }
}
