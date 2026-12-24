package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** 一天的成绩: 提交, PR 新开 / 合入 / 关闭, Issue 新开 / 关闭, 评审与评论。 */
data class GhDay(
    val day: String,
    val commits: Int,
    val prOpened: Int,
    val prMerged: Int,
    val prClosed: Int,
    val issueOpened: Int,
    val issueClosed: Int,
    val reviews: Int,
    val comments: Int,
)

/** 最近几天的柱状图数据, 以及关注仓库当前还开着的 PR / Issue 与连续活跃天数。 */
data class GhDaily(val days: List<GhDay>, val openPrs: Int, val openIssues: Int, val streak: Int)

/** 我的 GitHub 每天的成绩 (周报的 GitHub 段用); 今天的动态与选择仓库改由插件界面出 (#1361)。 */
class GithubMine(private val context: Context, private val scope: CoroutineScope) {
    var daily by mutableStateOf<GhDaily?>(null)
        private set
    private var loadedAt = 0L

    /** 进页面时用: 一分钟内刚拉过就不再请求。 */
    fun refreshIfStale() {
        if (System.currentTimeMillis() - loadedAt < STALE_MS) return
        loadDaily()
    }

    /** 最近 14 天按本机时区分天的统计。 */
    fun loadDaily() = io {
        loadedAt = System.currentTimeMillis()
        val tz = java.util.TimeZone.getDefault().getOffset(loadedAt) / MS_PER_MIN
        val q = mapOf("days" to DAILY_DAYS.toString(), "tz" to tz.toString())
        ApiCache.get(context, CACHE_DAILY, listOf(Constants.GITHUB_DAILY_PATH), q) { o, _ ->
            val d = GhDaily(
                objects(o.optJSONArray("days")).map {
                    GhDay(
                        it.optString("day"), it.optInt("commits"), it.optInt("prOpened"), it.optInt("prMerged"), it.optInt("prClosed"),
                        it.optInt("issueOpened"), it.optInt("issueClosed"), it.optInt("reviews"), it.optInt("comments"),
                    )
                },
                o.optInt("openPrs"), o.optInt("openIssues"), o.optInt("streak"),
            )
            withContext(Dispatchers.Main) { daily = d }
        }
    }

    private fun objects(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    private fun io(block: suspend () -> Unit) {
        scope.launch(Dispatchers.IO) { runCatching { block() } }
    }

    private companion object {
        const val CACHE_DAILY = "gh-daily"
        const val DAILY_DAYS = 14
        const val STALE_MS = 60_000L
        const val MS_PER_MIN = 60_000
    }
}
