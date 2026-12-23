package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.kitToast
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.ChatLine
import com.hengxin.aioa.kit.ChatRole
import com.hengxin.aioa.kit.LayoutChange
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.kit.apply
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.MetricPoint
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.V1Decode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

private const val ROLE_USER = "user"
private const val ROLE_SYSTEM = "system"
private const val KEY_TEXT = "text"
private const val JSON_TYPE = "application/json"
private const val TOPIC_TODOS = "todos"
private const val KEY_ID = "id"
private const val KEY_BODY = "body"
private const val KEY_STATE = "state"
private const val KEY_TODOS_SYNC = "todos-sync"
private const val HTTP_CONFLICT = 409
private const val CHANGE_DISABLED = "disabled"
private const val CHANGE_REVOKED = "revoked"
private const val KEY_AFTER = "after"
// todos 里这个键放本账号全部群的待办
const val ALL_TODOS = "*"

private fun JSONObject.optPositive(k: String): Long? = optLong(k).takeIf { it > 0 }

/** pdata 的一行待办 (id = <群>:<待办 id>, body 是整行) -> (群, TodoRow); 更新时间用行自带的 updated。 */
internal fun todoRow(o: JSONObject): Pair<String, TodoRow>? {
    val b = o.optJSONObject(KEY_BODY) ?: return null
    val channel = b.optString("channel").ifEmpty { return null }
    val gh = b.optJSONObject("gh")
    return channel to TodoRow(
        id = o.optString(KEY_ID).removePrefix("$channel:"),
        title = b.optString("title"),
        note = b.optString("note").ifEmpty { null },
        state = b.optString(KEY_STATE, TodoRow.STATE_OPEN),
        prio = b.optInt("prio", 2),
        src = b.optPositive("src"),
        updated = o.optLong("updated"),
        created = b.optLong("created"),
        doneAt = b.optPositive("doneAt"),
        repo = b.optString("repo").ifEmpty { null },
        issue = b.optPositive("issue")?.toInt(),
        parent = b.optString("parent").ifEmpty { null },
        ghOpen = gh?.let { it.optString("state") != "closed" },
        ghComments = gh?.optInt("comments") ?: 0,
        ghParent = gh?.optPositive("parent")?.toInt(),
        channel = channel,
        area = b.optString("area").ifEmpty { null },
        due = b.optPositive("due"),
        remind = if (b.has("remind") && !b.isNull("remind")) b.optInt("remind") else null,
        alarm = b.optBoolean("alarm"),
        star = b.optBoolean("star"),
        everyUnit = b.optJSONObject("every")?.optString("unit")?.ifEmpty { null },
        everyN = b.optJSONObject("every")?.optInt("n", 1) ?: 1,
        runs = b.optInt("runs"),
        prevDue = b.optPositive("prevDue"),
        lead = b.optString("lead").ifEmpty { null },
        leadId = b.optString("leadId").ifEmpty { null },
        who = b.optString("who").ifEmpty { null },
        link = b.optString("link").takeIf { it.startsWith("https://") },
        after = b.optJSONArray(KEY_AFTER)?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it.isNotEmpty() } }.orEmpty(),
    )
}

/** 编辑面板能改的字段写进行 body; null 的删掉 (服务端按缺省处理)。状态不在这里写, 免得盖掉编辑期间 Agent 或 GitHub 同步改的。 */
internal fun planInto(body: JSONObject, r: TodoRow) {
    fun opt(k: String, v: Any?) { if (v == null) body.remove(k) else body.put(k, v) }
    body.put("title", r.title).put("prio", r.prio)
    opt("note", r.note)
    opt("area", r.area)
    opt("due", r.due)
    opt("remind", r.remind?.takeIf { r.due != null })
    opt("alarm", r.alarm.takeIf { it && r.due != null })
    opt("star", r.star.takeIf { it })
    opt(KEY_AFTER, r.after.takeIf { it.isNotEmpty() }?.let { JSONArray(it) })
    val tz = java.util.TimeZone.getDefault().getOffset(r.due ?: System.currentTimeMillis()) / TodoRow.MINUTE_MS.toInt()
    // 按月 / 年的锚定日取截止那天 (31 号在短月落月底, 下个月回到 31 号)
    val day = r.due?.let { java.util.Calendar.getInstance().apply { timeInMillis = it }.get(java.util.Calendar.DAY_OF_MONTH) }
    opt("every", r.everyUnit?.takeIf { r.due != null }?.let { u -> JSONObject().put("unit", u).put("n", r.everyN).put("tz", tz).also { if (u == "month" || u == "year") it.put("day", day) } })
}

