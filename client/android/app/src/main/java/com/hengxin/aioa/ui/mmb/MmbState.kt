package com.hengxin.aioa.ui.mmb

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val KEY_ID = "id"
private const val KEY_VER = "ver"
private const val KEY_BODY = "body"
private const val HTTP_CONFLICT = 409
private const val HTTP_MISSING = 404
private const val CHANGE_DISABLED = "disabled"
private const val CHANGE_REVOKED = "revoked"
private const val TRIES = 2
private val COLLS = listOf(Constants.MMB_WATCH, Constants.MMB_SNAP, Constants.MMB_RUN)

/**
 * 慢慢买比价看板的数据: 本账号插件数据 hengxin666.mmb 的 watch / snap / run 三个集合。
 * 组件第一次显示时全量拉一次, 之后收到 pdata_sync 按集合的 rev 增量拉; 写监控项带 ver, 冲突时重拉再试一次。
 */
class MmbState(private val context: Context, private val scope: CoroutineScope) {
    var watches by mutableStateOf<List<MmbWatch>>(emptyList())
        private set
    var snaps by mutableStateOf<Map<String, MmbSnap>>(emptyMap())
        private set
    var run by mutableStateOf<MmbRun?>(null)
        private set
    var loaded by mutableStateOf(false)
        private set
    /** 拉取失败的原因 (插件没启用, 断网); 非空时看板显示错误态。 */
    var error by mutableStateOf<String?>(null)
        private set
    /** 写入失败的提示, 看板顶上显示, 点 x 关掉。 */
    var note by mutableStateOf<String?>(null)

    // 每个集合的行原文 (id, ver, body) 与已拉到的 rev; 只在 lock 里改
    private val rows = COLLS.associateWith { HashMap<String, JSONObject>() }
    private val revs = HashMap<String, Long>()
    private val lock = Mutex()
    private var asked = false

    /** 组件显示时调用: 第一次才拉。 */
    fun ensure() {
        if (asked) return
        asked = true
        pull(COLLS)
    }

    fun retry() = pull(COLLS)

    fun rows(): List<MmbRow> = watches.map { MmbRow(it, snaps[it.id]) }

    fun onFrame(frame: ServerFrame): Boolean {
        if (frame !is ServerFrame.PDataSync || frame.plugin != Constants.MMB_PLUGIN) return false
        if (asked) pull(if (frame.coll in COLLS) listOf(frame.coll) else COLLS)
        return true
    }

    /** 重连后补拉 (断线期间的 pdata_sync 收不到)。 */
    fun onOnline() {
        if (asked) pull(COLLS)
    }

    /** 插件停用或撤销: 清掉本地副本; 重新启用就补拉。 */
    fun onPlugin(id: String, change: String) {
        if (id != Constants.MMB_PLUGIN) return
        if (change == CHANGE_DISABLED || change == CHANGE_REVOKED) io {
            lock.withLock {
                rows.values.forEach { it.clear() }
                revs.clear()
            }
            publish()
        } else if (asked) pull(COLLS)
    }

    /** 新建 (ver 0, on = true, created = 现在) 或整条编辑 (在读到的 body 上改表单字段)。 */
    fun save(w: MmbWatch, fresh: Boolean) {
        val now = System.currentTimeMillis()
        val next = if (fresh) w.copy(id = Mmb.newId(now), on = true, created = now) else w
        watches = if (fresh) watches + next else watches.map { if (it.id == next.id) next else it }
        write(next.id, fresh) { MmbJson.into(it, next) }
    }

    fun setOn(w: MmbWatch, on: Boolean) {
        watches = watches.map { if (it.id == w.id) it.copy(on = on) else it }
        write(w.id, false) { it.put("on", on) }
    }

