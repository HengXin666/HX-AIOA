package com.hengxin.aioa.ui.todo

import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.OneRow
import com.hengxin.aioa.ui.share.SHARE_READ
import com.hengxin.aioa.ui.share.ShareState
import com.hengxin.aioa.ui.share.ShareTarget
import com.hengxin.aioa.ui.share.roleText
import com.hengxin.aioa.ui.todoRow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val KEY_BODY = "body"

/**
 * 别人共享给我的待办分区 (#204, 对照 Web core/todos.ts 的 sharedTodos): 每个所有者一份, 经通用 pdata 接口带 ?owner= 读写,
 * 服务端只给共享了的分区里的行; 收到带 owner 的 pdata_sync 时整份重拉 (共享的分区一般不大)。
 */
object SharedTodos {
    val rows = mutableStateMapOf<String, List<TodoRow>>()
    private val raw = HashMap<String, Map<String, JSONObject>>()
    private val asked = HashSet<String>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    fun onSync(context: Context, owner: String) {
        if (owner in asked) pull(context, owner)
    }

    fun pull(context: Context, owner: String) {
        asked.add(owner)
        scope.launch {
            val got = withContext(Dispatchers.IO) {
                val out = HashMap<String, JSONObject>()
                var since = 0L
                do {
                    val r = Api.call(context, "GET", listOf(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL), query = mapOf(Constants.QUERY_OWNER to owner, Constants.QUERY_SINCE to since.toString())).body ?: return@withContext null
                    val items = r.optJSONArray("items")
                    for (i in 0 until (items?.length() ?: 0)) {
                        val o = items?.optJSONObject(i) ?: continue
                        if (o.optBoolean("deleted")) out.remove(o.optString("id")) else out[o.optString("id")] = o
                    }
                    since = r.optLong("rev", since)
                } while (r.optBoolean("more"))
                out
            } ?: return@launch
            raw[owner] = got
            rows[owner] = got.values.mapNotNull { todoRow(it)?.second }
        }
    }

    /** 勾完成 / 取消: 在读到的整行上改状态, 带 ver 写回; 只读的服务端会拒, 这里提示原因。 */
    fun toggle(context: Context, owner: String, r: TodoRow) {
        val cur = raw[owner]?.get("${r.channel}:${r.id}") ?: return
        val body = JSONObject(cur.optJSONObject(KEY_BODY)?.toString() ?: "{}").put("state", if (r.finished) TodoRow.STATE_OPEN else TodoRow.STATE_DONE)
        scope.launch {
            val err = withContext(Dispatchers.IO) {
                Api.call(context, "PUT", listOf(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL, "${r.channel}:${r.id}"), JSONObject().put("ver", cur.optInt("ver")).put(KEY_BODY, body), mapOf(Constants.QUERY_OWNER to owner)).error
            }
            if (err != null) Toast.makeText(context, "没改成: $err", Toast.LENGTH_SHORT).show()
            pull(context, owner)
        }
    }
}

/** 整页看板顶上: "共享" 打开内核共享面板 (共享我的分区), 每个共享给我的所有者一项, 点开看他共享的分区。 */
@Composable
fun SharedStrip() {
    val context = LocalContext.current
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { ShareState.refresh(context) }
    val withMe = ShareState.withMe(Constants.TODO_PLUGIN, Constants.TODO_SHARE_AREA)
    val mine = ShareState.mine(Constants.TODO_PLUGIN, Constants.TODO_SHARE_AREA).map { it.rid }.distinct()
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Chip(if (mine.isEmpty()) "共享" else "已共享 ${mine.joinToString(", ")}", false) { ShareState.open(ShareTarget(Constants.TODO_PLUGIN, Constants.TODO_SHARE_AREA)) }
        withMe.groupBy { it.owner }.forEach { (owner, list) ->
            Chip("共享自 ${list.first().ownerName}: ${list.joinToString(", ") { it.title }}", open == owner) { open = owner }
        }
    }
    open?.let { owner -> SharedTodoSheet(owner) { open = null } }
}

/** 某个所有者共享给我的分区: 按分区列出, 可编辑的能勾完成, 只读的只能看。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SharedTodoSheet(owner: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val c = Aioa.colors
    LaunchedEffect(owner) { SharedTodos.pull(context, owner) }
    val shares = ShareState.withMe(Constants.TODO_PLUGIN, Constants.TODO_SHARE_AREA).filter { it.owner == owner }
    val roles = remember(shares) { shares.associate { it.rid to it.role } }
    val list = SharedTodos.rows[owner]
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.surface) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text("共享自 ${shares.firstOrNull()?.ownerName.orEmpty()}", c.text, 17, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
            if (list == null) Text("加载中...", c.textSecondary, 13, Modifier.padding(16.dp))
            list.orEmpty().groupBy { it.areaKey }.forEach { (area, items) ->
                val role = roles[area] ?: SHARE_READ
                Text("$area · ${roleText(role)}", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
                items.sortedBy { it.finished }.forEach { r ->
                    val icon = if (r.finished) "square-check" else "square"
                    OneRow(icon, r.title, pad = 16, onClick = if (role == SHARE_READ) null else ({ SharedTodos.toggle(context, owner, r) }))
                }
            }
        }
    }
}
