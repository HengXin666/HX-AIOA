package com.hengxin.aioa.ui

import com.hengxin.aioa.browser.Browser
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Card
import com.hengxin.hxui.Chip
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Text
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val CACHE_TREND = "gh-trend"
private const val FOOT_SHOWN = 8

/** 拉走势: 先显示磁盘缓存, 再先直连 hxoad, 不通再带 ETag 问 Hub (没变 304), 按设备时区分天。 */
private suspend fun loadTrend(context: Context, onTrend: (GhTrend) -> Unit) = withContext(Dispatchers.IO) {
    val q = mapOf("tz" to java.util.TimeZone.getDefault().id)
    ghGet(context, CACHE_TREND, listOf(Constants.GITHUB_TREND_PATH), q) { body, _ ->
        val t = parseTrend(body)
        withContext(Dispatchers.Main) { onTrend(t) }
    }
}

/**
 * GitHub 走势 (#142 #145, 布局 v2): 14 天 / 12 周切换; 提交, PR, Issue, 评论各一张数据卡 (TrendCards),
 * "详细" 里是原来的双轴合一图 (TrendPanel), 点或拖选中一格看明细。
 */
@Composable
fun TrendCard(gh: GithubState) {
    if (!gh.enabled) return
    val context = LocalContext.current
    var trend by remember { mutableStateOf<GhTrend?>(null) }
    // 下拉刷新结束时再问一次, 没变是 304
    LaunchedEffect(gh.refreshing) { if (!gh.refreshing) loadTrend(context) { trend = it } }
    val t = trend ?: return
    var weekly by rememberSaveable { mutableStateOf(false) }
    val s = if (weekly) t.weeks else t.days
    if (s.points.isEmpty()) return
    // 同步状态 (#2074): 每次重组按此刻算, 落后几小时随时间变
    val sync = ghTrendSync(t.syncedAt, t.errors, System.currentTimeMillis())
    fun resync(): Unit = gh.sync { kitToast(it, error = true, retry = ::resync) }
    TrendSection(s, weekly, { weekly = it; }, FOLD_TREND, if (t.done) "" else "正在补更早的 Issue / PR 与评论, 早些的格子可能偏少。", sync.failed.toSet()) {
        TrendSyncTag(sync)
        TrendSyncNotice(sync, t.errors, gh.syncing, ::resync)
    }
    FootprintCard(t)
}

/** 走势一段: 小标题 + 范围切换, 数据卡, 可展开的详细图; GitHub 页与单仓库页共用。 */
@Composable
fun TrendSection(
    s: GhTrendSeries, weekly: Boolean, onWeekly: (Boolean) -> Unit, key: String, note: String = "",
    failed: Set<String> = emptySet(), status: @Composable () -> Unit = {},
) {
    val c = Aioa.colors
    var picked by rememberSaveable(key) { mutableIntStateOf(-1) }
    var detail by rememberSaveable(key) { mutableStateOf(false) }
    GhHead("走势") {
        KitSegment(listOf(false, true), weekly, { if (it) "12 周" else "14 天" }, { onWeekly(it); picked = -1 })
        Chip("详细", detail) { detail = !detail }
    }
    status()
    if (detail) Card {
        val sel = picked.takeIf { it in s.points.indices } ?: s.points.lastIndex
        TrendPanel(s.points, weekly, picked, { picked = it }, key)
        Paragraph(trendLine(s.points[sel], weekly), c.text, 13)
    }
    TrendCards(s.points, weekly, s.received, failed)
    if (note.isNotEmpty()) Text(note, c.textSecondary, GH_META_SP)
}

/** 足迹: 我新建的仓库 / 我 star 的仓库, 带时间, 点开 GitHub。 */
@Composable
private fun FootprintCard(t: GhTrend) {
    if (t.created.isEmpty() && t.starred.isEmpty()) return
    val context = LocalContext.current
    val c = Aioa.colors
    var stars by rememberSaveable { mutableStateOf(t.created.isEmpty()) }
    var all by rememberSaveable { mutableStateOf(false) }
    val list = if (stars) t.starred else t.created
    GhHead("足迹") {
        Chip("新建 ${t.created.size}", !stars) { stars = false; all = false }
        Chip("Star ${t.starred.size}", stars) { stars = true; all = false }
    }
    if (list.isEmpty()) return Text(if (stars) "还没有 star 过仓库。" else "还没有新建仓库。", c.textSecondary, 13)
    KitRowGroup {
        for (f in if (all) list else list.take(FOOT_SHOWN)) {
            // 新建仓库区分 fork 与自建 (#144), fork 写上游
            val origin = if (stars) "" else repoOrigin(f.fork, f.parent)
            val meta = metaOf(origin, if (f.private) "私有" else "", f.description.orEmpty())
            val icon = if (stars) ICON_STAR else if (f.fork) ICON_FORK else "folder"
            GhRow(icon, f.repo.substringAfter('/'), meta, value = f.stars?.let { "★ $it" }.orEmpty(), status = footDate(f.at)) { Browser.open(context, f.url) }
        }
    }
    if (!all && list.size > FOOT_SHOWN) Chip("再显示 ${list.size - FOOT_SHOWN} 个", false) { all = true }
}
