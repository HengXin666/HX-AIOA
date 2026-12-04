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
import java.util.concurrent.atomic.AtomicLong

private const val CACHE_NAME = "projects"
private const val PUT = "PUT"
private const val KEY_STARS = "stars"
private const val PREFS = "projects"
private const val KEY_LAST = "last"

/** 项目树, 提醒, 管理页共用的 ProjectsView (#259): 先画缓存, 再 GET /projects, 之后跟 projects 帧。 */
class ProjectsState(private val context: Context, private val scope: CoroutineScope) {
    private val state = MutableStateFlow(ProjectsView.EMPTY)
    val view: StateFlow<ProjectsView> = state.asStateFlow()

    // 整份帧的代数: GET 晚于整份帧返回时丢掉, 不盖住新的
    private val fullGen = AtomicLong()
    private val starGen = AtomicLong()
    // ApiCache 写同一个临时文件, 写缓存排成一条
    private val cacheIo = Dispatchers.IO.limitedParallelism(1)

    // 首页所在的项目 (#334): 存本机, 打开 App 回上次进入的; 没进过为 null, 由 landing 落到私聊
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val last = MutableStateFlow(prefs.getString(KEY_LAST, null))
    val entered: StateFlow<String?> = last.asStateFlow()

    fun enter(id: String) {
        last.value = id
        prefs.edit().putString(KEY_LAST, id).apply()
    }

    /** 首屏与下拉刷新, 同 projects 整份的形状。 */
    fun refresh() = scope.launch(Dispatchers.IO) {
        val gen = fullGen.get()
        ApiCache.get(context, CACHE_NAME, listOf(Constants.PROJECTS_PATH)) { body, _ ->
            if (fullGen.get() == gen) state.value = ProjectsDecode.view(body)
        }
    }

    /** ChatModel 收到 projects 帧时调; 整份写缓存, 增量只改内存 (下次连接的整份会对齐)。 */
    fun onFrame(frame: ProjectsFrame, full: JSONObject?) {
        if (frame is ProjectsFrame.Full) fullGen.incrementAndGet()
        state.update { it.apply(frame) }
        if (frame is ProjectsFrame.Full && full != null) scope.launch(cacheIo) { runCatching { ApiCache.write(context, CACHE_NAME, full) } }
    }

    fun toggleStar(star: StarRef, onError: (String) -> Unit = {}) =
        setStars(state.value.stars.let { if (star in it) it - star else it + star }, onError)

    /** PUT /stars 整份覆盖; 先改本地, 失败退回; 只认最后一次的结果, onError 在后台线程回调。 */
    fun setStars(stars: List<StarRef>, onError: (String) -> Unit = {}) {
        scope.launch(Dispatchers.IO) {
            if (stars.size > MAX_PROJECT_STARS) return@launch onError("星标最多 $MAX_PROJECT_STARS 个")
            val gen = starGen.incrementAndGet()
            val before = state.value.stars
            state.update { it.copy(stars = stars) }
            val r = Api.call(context, PUT, listOf(Constants.STARS_PATH), ProjectsDecode.starsBody(stars))
            val saved = r.body?.optJSONArray(KEY_STARS)?.let(ProjectsDecode::stars)
            if (starGen.get() != gen) return@launch
            if (saved != null) return@launch state.update { it.copy(stars = saved) }
            state.update { it.copy(stars = before) }
            onError(r.error ?: "星标没存上")
        }
    }
}
