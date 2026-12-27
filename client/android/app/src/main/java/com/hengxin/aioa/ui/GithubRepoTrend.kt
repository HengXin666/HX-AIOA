package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// 单仓库页的走势 (#144 #145): 同一接口带 repo, 只算这个仓库; 图与 GitHub 页总走势同一个合一图 (TrendPanel)
private const val CACHE_REPO_TREND = "gh-trend-repo-"

/** 磁盘缓存名: owner/name 里的斜杠换掉。 */
fun repoTrendCache(repo: String): String = CACHE_REPO_TREND + repo.replace('/', '_')

private suspend fun loadRepoTrend(context: Context, repo: String, onTrend: (GhTrend) -> Unit) = withContext(Dispatchers.IO) {
    val q = mapOf("tz" to java.util.TimeZone.getDefault().id, "repo" to repo)
    ghGet(context, repoTrendCache(repo), listOf(Constants.GITHUB_TREND_PATH), q) { body, _ ->
        val t = parseTrend(body)
        withContext(Dispatchers.Main) { onTrend(t) }
    }
}

/** 单仓库页: 我在这个仓库的提交 / PR / Issue / 评论数据卡, 14 天 / 12 周切换; "详细" 里是合一图。 */
@Composable
fun RepoTrendCard(repo: String, reload: Int) {
    val context = LocalContext.current
    var trend by remember(repo) { mutableStateOf<GhTrend?>(null) }
    LaunchedEffect(repo, reload) { loadRepoTrend(context, repo) { trend = it } }
    val t = trend ?: return
    var weekly by rememberSaveable { mutableStateOf(false) }
    val s = if (weekly) t.weeks else t.days
    if (s.points.isEmpty()) return
    // 没拿到的部分 (#2074) 同 GitHub 页: 对应的卡写 "没拿到"; 同步标签只在 GitHub 页走势上
    TrendSection(s, weekly, { weekly = it }, FOLD_REPO_TREND, "只算我在这个仓库的。", ghTrendSync(t.syncedAt, t.errors, System.currentTimeMillis()).failed.toSet())
}