    /** 删除写墓碑; 它的结果行也一并删掉, 免得孤儿行占额度。 */
    fun delete(w: MmbWatch) {
        watches = watches.filter { it.id != w.id }
        io {
            for (i in 0 until TRIES) {
                val ver = lock.withLock { rows.getValue(Constants.MMB_WATCH)[w.id] }?.optInt(KEY_VER) ?: break
                val r = Api.call(context, "DELETE", seg(Constants.MMB_WATCH, w.id), query = mapOf(KEY_VER to ver.toString()))
                if (r.error == null) break
                if (r.code != HTTP_CONFLICT) { say("没删掉: ${r.error}"); break }
                fetch(listOf(Constants.MMB_WATCH))
            }
            lock.withLock { rows.getValue(Constants.MMB_SNAP)[w.id] }?.optInt(KEY_VER)?.let { ver ->
                Api.call(context, "DELETE", seg(Constants.MMB_SNAP, w.id), query = mapOf(KEY_VER to ver.toString()))
            }
            fetch(listOf(Constants.MMB_WATCH, Constants.MMB_SNAP))
        }
    }

    private fun write(id: String, fresh: Boolean, edit: (JSONObject) -> Unit) = io {
        for (i in 0 until TRIES) {
            val cur = if (fresh && i == 0) null else lock.withLock { rows.getValue(Constants.MMB_WATCH)[id] }
            if (!fresh && cur == null) { say("监控项已被删掉"); break }
            val body = JSONObject(cur?.optJSONObject(KEY_BODY)?.toString() ?: "{}").also(edit)
            val put = JSONObject().put(KEY_VER, cur?.optInt(KEY_VER) ?: 0).put(KEY_BODY, body)
            val r = Api.call(context, "PUT", seg(Constants.MMB_WATCH, id), put)
            if (r.error == null) break
            // 版本冲突: 以服务端为准重拉, 在新版本上再改一次
            if (r.code != HTTP_CONFLICT || i == TRIES - 1) { say("监控项没保存: ${r.error}"); break }
            fetch(listOf(Constants.MMB_WATCH))
        }
        fetch(listOf(Constants.MMB_WATCH))
    }

    private fun pull(colls: List<String>) = io { fetch(colls) }

    private suspend fun fetch(colls: List<String>) {
        var failed: String? = null
        lock.withLock {
            for (coll in colls) {
                var more = true
                while (more) {
                    val since = revs[coll] ?: 0L
                    val r = Api.call(context, "GET", seg(coll), query = mapOf(Constants.QUERY_SINCE to since.toString()))
                    val body = r.body
                    if (body == null) {
                        failed = if (r.code == HTTP_MISSING) "慢慢买插件没启用, 去 设置 > 插件 里启用" else r.error
                        break
                    }
                    val map = rows.getValue(coll)
                    if (body.optBoolean("reset")) map.clear()
                    val items = body.optJSONArray("items")
                    for (k in 0 until (items?.length() ?: 0)) {
                        val o = items?.optJSONObject(k) ?: continue
                        if (o.optBoolean("deleted")) map.remove(o.optString(KEY_ID)) else map[o.optString(KEY_ID)] = o
                    }
                    revs[coll] = body.optLong("rev", since)
                    more = body.optBoolean("more")
                }
            }
        }
        publish(failed)
    }

    private suspend fun publish(failed: String? = null) {
        val (w, s, r) = lock.withLock {
            Triple(
                rows.getValue(Constants.MMB_WATCH).map { (id, o) -> MmbJson.watch(id, o.optJSONObject(KEY_BODY) ?: JSONObject()) },
                rows.getValue(Constants.MMB_SNAP).mapNotNull { (id, o) -> o.optJSONObject(KEY_BODY)?.let { id to MmbJson.snap(it) } }.toMap(),
                rows.getValue(Constants.MMB_RUN)[Constants.MMB_RUN_ID]?.optJSONObject(KEY_BODY)?.let(MmbJson::run),
            )
        }
        withContext(Dispatchers.Main) {
            watches = w
            snaps = s
            run = r
            // 已经有数据时拉取失败只提示, 继续显示手上的
            if (failed != null && loaded) note = failed else error = failed
            if (failed == null) loaded = true
        }
    }

    private suspend fun say(text: String) = withContext(Dispatchers.Main) { note = text }

    private fun seg(coll: String, id: String? = null) = listOfNotNull(Constants.PDATA_API, Constants.MMB_PLUGIN, coll, id)

    private fun io(block: suspend () -> Unit) {
        scope.launch(Dispatchers.IO) { runCatching { block() } }
    }
}
