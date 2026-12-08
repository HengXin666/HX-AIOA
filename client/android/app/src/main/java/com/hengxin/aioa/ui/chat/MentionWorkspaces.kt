package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.WsMembers
import com.hengxin.aioa.proto.workspaceMembers
import com.hengxin.aioa.ui.bus.ProjectApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap

// @ 选择按工作区分组用的成员 (#399, 同 Web Mentions.tsx useWorkspaces): 第一次弹出时才取, 进程内按工作区缓存, 取不到当没有成员
private val cache = ConcurrentHashMap<String, Set<String>>()

/** active: @ 选择开着; 还没取到时给 null (成员合成一组)。 */
@Composable
fun rememberMentionWorkspaces(active: Boolean, view: ProjectsView): List<WsMembers>? {
    val context = LocalContext.current
    val list = view.workspaces.sortedBy { it.ord }
    return produceState<List<WsMembers>?>(null, active, list.joinToString { it.id }) {
        if (!active || list.isEmpty()) return@produceState
        value = withContext(Dispatchers.IO) {
            list.map { w ->
                val members = cache[w.id] ?: ProjectApi.wsMembers(context, w.id).let { r -> if (r.error == null) workspaceMembers(r.body).map { it.uid }.toSet() else emptySet() }.also { cache[w.id] = it }
                WsMembers(w.id, w.name, members)
            }
        }
    }.value
}
