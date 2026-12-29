package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件界面富节点 (#2351, 协议 plugin-view-media.ts / plugin-view-ext.ts) -> Kit 件, 只做映射, 与 Web pview 同规则:
// hero -> KitHero (切点 ui.pview.hero), rating -> KitRating (ui.pview.rating), sheet -> KitSheet (ui.pview.sheet), 带数可点的 chips -> KitChips, actions.block -> 全宽按钮;
// 动作写了 confirm 先问 (PvAsk), 有 menu 的画成下拉 (PvMenuButton)
private const val PRIMARY = "primary"
private const val DANGER = "danger"
private const val SMALL_SP = 12

@Composable
internal fun PvHero(n: PvNode.Hero) {
    val host = LocalPvHost.current
    KitHero(
        n.title, cover = n.cover, backdrop = n.backdrop, sub = n.sub, facts = facts(n.facts),
        tags = n.badges.map { KitTag(it.text, kitTone(it.tone).takeIf { t -> t != KitTone.Default } ?: KitTone.Muted, it.live) },
        rating = n.rating?.let { r -> { PvRatingView(r) } },
        actions = n.actions.takeIf { it.isNotEmpty() }?.let { a -> { PvActions(a, host) } },
    )
}

@Composable
internal fun PvRatingView(r: PvRating) {
    val host = LocalPvHost.current
    var ask by remember { mutableStateOf<PvAction?>(null) }
    KitRating(r.score, max = r.max, count = r.count, rank = r.rank, mine = r.mine, label = r.label, onOpen = r.action?.let { a -> { if (a.confirm != null) ask = a else host.act(a, null) {} } })
    ask?.let { PvAsk(it, host) { ask = null } }
}

@Composable
internal fun PvSheet(n: PvNode.Sheet) = KitSheet(n.label, icon = n.icon, title = n.title, primary = n.primary) { PvNodes(n.nodes) }

/** 带数可点的标签: 有一项带 count / action / on 才走这里, 点了执行那一项的 action (如按标签筛选); 不带 action 的只是展示。 */
@Composable
internal fun PvChipCounts(n: PvNode.Chips) {
    val host = LocalPvHost.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        n.title?.let { Text(it, Aioa.colors.textSecondary, SMALL_SP) }
        KitChips(n.chips, isOn = { it.on }, label = { it.text }, onPick = { c -> c.action?.let { host.act(it, null) {} } }, count = { it.count }, wrap = true)
    }
}

internal fun PvNode.Chips.counted() = chips.any { it.count != null || it.action != null || it.on }

/** actions.block: 一个按钮一行, 占满宽; 点下到回包前按钮转圈, 有 pending 换成它的文案。 */
@Composable
internal fun PvBlockActions(items: List<PvAction>, host: PvHost) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { a -> if (a.menu.isNotEmpty()) PvMenuButton(a, host) else PvBlockButton(a, host) }
    }
}

@Composable
private fun PvBlockButton(a: PvAction, host: PvHost) {
    var busy by remember(a) { mutableStateOf(false) }
    var ask by remember(a) { mutableStateOf<PvAction?>(null) }
    val variant = when (a.tone) {
        DANGER -> HxButtonVariant.Destructive
        PRIMARY -> HxButtonVariant.Default
        else -> HxButtonVariant.Secondary
    }
    HxButton(if (busy) a.pending ?: a.label else a.label, {
        if (a.confirm != null) ask = a
        else {
            busy = true
            host.act(a, null) { busy = false }
        }
    }, Modifier.fillMaxWidth(), variant = variant, icon = a.icon, loading = busy)
    ask?.let { PvAsk(it, host) { ask = null } }
}
