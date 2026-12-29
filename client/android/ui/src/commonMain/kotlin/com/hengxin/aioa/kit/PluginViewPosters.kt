package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

// 插件界面 1.4 (#909 #915) 的海报节点 -> KitPosterGrid / KitPosterRail / KitPosterRow + KitPoster, 只做映射; 与 Web pview/ViewPosters.tsx 同规则: 点整张执行 action, quick (#1069) 只执行 quick, 写了 confirm 都先确认;
// menu 长按整张弹出 KitMenu, 执行时 args 带 poster: 海报 id (同 grid 菜单带 cell); quick / aux 在跑时只那颗按钮转圈, 有 pending 换成它的文案;
// layout (#2351): wall 海报墙 (默认, 切点 ui.pview.posters), rail 一行横滑 (ui.pview.posters.rail), rows 横卡一张一行 (ui.pview.posters.rows); aux 只在 rows 画成按钮, 别的排法放进长按菜单
private const val FAILED_ACT = "没有成功, 再试一次"
// 同协议 MAX_VIEW_MENU
private const val MAX_MENU = 8
private const val POSTER_ARG = "poster"

@Composable
internal fun PvPosters(n: PvNode.Posters) {
    // 按海报 id 记状态: patch 后换了位置的卡不带走别张的转圈与菜单
    when (n.layout) {
        PV_LAYOUT_RAIL -> KitPosterRail(n.items, empty = n.empty, key = { it.id }) { PvPosterCard(it, rows = false) }
        PV_LAYOUT_ROWS -> if (n.items.isEmpty()) n.empty?.let { KitQuiet(it, icon = "image") } else Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            n.items.forEach { key(it.id) { PvPosterCard(it, rows = true) } }
        }
        else -> KitPosterGrid(n.items, empty = n.empty) { key(it.id) { PvPosterCard(it, rows = false) } }
    }
}

/** 长按菜单: 非 rows 排法把 aux 接在最后 (满了就不放, 同协议降级)。 */
internal fun posterMenu(p: PvPoster, rows: Boolean): List<PvAction> {
    val aux = p.aux?.takeIf { !rows } ?: return p.menu
    return if (p.menu.size < MAX_MENU) p.menu + aux else p.menu
}

@Composable
private fun PvPosterCard(p: PvPoster, rows: Boolean) {
    val host = LocalPvHost.current
    var asking by remember { mutableStateOf<PvAction?>(null) }
    var busy by remember { mutableStateOf<PvAction?>(null) }
    var menuOpen by remember { mutableStateOf(false) }
    val menu = posterMenu(p, rows)
    val run: (PvAction) -> Unit = { a ->
        if (a === p.quick || (rows && a === p.aux)) {
            busy = a
            host.act(a, null) { busy = null }
        } else host.act(a, null) {}
    }
    val tap: (PvAction) -> Unit = { if (it.confirm != null) asking = it else run(it) }
    val button: (PvAction) -> KitPosterQuick = { q -> KitPosterQuick(if (busy === q) q.pending ?: q.label else q.label, kitTone(q.tone), busy === q) { tap(q) } }
    val extra = KitPosterExtra(p.tag?.let { KitPosterTag(it.text, it.on) }, p.corner, p.tags, p.hint?.let { KitTag(it.text, kitTone(it.tone), it.live) })
    val onMenu = menu.takeIf { it.isNotEmpty() }?.let { { menuOpen = true } }
    val progress = p.progress?.let { KitPosterProgress(it.i, it.n, it.label, it.atCover) }
    if (rows) KitPosterRow(
        p.title, cover = p.cover, sub = p.sub, progress = progress, dim = p.dim, extra = extra,
        onOpen = p.action?.let { a -> { tap(a) } }, onMenu = onMenu, aux = p.aux?.let(button), quick = p.quick?.let(button),
    ) else KitPoster(
        p.title,
        cover = p.cover,
        sub = p.sub,
        badge = p.badge?.let { KitTag(it.text, kitTone(it.tone), it.live) },
        progress = progress,
        dim = p.dim,
        onOpen = p.action?.let { a -> { tap(a) } },
        quick = p.quick?.let(button),
        extra = extra,
        onMenu = onMenu,
    )
    if (menu.isNotEmpty()) KitMenu(menuOpen, { menuOpen = false }, menu.map { m -> KitMenuItem(m.label, danger = m.tone == "danger", onClick = { tap(m.copy(args = m.args + (POSTER_ARG to p.id))) }) })
    val a = asking ?: return
    val confirm = a.confirm ?: return
    val (title, desc) = PvFmt.confirmParts(confirm, a.label)
    KitConfirm(true, title, onConfirm = {
        val ok = suspendCancellableCoroutine { k -> host.act(a, null) { k.resume(it) } }
        if (!ok) error(FAILED_ACT)
    }, onDismiss = { asking = null }, action = a.label, description = desc, danger = a.tone == "danger")
}
