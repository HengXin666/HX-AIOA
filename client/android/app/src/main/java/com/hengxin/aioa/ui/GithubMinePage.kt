package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.AnimatedItems
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.Text

// 今日卡片里最多列几条, 其余收进 "还有 N 条"
private const val TODAY_SHOWN = 8

/** GitHub 页: 今天我做了什么 (活动卡排法: 小标题 + 等宽读数行, 下面一组 KitRow 列今天的动态)。 */
@Composable
fun TodayCard(mine: GithubMine) {
    val context = LocalContext.current
    val c = Aioa.colors
    val t = mine.today ?: return
    var expanded by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    GhHead("今天", t.login)
    Card {
        Readouts(
            listOf(
                Readout("推送", "${t.stats.pushes}"), Readout("提交", "${t.stats.commits}"), Readout(LABEL_PR, "${t.stats.prs}"),
                Readout(LABEL_ISSUE, "${t.stats.issues}"), Readout("仓库", "${t.stats.repos}"),
            ),
        )
        if (t.items.isEmpty()) Text("今天还没有动静。", c.textSecondary, 13)
    }
    if (t.items.isEmpty()) return
    val shown = if (expanded) t.items else t.items.take(TODAY_SHOWN)
    KitRowGroup {
        AnimatedItems(shown, { it.id }) { a -> GhRow(activityIcon(a.kind), a.title, a.repo.substringAfter('/'), status = ago(a.ts)) { openUrl(context, a.url) } }
    }
    if (!expanded && t.items.size > TODAY_SHOWN) Chip("还有 ${t.items.size - TODAY_SHOWN} 条", false) { expanded = true }
}

/** 选择仓库: 列出账号下的仓库, 勾选要在 GitHub 页显示的, 保存后整体替换。 */
@Composable
fun GithubPickPage(state: GithubState, onBack: () -> Unit) {
    val context = LocalContext.current
    val mine = state.mine
    val c = Aioa.colors
    LaunchedEffect(Unit) { mine.loadPicks() }
    BackHandler(onBack = onBack)
    // 初次加载完成后以服务端的勾选为准, 之后由用户改
    var selected by remember { mutableStateOf<Set<String>?>(null) }
    LaunchedEffect(mine.picks) { if (selected == null && mine.picks.isNotEmpty()) selected = mine.picks.filter { it.tracked }.map { it.repo }.toSet() }
    val chosen = selected.orEmpty()
    val save = {
        mine.save(chosen) { err ->
            if (err != null) Capsule.show(err, long = true)
            else {
                state.sync { Capsule.show(it, long = true) }
                onBack()
            }
        }
    }
    SubPage("选择仓库", onBack, (if (mine.saving) "保存中..." else "保存 (${chosen.size})") to save, busy = mine.saving) {
        mine.pickError?.let { ErrorCard(it) }
        when {
            mine.loadingPicks && mine.picks.isEmpty() -> Card { StateBody(CardState.Loading) {} }
            mine.picks.isEmpty() && mine.pickError == null -> Card { Paragraph("没有读到仓库, 检查服务端的 GITHUB_TOKEN 能否访问你的仓库。", c.textSecondary, 13) }
            else -> {
                if (mine.login.isNotEmpty()) Text("${mine.login} 的仓库, 按最近推送排序", c.textSecondary, GH_META_SP)
                KitRowGroup {
                    mine.picks.forEach { p ->
                        val on = p.repo in chosen
                        GhRow(
                            if (on) "check" else ICON_GITHUB, p.repo + if (p.private) " (私有)" else "", p.description.orEmpty(),
                            tint = if (on) c.accent else c.textSecondary, status = if (on) "已选" else "", statusColor = c.accent,
                        ) { selected = if (on) chosen - p.repo else chosen + p.repo }
                    }
                }
            }
        }
    }
}