/** 工作台的界面状态: 布局来自 space_update 帧, 用户的排序与尺寸 PUT 到服务端, 打开时取一次服务端解析好的当前值。 */
class SpacesState(
    private val context: Context,
    private val scope: CoroutineScope,
    private val metrics: MetricsState,
) {
    val spaces = mutableStateListOf<Space>()
    /** 总览当前看板 (#138): 新外壳顶栏的空间切换与旧外壳的 Chip 共用。 */
    var board by mutableStateOf(BOARD_DAILY)
    var currentId by mutableStateOf<String?>(null)
    /** 顶部标签与侧栏 "空间" 的顺序与内置页面置顶 (#139): 跟账号走, 本机缓存兜底。 */
    val tabs = HomeTabsStore(context, scope)
    val tabOrder: List<String> get() = tabs.order

    fun saveTabOrder(ids: List<String>) = tabs.saveOrder(ids)

    /** 每个一级页面显式设过的置顶: 内置的在账号设置 homeTabs, 插件空间的在服务端 state.pinned。 */
    fun pins(): Map<String, Boolean> = tabs.pins + spaces.mapNotNull { s -> s.layout.pinned?.let { s.id to it } }

    /** 置顶 / 取消置顶 (#139): 插件空间 PUT spaces/{id}/state 的 pinned, 内置页面存账号设置; 上限由调用方检查。 */
    fun setPinned(id: String, on: Boolean) {
        val i = spaces.indexOfFirst { it.id == id }
        if (i < 0) return tabs.setPin(id, on)
        spaces[i] = spaces[i].let { it.copy(layout = it.layout.copy(pinned = on)) }
        io { call(url(Constants.SPACES_PATH, id, "state"), "PUT", JSONObject().put("pinned", on)) }
    }

    /** 恢复默认 (#139): 清掉顺序与全部置顶设置 (插件空间的 pinned 传 null), 隐藏的不动。 */
    fun resetTabs() {
        tabs.reset()
        spaces.toList().forEachIndexed { i, s ->
            if (s.layout.pinned == null) return@forEachIndexed
            spaces[i] = s.copy(layout = s.layout.copy(pinned = null))
            io { call(url(Constants.SPACES_PATH, s.id, "state"), "PUT", JSONObject().put("pinned", JSONObject.NULL)) }
        }
    }

    /** 换图标 (#142): 插件空间 PUT spaces/{id}/state 的 icon, 内置页面存账号设置 homeTabs.icons; null 回到默认。 */
    fun setIcon(id: String, icon: String?) {
        val i = spaces.indexOfFirst { it.id == id }
        if (i < 0) return tabs.setIcon(id, icon)
        spaces[i] = spaces[i].let { it.copy(layout = it.layout.copy(icon = icon)) }
        io { call(url(Constants.SPACES_PATH, id, "state"), "PUT", JSONObject().put("icon", icon ?: JSONObject.NULL)) }
    }

    /** 插件空间显示 / 隐藏 (#139): 本地立即生效, 再 PUT spaces/{id}/state。 */
    fun setHidden(space: Space, hidden: Boolean) {
        val i = spaces.indexOfFirst { it.id == space.id }
        if (i >= 0) spaces[i] = space.copy(layout = space.layout.copy(hidden = hidden))
        if (hidden && board == space.id) board = BOARD_DAILY
        io { call(url(Constants.SPACES_PATH, space.id, "state"), "PUT", JSONObject().put("hidden", hidden)) }
    }
    val logs = mutableStateMapOf<String, List<ChatLine>>()
    /** /data 接口带回的最近事件, 补充流里还没有的部分。 */
    val events = mutableStateMapOf<String, Envelope>()
    /** 群下的待办: 数据在插件数据 pdata (各群共用一个集合), 组件第一次显示时拉一次, 之后收到 pdata_sync 按 rev 增量拉。 */
    val todos = mutableStateMapOf<String, List<TodoRow>>()
    private val todoAsked = HashSet<String>()
    // pdata 行原文 (id, ver, body), 写回时要带 ver; 只在 todoLock 里改
    private val todoRows = HashMap<String, JSONObject>()
    private var todoRev = 0L
    private var todoCached = false
    private val todoLock = Mutex()
    private val primed = HashSet<String>()
    private val asked = HashSet<String>()

    fun onFrame(frame: ServerFrame): Boolean {
        when (frame) {
            is ServerFrame.SpaceUpdate -> {
                val i = spaces.indexOfFirst { it.id == frame.id }
                if (frame.deleted) {
                    if (i >= 0) spaces.removeAt(i)
                    return true
                }
                val raw = JSONObject(frame.raw).optJSONObject("space") ?: return true
                val space = runCatching { SpaceDecode.space(raw) }.getOrNull() ?: return true
                if (i >= 0) spaces[i] = space else spaces.add(space)
            }
            // 新版待办只认 pdata_sync, 旧的 chat_sync todos 留给没升级的客户端
            is ServerFrame.ChatSync -> if (frame.topic != TOPIC_TODOS) return false
            is ServerFrame.PDataSync -> {
                if (frame.plugin != Constants.TODO_PLUGIN || frame.coll != Constants.TODO_COLL) return false
                // 别人共享给我的分区 (#204) 有自己的 rev, 交给共享待办
                if (frame.owner != null) com.hengxin.aioa.ui.todo.SharedTodos.onSync(context, frame.owner)
                else if (frame.rev > todoRev && todoAsked.isNotEmpty()) pullTodos()
            }
            is ServerFrame.TaskLog -> {
                if (frame.taskId in logs) logs[frame.taskId] = logs[frame.taskId].orEmpty() + line(frame.role, frame.text ?: frame.kind)
            }
            else -> return false
        }
        return true
    }

    fun pick(id: String) {
        currentId = id
        prime(id)
    }

    /** 本地立即生效, 再异步保存; 服务端回的 space_update 会再同步一次。 */
    fun change(space: Space, change: LayoutChange) {
        val next = space.copy(layout = space.layout.apply(change))
        val i = spaces.indexOfFirst { it.id == space.id }
        if (i >= 0) spaces[i] = next
        val body = SpaceDecode.layoutPatch(next.layout, change is LayoutChange.Size)
        io { call(url(Constants.SPACES_PATH, space.id, "state"), "PUT", body) }
    }

    fun appendMine(taskId: String, text: String) {
        logs[taskId] = logs[taskId].orEmpty() + ChatLine(ChatRole.User, text)
    }

    /** 对话组件首次显示某个任务时拉一次完整对话历史。 */
    fun chat(taskId: String): List<ChatLine> {
        if (asked.add(taskId)) {
            io {
                val r = call(url(Constants.TASKS_PATH, taskId), "GET", null) ?: return@io
                val log = r.optJSONArray("log") ?: JSONArray()
                val lines = (0 until log.length()).mapNotNull { log.optJSONObject(it) }.map { line(it.optString("role"), it.optString(KEY_TEXT).ifEmpty { it.optString("kind") }) }
                withContext(Dispatchers.Main) { logs[taskId] = lines }
            }
        }
        return logs[taskId].orEmpty()
    }

    fun prime(id: String) {
        if (!primed.add(id)) return
        io {
            val r = call(url(Constants.SPACES_PATH, id, "data"), "GET", null) ?: return@io
            val values = r.optJSONArray("values") ?: JSONArray()
            val evs = r.optJSONArray("events") ?: JSONArray()
            withContext(Dispatchers.Main) {
                for (i in 0 until values.length()) {
                    val v = values.optJSONObject(i) ?: continue
                    metrics.prime(v.optString("subject"), MetricPoint(v.optLong("ts"), mapOf(v.optString("field") to v.optDouble("value"))))
                }
                for (i in 0 until evs.length()) {
                    runCatching { V1Decode.envelope(evs.getJSONObject(i)) }.getOrNull()?.let { events[it.id] = it }
                }
            }
        }
    }

    fun todos(channel: String): List<TodoRow>? {
        if (todoAsked.add(channel)) pullTodos()
        return todos[channel]
    }

    /** 本账号所有群的待办 (总览的看板, 重点待办)。 */
    fun allTodos(): List<TodoRow>? = todos(ALL_TODOS)

    /** 新建或整条编辑: 新建 ver 为 0, 编辑在读到的整行上改计划字段 (保留 src, gh, created 等)。 */
    fun saveTodo(row: TodoRow, fresh: Boolean) {
        val id = "${row.channel}:${row.id}"
        val now = System.currentTimeMillis()
        if (fresh) todos[ALL_TODOS]?.let { todos[ALL_TODOS] = it + row.copy(created = now, updated = now) }
        if (fresh && row.channel in todos) todos[row.channel] = todos[row.channel].orEmpty() + row.copy(created = now, updated = now)
        if (!fresh) return patchTodo(row.channel, row) { planInto(it, row) }
        io {
            val body = JSONObject().put("channel", row.channel).put("created", now).put(KEY_STATE, row.state).also { planInto(it, row) }
            val err = callErr(url(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL, id), "PUT", JSONObject().put("ver", 0).put(KEY_BODY, body))
            if (err != null) toast("待办没保存: ${err.second}")
            pullTodos()
        }
    }

    /** 删除写墓碑, 带读到的版本。 */
    fun deleteTodo(row: TodoRow) {
        for (k in todos.keys.toList()) todos[k] = todos[k].orEmpty().filter { !(it.id == row.id && it.channel == row.channel) }
        val id = "${row.channel}:${row.id}"
        io {
            val ver = todoLock.withLock { todoRows[id] }?.optInt("ver") ?: return@io pullTodos()
            val target = url(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL, id)?.newBuilder()?.addQueryParameter("ver", ver.toString())?.build()
            val err = callErr(target, "DELETE", null)
            if (err != null && err.first != HTTP_CONFLICT) toast("没删掉: ${err.second}")
            pullTodos()
        }
    }

    private suspend fun toast(text: String) = withContext(Dispatchers.Main) { kitToast(text) }

    /** 刚勾完成的那条 (勾之前的样子): 看板底部出 "撤销" 条, 几秒后自动消失。 */
    var undo by mutableStateOf<TodoRow?>(null)

    /** 勾选本地先生效, 再带 ver 写回; 版本冲突或失败时以服务端为准重拉。勾完成时记下可撤销。 */
    fun setTodo(channel: String, row: TodoRow, done: Boolean) {
        undo = if (done) row else null
        setState(channel, row, if (done) TodoRow.STATE_DONE else TodoRow.STATE_OPEN)
    }

    /** 撤销刚才的完成: 周期待办已被服务端推到下一期的退回上一期, 普通待办回到勾之前的状态。 */
    fun undoDone() {
        val before = undo ?: return
        undo = null
        val cur = todos[ALL_TODOS]?.find { it.channel == before.channel && it.id == before.id }
            ?: todos[before.channel]?.find { it.id == before.id } ?: before
        if (cur.prevDue != null && cur.runs > before.runs) undoRoll(cur)
        else setState(before.channel, cur, before.state.takeIf { it != TodoRow.STATE_DONE && it != TodoRow.STATE_DROPPED } ?: TodoRow.STATE_OPEN)
    }

    /** 周期待办撤销上次完成: due 退回 prevDue, runs 减一, 去掉 prevDue 与 lastDone (服务端不会再推期)。 */
    fun undoRoll(r: TodoRow) {
        val due = r.prevDue ?: return
        val runs = (r.runs - 1).coerceAtLeast(0)
        patchTodo(r.channel, r.copy(due = due, runs = runs, prevDue = null, state = TodoRow.STATE_OPEN)) {
            it.put("due", due).put(KEY_STATE, TodoRow.STATE_OPEN).remove("prevDue")
            it.remove("lastDone")
            if (runs > 0) it.put("runs", runs) else it.remove("runs")
        }
    }

    fun setState(channel: String, row: TodoRow, state: String) = patchTodo(channel, row.copy(state = state)) { it.put(KEY_STATE, state) }

    fun setPrio(channel: String, row: TodoRow, prio: Int) = patchTodo(channel, row.copy(prio = prio)) { it.put("prio", prio) }

    /** 改一条: 本地先换成 next, 再在读到的整行上改要改的字段, 带 ver 写回 (doneAt 与 gh 由服务端补)。 */
    private fun patchTodo(group: String, next: TodoRow, edit: (JSONObject) -> Unit) {
        val channel = next.channel.ifEmpty { group }
        val now = System.currentTimeMillis()
        for (k in listOf(channel, ALL_TODOS)) todos[k]?.let { list -> todos[k] = list.map { if (it.id == next.id && it.channel == channel) next.copy(updated = now) else it } }
        val id = "$channel:${next.id}"
        io {
            val cur = todoLock.withLock { todoRows[id] } ?: return@io pullTodos()
            val body = JSONObject(cur.optJSONObject(KEY_BODY)?.toString() ?: "{}").also(edit)
            val put = JSONObject().put("ver", cur.optInt("ver")).put(KEY_BODY, body)
            val err = callErr(url(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL, id), "PUT", put)
            // 版本冲突不提示 (重拉即可), 其它错误 (如 id 太长, 没启用) 告诉用户, 不再悄悄吞掉
            if (err != null && err.first != HTTP_CONFLICT) toast("待办没保存: ${err.second}")
            pullTodos()
        }
    }

    /** 待办插件停用或被撤销: 丢掉本地副本 (下次启用从头拉); 重新启用或换版本就补拉一次。 */
    fun onPlugin(id: String, change: String) {
        if (id != Constants.TODO_PLUGIN) return
        if (change == CHANGE_DISABLED || change == CHANGE_REVOKED) {
            io {
                todoLock.withLock {
                    todoRows.clear()
                    todoRev = 0L
                    com.hengxin.aioa.ui.todo.TodoCache.clear(context)
                }
                com.hengxin.aioa.link.TodoAlarms.sync(context, emptyList())
                withContext(Dispatchers.Main) { for (ch in todoAsked) todos[ch] = emptyList() }
            }
        } else if (todoAsked.isNotEmpty()) pullTodos()
    }

    /** 立即按 GitHub 同步关联的 issue, 再增量拉。 */
    fun syncTodos(channel: String, done: () -> Unit = {}) = io {
        call(url(Constants.CHATS_API, channel, KEY_TODOS_SYNC), "POST", JSONObject())
        pullTodos()
        withContext(Dispatchers.Main) { done() }
    }

    /** 增量拉待办 (#1100): 第一次先画本机缓存, 再 since=rev 补; 还有下一页时先把已到的画出来, 拉完再存缓存, 排闹钟。 */
    private fun pullTodos(): Unit = io {
        todoLock.withLock {
            if (!todoCached) {
                todoCached = true
                com.hengxin.aioa.ui.todo.TodoCache.load(context)?.let { (rev, rows) ->
                    todoRows.putAll(rows)
                    todoRev = rev
                    publishTodos(alarms = false)
                }
            }
            var more = true
            var got = false
            while (more) {
                val r = call(url(Constants.PDATA_API, Constants.TODO_PLUGIN, Constants.TODO_COLL)?.newBuilder()?.addQueryParameter(Constants.QUERY_SINCE, todoRev.toString())?.build(), "GET", null) ?: break
                val items = r.optJSONArray("items") ?: JSONArray()
                // 服务端回收过墓碑或清除过数据: 这一页从头给, 本地副本先清空
                if (r.optBoolean("reset")) todoRows.clear()
                for (i in 0 until items.length()) {
                    val o = items.optJSONObject(i) ?: continue
                    if (o.optBoolean("deleted")) todoRows.remove(o.optString(KEY_ID)) else todoRows[o.optString(KEY_ID)] = o
                }
                todoRev = r.optLong("rev", todoRev)
                got = true
                more = r.optBoolean("more")
                if (more) publishTodos(alarms = false)
            }
            if (!got) return@withLock
            publishTodos(alarms = true)
            com.hengxin.aioa.ui.todo.TodoCache.save(context, todoRev, todoRows.values.toList())
        }
    }

    /** 把副本交给界面; alarms 为真时按全量重排本地闹钟 (到点提醒不靠长连), 没拉完的中间页不排。只在 todoLock 里调。 */
    private suspend fun publishTodos(alarms: Boolean) {
        val all = todoRows.values.mapNotNull(::todoRow)
        val byGroup = all.groupBy({ it.first }, { it.second })
        if (alarms) com.hengxin.aioa.link.TodoAlarms.sync(context, all.mapNotNull { com.hengxin.aioa.ui.todo.alarmPlan(it.second) })
        withContext(Dispatchers.Main) { for (ch in todoAsked) todos[ch] = if (ch == ALL_TODOS) all.map { it.second } else byGroup[ch].orEmpty() }
    }

    private fun line(role: String, text: String) = ChatLine(
        when (role) {
            ROLE_USER -> ChatRole.User
            ROLE_SYSTEM -> ChatRole.System
            else -> ChatRole.Agent
        },
        text,
    )

    private fun io(block: suspend () -> Unit) {
        scope.launch(Dispatchers.IO) { runCatching { block() } }
    }

    private fun url(vararg segments: String): HttpUrl? {
        val config = ConfigStore.load(context) ?: return null
        val b = runCatching { config.server.toHttpUrl().newBuilder() }.getOrNull() ?: return null
        segments.forEachIndexed { i, s -> if (i == 0) b.addPathSegments(s) else b.addPathSegment(s) }
        return b.build()
    }

    /** 写入用: 成功返回 null, 失败返回 (状态码, 服务端给的原因)。 */
    private fun callErr(url: HttpUrl?, method: String, body: JSONObject?): Pair<Int, String>? {
        val config = ConfigStore.load(context) ?: return 0 to "未配置服务端"
        val target = url ?: return 0 to "地址无效"
        val req = Request.Builder().url(target)
            .header("Authorization", "Bearer ${Auth.bearer(context, config)}")
            .method(method, body?.toString()?.toRequestBody(JSON_TYPE.toMediaType()))
            .build()
        return runCatching {
            Net.client(context).newCall(req).execute().use { res ->
                if (res.isSuccessful) null
                else res.code to (runCatching { JSONObject(res.body?.string().orEmpty()).optString("error") }.getOrNull()?.ifEmpty { null } ?: "HTTP ${res.code}")
            }
        }.getOrElse { 0 to (it.message ?: "网络错误") }
    }

    private fun call(url: HttpUrl?, method: String, body: JSONObject?): JSONObject? {
        val config = ConfigStore.load(context) ?: return null
        val target = url ?: return null
        val req = Request.Builder().url(target)
            .header("Authorization", "Bearer ${Auth.bearer(context, config)}")
            .method(method, body?.toString()?.toRequestBody(JSON_TYPE.toMediaType()))
            .build()
        Net.client(context).newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            return runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrNull()
        }
    }
}
