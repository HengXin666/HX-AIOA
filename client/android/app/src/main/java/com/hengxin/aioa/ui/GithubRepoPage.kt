package com.hengxin.aioa.ui

import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.ui.pview.PluginSlotBlocks
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_CTX_REPO
import com.hengxin.aioa.ui.pview.SLOT_REPO_DETAIL
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.AnimatedItems
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CardState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.hxui.Card
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.Readout
import com.hengxin.hxui.Readouts
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.Text

private enum class RepoTab(val label: String) { TIMELINE("动态"), HISTORY("历史"), BRANCHES("未合入"), PRS(LABEL_PR), ISSUES(LABEL_ISSUE), CI(LABEL_CI) }

/** 仓库详情: 分段看动态, PR, Issue, CI; 每条点开浏览器, 返回键回列表。 */
@Composable
fun GithubRepoPage(state: GithubState, views: PluginViews, repo: String, onBack: () -> Unit) {
    val context = LocalContext.current
    var tab by rememberSaveable(repo) { mutableStateOf(if (state.openBranchesTab) RepoTab.BRANCHES else RepoTab.TIMELINE) }
    LaunchedEffect(repo) {
        state.openBranchesTab = false
        state.loadDetail(repo)
        state.branches.refreshIfStale()
    }
    val open = state.branches.of(repo)?.takeIf { it.error == null }?.branches
    WatchGithub(state, repo)
    BackHandler(onBack = onBack)
    val detail = state.details[repo]
    val summary = detail?.repo ?: state.repos.firstOrNull { it.repo == repo }
    val url = summary?.url?.ifEmpty { null } ?: GH_WEB_ROOT + repo
    GhRefreshBox(false, { state.loadDetail(repo) }) {
        SubPage(repo.substringAfter('/'), onBack, "在 GitHub 打开" to { Browser.open(context, url) }, icon = "external-link") {
            summary?.let { RepoHeader(it, open?.size) }
            detail?.runs?.takeIf { it.isNotEmpty() }?.let { runs ->
                val last = runs.maxByOrNull { it.at }
                CiRateCard(runs.map { it.status }, "最近 ${runs.size} 次", last?.let { metaOf("最新 ${it.workflow.ifEmpty { LABEL_CI }}", it.branch, ago(it.at)) }.orEmpty()) { tab = RepoTab.CI }
            }
            // 单仓库走势 (#1291): github 插件挂在 repo.detail, 服务端出界面; 数据变了推 pdata_sync 重取
            PluginSlotBlocks(SLOT_REPO_DETAIL, views, mapOf(SLOT_CTX_REPO to repo))
            KitChips(RepoTab.entries, { tab == it }, { it.label + count(detail, it, open) }, { tab = it }, Modifier.padding(top = 8.dp))
            val error = state.detailErrors[repo]
            if (tab == RepoTab.HISTORY) HistoryTab(state.history, repo) { Browser.open(context, it) }
            else {
                val shown = when {
                    detail != null -> if (rows(detail, tab, open) == 0) CardState.Empty else CardState.Ready
                    error != null -> CardState.Error(error)
                    else -> CardState.Loading
                }
                if (shown == CardState.Ready && detail != null) KitRowGroup { TabBody(detail, tab, open) { Browser.open(context, it) } }
                else Card { StateBody(shown, emptyText(tab, open != null), { state.loadDetail(repo) }, emptyIcon = tabIcon(tab)) {} }
            }
        }
    }
}

/** 仓库头 (活动卡排法): 玻璃图标块 + 全名 / 来源, 描述, 等宽读数行 (星, PR, Issue, 未合入), 最近推送。 */
@Composable
private fun RepoHeader(r: GhRepo, unmerged: Int?) {
    val c = Aioa.colors
    Card {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            GlassGlyph(if (r.fork) ICON_FORK else ICON_GITHUB)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(r.repo, c.text, GH_ROW_SP, weight = FontWeight.Medium)
                // fork / 自建 (#144): fork 写上游
                Text(repoOrigin(r.fork, r.parent), c.textSecondary, GH_META_SP)
            }
        }
        r.description?.let { Paragraph(it, c.text, 14) }
        Readouts(
            listOf(Readout("星", "${r.stars}"), Readout(LABEL_PR, "${r.openPrs}"), Readout(LABEL_ISSUE, "${r.openIssues}"), Readout("未合入", unmerged?.toString() ?: "-")),
            Modifier.padding(top = 8.dp),
        )
        pushLine(r.lastPush)?.let { Text(it, c.textSecondary, GH_META_SP) }
    }
}

