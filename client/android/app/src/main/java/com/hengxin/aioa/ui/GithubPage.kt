package com.hengxin.aioa.ui

import com.hengxin.aioa.Constants
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.ui.pview.PluginSlotBlocks
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_OVERVIEW_CARD
import com.hengxin.aioa.ui.pview.SLOT_RES_DETAIL
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.KitMenuBox
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.AnimatedItems
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.Card
import com.hengxin.hxui.CardState
import com.hengxin.hxui.Chip
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.Text

/** 下拉刷新外壳: GitHub 列表与详情共用。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GhRefreshBox(refreshing: Boolean, onRefresh: () -> Unit, content: @Composable () -> Unit) {
    PullToRefreshBox(refreshing, onRefresh, Modifier.fillMaxSize()) { content() }
}

/** GitHub 列表页: 顶部 Actions 额度行 (#780, 点进额度子页), 汇总 + 每个仓库一张卡; 右上角同步, 下拉刷新, 返回键回上一页。 */
@Composable
fun GithubPage(state: GithubState, views: PluginViews, onBack: () -> Unit, openRepo: (String) -> Unit, onPick: () -> Unit, openQuota: (() -> Unit)? = null, onAddSource: () -> Unit) {
    val context = LocalContext.current
    LaunchedEffect(Unit) {
        state.refreshIfStale(withRecent = true)
        state.mine.refreshIfStale()
        state.branches.refreshIfStale()
    }
    WatchGithub(state)
    BackHandler(onBack = onBack)
    val sync = { state.sync { kitToast(it, long = true) } }
    GhRefreshBox(state.refreshing && state.loaded, { state.refresh(withRecent = true); state.mine.loadToday(); state.mine.loadDaily(); state.branches.load(true) }) {
        SubPage(GITHUB_TITLE, onBack, (if (state.syncing) "同步中..." else "同步") to sync, icon = "refresh-cw", busy = state.syncing) {
            state.error?.let { ErrorCard(it) }
            openQuota?.let { com.hengxin.aioa.ui.res.GhQuotaEntry(it, card = true) }
            if (state.repos.isNotEmpty()) {
                CiRateCard(
                    state.repos.map { it.ci?.status }, "各仓库最新一次",
                    metaOf("${state.repos.size} 个仓库", "开放 ${state.openPrs} $LABEL_PR", "${state.openIssues} $LABEL_ISSUE"),
                )
            }
            // 未合入分支, 每日动态 (提交热力 + 每日柱状图) 等 GitHub 接入插件的卡片 (#1248 #1259 #1196): 服务端界面挂 overview.card, 这里画本插件的挂载
            PluginSlotBlocks(SLOT_OVERVIEW_CARD, views, plugin = Constants.GITHUB_PLUGIN)
            // 足迹 (#1196): 服务端界面挂 res.detail (GitHub 页整栏宽), 这里只画本插件的挂载
            PluginSlotBlocks(SLOT_RES_DETAIL, views, plugin = Constants.GITHUB_PLUGIN)
            TodayCard(state.mine)
            GhHead("仓库", if (state.repos.isNotEmpty()) "${state.repos.size} 个" else "") { Chip("选择仓库", false, onPick) }
            when {
                !state.loaded -> Card { StateBody(CardState.Loading) {} }
                state.repos.isEmpty() && state.error == null -> EmptyRepos(state.synced, onPick, onAddSource)
                state.repos.isNotEmpty() -> KitRowGroup {
                    AnimatedItems(state.repos, { it.repo }) { r -> RepoRow(r, state.branches.of(r.repo)?.branches?.size ?: 0) { openRepo(r.repo) } }
                }
            }
        }
    }
}

@Composable
private fun EmptyRepos(synced: Boolean, onPick: () -> Unit, onAddSource: () -> Unit) {
    val c = Aioa.colors
    Card {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            GlassGlyph(ICON_GITHUB, c.textSecondary)
            Text("还没有 GitHub 仓库", c.text, GH_ROW_SP)
        }
        val hint = if (synced) "从你的仓库里勾选要显示的, 或添加 GitHub 数据源 / 配置 Webhook。" else "已有数据源但还没同步, 点右上角同步从 GitHub 回填。"
        Paragraph(hint, c.textSecondary, 13)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("选择我的仓库", true, onPick)
            Chip("添加数据源", false, onAddSource)
        }
    }
}

/**
 * 一个仓库 (#138 #139, 布局 v2 KitRow): 玻璃图标块, 仓库名, 灰元信息 (fork / 自建, 星数, PR, Issue, 未合入; CI 失败时换成失败详情),
 * 右侧数值是 CI 结果 (语义色), 状态是最近推送多久前。
 */
private const val GITHUB_WEB = "https://github.com"

@Composable
private fun RepoRow(repo: GhRepo, unmerged: Int, open: () -> Unit) {
    val c = Aioa.colors
    val ci = repo.ci
    val meta = if (ci?.status == CiStatus.FAILURE) metaOf("CI 失败", ci.workflow, ci.branch)
    else metaOf(
        // fork / 自建标识 (#144)
        if (repo.fork) "fork" else "自建",
        if (repo.stars > 0) "★ ${repo.stars}" else "",
        if (repo.openPrs > 0) "${repo.openPrs} $LABEL_PR" else "",
        if (repo.openIssues > 0) "${repo.openIssues} $LABEL_ISSUE" else "",
        if (unmerged > 0) "$unmerged 未合入" else "",
    )
    val context = androidx.compose.ui.platform.LocalContext.current
    val url = "$GITHUB_WEB/${repo.repo}"
    // 长按 (#167): 与 Web 仓库右键一致
    KitMenuBox({
        listOf(
            KitMenuItem("查看仓库", onClick = open),
            KitMenuItem("在 GitHub 打开") { Browser.open(context, url) },
            KitMenuItem("复制仓库名") { copyTo(context, repo.repo, "仓库名") },
            KitMenuItem("复制 GitHub 链接") { copyTo(context, url, "链接") },
            KitMenuItem("复制 clone 命令") { copyTo(context, "git clone $url.git", " clone 命令") },
        )
    }) { long ->
        KitRow(
            repo.repo.substringAfter('/'), meta,
            value = if (ci == null) "" else "$LABEL_CI ${ciLabel(ci.status)}", valueColor = ciColor(ci?.status).copy(alpha = 1f),
            status = repo.lastPush?.let { "推送 " + ago(it.at) }.orEmpty(), onLong = long, onClick = open,
            lead = { GlassGlyph(if (repo.fork) ICON_FORK else ICON_GITHUB, if (ci?.status == CiStatus.FAILURE) c.danger else c.text) },
        )
    }
}
