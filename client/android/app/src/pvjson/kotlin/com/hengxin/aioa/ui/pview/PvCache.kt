package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PvAction
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

// 插件界面秒开与乐观 (#2351 u4, 同 Web core/pview-cache.ts) 的纯逻辑: 存取经 PvStore 注入, 单测用内存表
// 切点 ui.pview.cache (入参: 账号, 插件, 界面, ctx; 结果: 先画哪份), core: 是本机缓存 + ETag 校对
// 切点 ui.pview.optimistic (入参: 动作与它的补丁; 结果: 点下先显示的界面), core: 是按 key 套补丁, 回包覆盖, 失败退回

private const val KEY_PREFIX = "pview"
private const val STATUS_NOT_MODIFIED = 304
private const val K_VIEW = "view"
private const val K_ETAG = "etag"
private const val K_AT = "at"
const val TXT_STALE = "没连上, 显示的是上次的内容"
const val TXT_UNDONE = "没写上, 已退回"

data class PvSlot(val view: PluginView? = null, val error: String? = null, val note: String? = null, val loading: Boolean = false, val retry: (() -> Unit)? = null)

data class PvCached(val view: JSONObject, val etag: String?, val at: Long)

interface PvStore {
    fun get(key: String): PvCached?
    fun put(key: String, v: PvCached)
}

data class PvFetched(val status: Int, val view: JSONObject?, val etag: String?, val error: String? = null)

enum class PvFrom { CACHE, NET, NONE }

data class PvFrame(val view: PluginView?, val from: PvFrom, val error: String?, val loading: Boolean)

private fun jsStr(s: String): String = buildString {
    append('"')
    for (ch in s) when {
        ch == '"' -> append("\\\"")
        ch == '\\' -> append("\\\\")
        ch < ' ' -> append("\\u%04x".format(ch.code))
        else -> append(ch)
    }
    append('"')
}

/** 缓存键: (账号, 插件, 界面, 插槽, ctx); ctx 按键名排序, 写法同 Web pviewKey。 */
fun pvCacheKey(uid: String, plugin: String, view: String, slot: String? = null, ctx: Map<String, String> = emptyMap()): String {
    val c = ctx.keys.sorted().joinToString(",", "[", "]") { "[${jsStr(it)},${jsStr(ctx.getValue(it))}]" }
    return "$KEY_PREFIX:$uid:$plugin/$view:${slot.orEmpty()}:$c"
}

/** 插槽查询 (?slot=&ctx=) 里的 ctx JSON 拆回键值。 */
fun pvCtxOf(raw: String?): Map<String, String> = raw?.let { s ->
    runCatching { JSONObject(s).let { o -> o.keys().asSequence().associateWith { o.optString(it) } } }.getOrNull()
} ?: emptyMap()

/** 磁盘上的缓存: 一个键一个文件 (文件名是键的摘要, 键里带账号), 先写临时文件再改名。 */
class PvDiskStore(private val dir: File) : PvStore {
    private fun fileOf(key: String): File {
        val hex = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(dir, "$hex.json")
    }

    override fun get(key: String): PvCached? {
        val f = fileOf(key)
        if (!f.isFile) return null
        val o = JSONObject(f.readText())
        val v = o.optJSONObject(K_VIEW) ?: return null
        return PvCached(v, if (o.isNull(K_ETAG)) null else o.optString(K_ETAG), o.optLong(K_AT))
    }

    override fun put(key: String, v: PvCached) {
        dir.mkdirs()
        val f = fileOf(key)
        val tmp = File(dir, f.name + ".tmp")
        tmp.writeText(JSONObject().put(K_VIEW, v.view).put(K_ETAG, v.etag ?: JSONObject.NULL).put(K_AT, v.at).toString())
        if (!tmp.renameTo(f)) {
            f.delete()
            tmp.renameTo(f)
        }
    }
}

/**
 * 进页: 先读缓存给第一帧 (有就画上次的), 再带 ETag 取新的; 304 留着缓存那份, 200 换上并存, 失败时有缓存就留着它并标离线。
 * emit 依次收到每一帧; store 为空 (没账号) 只走网络。在后台线程调。
 */
fun pvOpen(store: PvStore?, key: String, pull: (String?) -> PvFetched, emit: (PvFrame) -> Unit, now: () -> Long = System::currentTimeMillis) {
    val hit = store?.let { s -> runCatching { s.get(key) }.getOrNull() }
    val hv = hit?.let { runCatching { PvJson.view(it.view) }.getOrNull() }
    if (hv != null) emit(PvFrame(hv, PvFrom.CACHE, null, true))
    val r = runCatching { pull(hit?.etag?.takeIf { hv != null }) }
    val f = r.getOrNull()
    if (f != null && f.status == STATUS_NOT_MODIFIED && hv != null) return emit(PvFrame(hv, PvFrom.CACHE, null, false))
    val v = f?.view?.let { runCatching { PvJson.view(it) }.getOrNull() }
    if (f?.view != null && v != null) {
        emit(PvFrame(v, PvFrom.NET, null, false))
        runCatching { store?.put(key, PvCached(f.view, f.etag, now())) }
        return
    }
    val err = r.exceptionOrNull()?.message ?: f?.error ?: "界面没取到 (${f?.status})"
    emit(if (hv != null) PvFrame(hv, PvFrom.CACHE, "$TXT_STALE ($err)", false) else PvFrame(null, PvFrom.NONE, err, false))
}

/** 把一帧并进当前显示: 已有界面时缓存帧不盖它 (缓存只比它旧), 出错时留着手上的; 只有手上空着才用缓存。 */
fun pvMerge(s: PvSlot, f: PvFrame): PvSlot = when {
    f.from == PvFrom.NET -> s.copy(view = f.view, error = null, loading = false)
    s.view != null && s.view !== f.view -> s.copy(error = f.error, loading = f.loading && s.loading)
    else -> s.copy(view = f.view ?: s.view, error = f.error, loading = f.loading)
}

data class PvOptimistic(val shown: PluginView, val before: PluginView)

/** 点下先套补丁 (u0 契约 ViewAction.optimistic): 没写, 还没界面, 或有 key 对不上就不套 (照旧等回包)。 */
fun optimisticStart(cur: PluginView?, a: PvAction): PvOptimistic? {
    val src = cur?.src as? JSONObject ?: return null
    val ops = a.optimistic?.let { runCatching { JSONArray(it) }.getOrNull() }?.takeIf { it.length() > 0 } ?: return null
    val next = PvJson.patch(src, ops) ?: return null
    return PvOptimistic(PvJson.view(next), cur)
}

/** 失败退回: 界面还是乐观那份就换回原样; 期间被别的回包或重取换过, 原样已经旧了, 返回 null 交给调用方重取。 */
fun optimisticUndo(cur: PluginView?, o: PvOptimistic): PluginView? = if (cur === o.shown) o.before else null
