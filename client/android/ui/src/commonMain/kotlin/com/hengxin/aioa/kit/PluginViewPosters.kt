package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

// 插件界面 1.4 (#909 #915) 的海报墙节点 -> KitPosterGrid + KitPoster, 只做映射; 与 Web pview/ViewPosters.tsx 同规则: 点整张执行 action, 写了 confirm 先确认
private const val FAILED_ACT = "没有成功, 再试一次"

@Composable
internal fun PvPosters(n: PvNode.Posters) {
    KitPosterGrid(n.items, empty = n.empty) { PvPosterCard(it) }
}

@Composable
private fun PvPosterCard(p: PvPoster) {
    val host = LocalPvHost.current
    var asking by remember { mutableStateOf(false) }
    val a = p.action
    KitPoster(
        p.title,
        cover = p.cover,
        sub = p.sub,
        badge = p.badge?.let { KitTag(it.text, kitTone(it.tone), it.live) },
        progress = p.progress?.let { KitPosterProgress(it.i, it.n, it.label) },
        dim = p.dim,
        onOpen = a?.let { { if (it.confirm != null) asking = true else host.act(it, null) {} } },
    )
    val confirm = a?.confirm ?: return
    val (title, desc) = PvFmt.confirmParts(confirm, a.label)
    KitConfirm(asking, title, onConfirm = {
        val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
        if (!ok) error(FAILED_ACT)
    }, onDismiss = { asking = false }, action = a.label, description = desc, danger = a.tone == "danger")
}
