package com.hengxin.aioa.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.ui.pview.LocalViewLinks
import com.hengxin.aioa.ui.pview.PluginSlotBlocks
import com.hengxin.aioa.ui.pview.PluginSlotPage
import com.hengxin.aioa.ui.pview.PluginSlots
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.SLOT_OVERVIEW_CARD
import com.hengxin.aioa.ui.pview.SLOT_RES_DETAIL
import com.hengxin.aioa.ui.pview.SlotMount
import com.hengxin.aioa.ui.pview.rememberMounts
import com.hengxin.hxui.KitQuiet
import kotlinx.coroutines.launch
import java.net.URLDecoder

/** 下拉刷新外壳: GitHub 列表与详情共用。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GhRefreshBox(refreshing: Boolean, onRefresh: () -> Unit, content: @Composable () -> Unit) {
    PullToRefreshBox(refreshing, onRefresh, Modifier.fillMaxSize()) { content() }
}

// GitHub 页的两个插槽 (#1361): res.detail (Actions 额度, 仓库与 CI, 足迹) 在上, overview.card (今天, 未合入分支, 每日动态) 在下
private val GH_SLOTS = listOf(SLOT_RES_DETAIL, SLOT_OVERVIEW_CARD)
private const val PICK_TITLE = "选择仓库"
private const val PICK_ICON = "list-checks"

/** 插件界面里 GitHub 页认得的站内地址: 仓库详情 (#/res/gh/<owner%2Fname>) 与选择仓库 (本插件的 app.page)。 */
sealed interface GhLink {
    data class Repo(val repo: String) : GhLink
    data object Pick : GhLink
}

fun ghLinkOf(url: String): GhLink? = when {
    url.startsWith(Constants.GITHUB_REPO_HREF) -> URLDecoder.decode(url.removePrefix(Constants.GITHUB_REPO_HREF), Charsets.UTF_8.name()).takeIf { '/' in it }?.let(GhLink::Repo)
    url == Constants.GITHUB_PICK_HREF -> GhLink.Pick
    else -> null
}

/**
 * GitHub 页 (#1361): 整页由 GitHub 接入插件的界面拼成, 宿主只画两个插槽, 插件里的仓库详情与选择仓库链接就地切子页;
 * 下拉重取两个插槽, 插件没启用时给一句空态, 返回键回上一页。
 */
@Composable
fun GithubPage(views: PluginViews, onBack: () -> Unit, openRepo: (String) -> Unit, onPick: () -> Unit) {
    BackHandler(onBack = onBack)
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val repoTo by rememberUpdatedState(openRepo)
    val pickTo by rememberUpdatedState(onPick)
    val links = remember {
        { url: String ->
            when (val l = ghLinkOf(url)) {
                is GhLink.Repo -> { repoTo(l.repo); true }
                GhLink.Pick -> { pickTo(); true }
                null -> false
            }
        }
    }
    val reload: () -> Unit = {
        scope.launch {
            refreshing = true
            GH_SLOTS.forEach { PluginSlots.load(context, it, plugin = Constants.GITHUB_PLUGIN) }
            refreshing = false
        }
    }
    val mounts = rememberMounts(SLOT_RES_DETAIL)
    GhRefreshBox(refreshing, reload) {
        SubPage(GITHUB_TITLE, onBack) {
            if (mounts.isNotEmpty() && mounts.none { it.plugin == Constants.GITHUB_PLUGIN }) {
                KitQuiet("GitHub 插件没有启用, 在 我的 → 插件 里启用后这里显示仓库, CI 与额度", icon = ICON_GITHUB)
            }
            CompositionLocalProvider(LocalViewLinks provides links) {
                GH_SLOTS.forEach { PluginSlotBlocks(it, views, plugin = Constants.GITHUB_PLUGIN) }
            }
        }
    }
}

/** 选择仓库 (#1361): 本插件的 app.page 子页; 挂载清单还没到时按协议里的挂载 id 直接取。 */
@Composable
fun GithubPickPage(views: PluginViews, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val m = rememberMounts(SLOT_APP_PAGE).firstOrNull { it.id == Constants.GITHUB_PICK_MOUNT }
        ?: SlotMount(Constants.GITHUB_PICK_MOUNT, SLOT_APP_PAGE, Constants.GITHUB_PLUGIN, Constants.GITHUB_PICK_MOUNT, PICK_TITLE, PICK_ICON)
    PluginSlotPage(m, views, onBack)
}