@Composable
private fun TabBody(d: GhDetail, tab: RepoTab, unmerged: List<GhOpenBranch>?, open: (String?) -> Unit) {
    when (tab) {
        RepoTab.TIMELINE -> AnimatedItems(d.timeline.sortedByDescending { it.ts }, { "${it.ts}${it.kind}${it.title}" }) { a ->
            GhRow(activityIcon(a.kind), a.title, "", status = ago(a.ts)) { open(a.url) }
        }
        RepoTab.PRS -> AnimatedItems(d.prs, { it.number }) { p ->
            GhRow(ICON_PR, p.title, metaOf("#${p.number}", p.author), value = if (p.draft) "草稿" else "", status = ago(p.updatedAt)) { open(p.url) }
        }
        RepoTab.ISSUES -> AnimatedItems(d.issues, { it.number }) { i ->
            GhRow(ICON_ISSUE, i.title, metaOf("#${i.number}", i.author, *i.labels.toTypedArray()), status = ago(i.updatedAt)) { open(i.url) }
        }
        RepoTab.CI -> AnimatedItems(d.runs, { it.url }) { r -> RunRow(r) { open(r.url) } }
        RepoTab.HISTORY -> Unit
        // 有 GITHUB_TOKEN 时列未合入分支, 否则退回 webhook 收到过推送的分支
        RepoTab.BRANCHES -> if (unmerged != null) AnimatedItems(unmerged, { it.name }) { b -> OpenBranchRow(b) }
        else AnimatedItems(d.branches, { it.name }) { b -> BranchRow(b) { open("${d.repo.url}/tree/${b.name}") } }
    }
}

/** 一行一个分支: 图标色是该分支最近 CI (没有 CI 记录为正文色), 元信息是谁, 提交数, sha; 右侧 CI 结果与多久前。 */
@Composable
private fun BranchRow(b: GhBranch, onClick: () -> Unit) {
    val tint = if (b.ci == null) Aioa.colors.text else ciColor(b.ci)
    KitRow(
        b.name, metaOf(b.by, "${b.commits} 个提交", b.sha.orEmpty()),
        value = b.ci?.let(::ciLabel).orEmpty(), valueColor = tint, status = ago(b.at), onClick = onClick,
        lead = { GlassGlyph("git-branch", tint) },
    )
}

@Composable
private fun RunRow(r: GhRun, onClick: () -> Unit) {
    KitRow(
        r.workflow.ifEmpty { LABEL_CI }, r.branch,
        value = ciLabel(r.status), valueColor = ciColor(r.status), status = ago(r.at), onClick = onClick,
        lead = { GlassGlyph(ICON_RUN, ciColor(r.status)) },
    )
}

private fun tabIcon(tab: RepoTab): String = when (tab) {
    RepoTab.TIMELINE -> "activity"
    RepoTab.HISTORY -> "folder"
    RepoTab.BRANCHES -> "git-branch"
    RepoTab.PRS -> ICON_PR
    RepoTab.ISSUES -> ICON_ISSUE
    RepoTab.CI -> ICON_RUN
}

private fun rows(d: GhDetail, tab: RepoTab, unmerged: List<GhOpenBranch>?): Int = when (tab) {
    RepoTab.TIMELINE -> d.timeline.size
    RepoTab.HISTORY -> 0
    RepoTab.PRS -> d.prs.size
    RepoTab.ISSUES -> d.issues.size
    RepoTab.CI -> d.runs.size
    RepoTab.BRANCHES -> unmerged?.size ?: d.branches.size
}

private fun count(d: GhDetail?, tab: RepoTab, unmerged: List<GhOpenBranch>?): String = if (d == null || tab == RepoTab.TIMELINE || tab == RepoTab.HISTORY) "" else " ${rows(d, tab, unmerged)}"

private fun emptyText(tab: RepoTab, live: Boolean): String = when (tab) {
    RepoTab.TIMELINE -> "还没有动态, 配好 Webhook 后这里会实时出现; 更早的在历史里"
    RepoTab.HISTORY -> ""
    RepoTab.PRS -> "没有开放的 PR"
    RepoTab.ISSUES -> "没有开放的 Issue"
    RepoTab.CI -> "还没有 CI 记录"
    RepoTab.BRANCHES -> if (live) "所有分支都已合入默认分支" else "还没有收到推送; 配好 Webhook 后, 推送过的分支会按时间列在这里"
}

/** 一行一个分支: 图标色是新鲜度 (3 天内绿, 两周内黄, 更久灰; CI 失败为红), 元信息是 PR 号, 谁, 多久前; 右侧 +独有 / -落后。点开浏览器看分支或 PR。 */
@Composable
fun OpenBranchRow(b: GhOpenBranch) {
    val c = Aioa.colors
    val context = LocalContext.current
    val tint = when {
        b.ci == CiStatus.FAILURE -> c.danger
        else -> when (freshnessOf(b.at)) { Freshness.FRESH -> c.success; Freshness.AGING -> c.warning; Freshness.STALE -> c.textSecondary }
    }
    KitRow(
        b.name, metaOf(b.pr?.let { "#$it" }.orEmpty(), b.by, ago(b.at)),
        value = "+${b.ahead}", status = "落后 ${b.behind}", valueColor = c.success,
        statusColor = if (b.behind > 0) c.warning else c.textSecondary,
        lead = { GlassGlyph("git-branch", tint) }, onClick = { Browser.open(context, b.prUrl ?: b.url) },
    )
}
