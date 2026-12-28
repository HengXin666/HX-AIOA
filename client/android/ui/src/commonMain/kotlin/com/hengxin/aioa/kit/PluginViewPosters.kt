package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

// 插件界面 1.4 (#909 #915) 的海报墙节点 -> KitPosterGrid + KitPoster, 只做映射; 与 Web pview/ViewPosters.tsx 同规则: 点整张执行 action, quick (#1069) 只执行 quick, 写了 confirm 都先确认;
// menu 长按整张弹出 KitMenu, 执行时 args 带 poster: 海报 id (同 grid 菜单带 cell); quick 在跑时只这颗按钮转圈, 有 pending 换成它的文案
private const val FAILED_ACT = "没有成功, 再试一次"

@Composable
internal fun PvPosters(n: PvNode.Posters) {
    // 按海报 id 记状态: patch 后换了位置的卡不带走别张的转圈与菜单
    KitPosterGrid(n.items, empty = n.empty) { key(it.id) { PvPosterCard(it) } }
}

@Composable
private fun PvPosterCard(p: PvPoster) {
    val host = LocalPvHost.current
    var asking by remember { mutableStateOf<PvAction?>(null) }
    var busy by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    val run: (PvAction) -> Unit = { a ->
        if (a === p.quick) {
            busy = true
            host.act(a, null) { busy = false }
        } else host.act(a, null) {}
    }
    val tap: (PvAction) -> Unit = { if (it.confirm != null) asking = it else run(it) }
    KitPoster(
        p.title,
        cover = p.cover,
        sub = p.sub,
        badge = p.badge?.let { KitTag(it.text, kitTone(it.tone), it.live) },
        progress = p.progress?.let { KitPosterProgress(it.i, it.n, it.label, it.atCover) },
        dim = p.dim,
        onOpen = p.action?.let { a -> { tap(a) } },
        quick = p.quick?.let { q -> KitPosterQuick(if (busy) q.pending ?: q.label else q.label, kitTone(q.tone), busy) { tap(q) } },
        extra = KitPosterExtra(p.tag?.let { KitPosterTag(it.text, it.on) }, p.corner, p.tags, p.hint?.let { KitTag(it.text, kitTone(it.tone), it.live) }),
        onMenu = p.menu.takeIf { it.isNotEmpty() }?.let { { menuOpen = true } },
    )
    if (p.menu.isNotEmpty()) KitMenu(menuOpen, { menuOpen = false }, p.menu.map { m -> KitMenuItem(m.label, danger = m.tone == "danger", onClick = { tap(m.copy(args = m.args + ("poster" to p.id))) }) })
    val a = asking ?: return
    val confirm = a.confirm ?: return
    val (title, desc) = PvFmt.confirmParts(confirm, a.label)
    KitConfirm(true, title, onConfirm = {
        val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
        if (!ok) error(FAILED_ACT)
    }, onDismiss = { asking = null }, action = a.label, description = desc, danger = a.tone == "danger")
}
