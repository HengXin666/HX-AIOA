package com.hengxin.aioa.ui

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiCache
import com.hengxin.aioa.proto.MAX_PROJECT_STARS
import com.hengxin.aioa.proto.ProjectsDecode
import com.hengxin.aioa.proto.ProjectsFrame
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.StarRef
import com.hengxin.aioa.proto.apply
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val CACHE_NAME = "projects"
private const val PUT = "PUT"

/** 项目树, 提醒, 管理页共用的 ProjectsView (#259): 先画缓存, 再 GET /projects, 之后跟 projects 帧。 */
class ProjectsState(private val context: Context, private val scope: CoroutineScope) {
    private val state = MutableStateFlow(ProjectsView.EMPTY)
    val view: StateFlow<ProjectsView> = state.asStateFlow()

    /** 首屏与下拉刷新, 同 projects 整份的形状。 */
    fun refresh() = scope.launch(Dispatchers.IO) {
        ApiCache.get(context, CACHE_NAME, listOf(Constants.PROJECTS_PATH)) { body, _ -> state.value = ProjectsDecode.view(body) }
    }

    /** ChatModel 收到 projects 帧时调; 整份写缓存, 增量只改内存 (下次连接的整份会对齐)。 */
    fun onFrame(frame: ProjectsFrame, raw: JSONObject?) {
        state.update { it.apply(frame) }
        if (frame is ProjectsFrame.Full && raw != null) scope.launch(Dispatchers.IO) { runCatching { ApiCache.write(context, CACHE_NAME, raw) } }
    }

    fun toggleStar(star: StarRef) = setStars(state.value.stars.let { if (star in it) it - star else it + star })

    /** PUT /stars 整份覆盖; 先改本地, 失败退回, onError 在后台线程回调。 */
    fun setStars(stars: List<StarRef>, onError: (String) -> Unit = {}) {
        if (stars.size > MAX_PROJECT_STARS) return onError("星标最多 $MAX_PROJECT_STARS 个")
        val before = state.value.stars
        state.update { it.copy(stars = stars) }
        scope.launch(Dispatchers.IO) {
            val r = Api.call(context, PUT, listOf(Constants.STARS_PATH), ProjectsDecode.starsBody(stars))
            val saved = r.body?.let { ProjectsDecode.stars(it.optJSONArray("stars")) }
            if (saved != null) state.update { it.copy(stars = saved) } else {
                state.update { it.copy(stars = before) }
                onError(r.error ?: "星标没存上")
            }
        }
    }
}
