package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.ui.clipWrite
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.Constants
import com.hengxin.hxui.CardState
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PluginViewBody
import com.hengxin.aioa.kit.PvAction
import com.hengxin.aioa.kit.PvHost
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.Text
import com.hengxin.aioa.data.Me
import java.io.File
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 数据变化后等一下再重取: 采集一轮会连着写好几个集合
private const val DATA_DEBOUNCE_MS = 600L
private const val SEC_MS = 1000L
// 站内地址前缀, 与协议 VIEW_IN_APP 一致
const val VIEW_IN_APP = "#/"
// 没缓存时整页骨架行数 (同 Web PAGE_SKELETON_ROWS)
private const val PAGE_SKELETON_ROWS = 6
private const val CACHE_DIR = "pview"
private val LOCAL_FMT = mapOf("clock" to "HH:mm:ss", "date" to "M-d", "datetime" to "M-d HH:mm")


/**
 * 插件界面 (#209) 的数据: 每个 (插件, 界面) 一份; 界面写了 refresh.data 就在本插件数据变化 (pdata_sync) 后重取;
 * 动作回包的界面直接换上 (没写 refresh 的编辑表单不会被刷新冲掉)。
 */
class PluginViews(private val context: Context, private val scope: CoroutineScope) {
    val slots = mutableStateMapOf<String, PvSlot>()
    private val pending = HashMap<String, Job>()
    // 经插槽打开的界面要带 ?slot=&ctx= (#214), 同一界面在不同插槽 / 上下文各记一份
    private val queries = HashMap<String, Map<String, String>>()
    // 上一份界面存磁盘 (#2351 u4), 键带账号; 退出登录时随 PluginContrib.clear 整个删掉
    private val disk = PvDiskStore(File(context.filesDir, CACHE_DIR))
    // 正画在屏上的界面 (下拉刷新只重取这些), 同一界面可能画在几处
    private val shown = HashMap<String, Int>()

    private fun cacheKey(plugin: String, view: String, q: Map<String, String>): String? =
        Me.uid?.takeIf { it.isNotEmpty() }?.let { pvCacheKey(it, plugin, view, q[Constants.QUERY_SLOT], pvCtxOf(q[Constants.QUERY_SLOT_CTX])) }

    // 网络来的界面才存; 乐观那份不存, 等回包
    private fun keep(plugin: String, view: String, q: Map<String, String>, v: PluginView?) {
        val ck = cacheKey(plugin, view, q) ?: return
        val src = v?.src as? JSONObject ?: return
        scope.launch(Dispatchers.IO) { runCatching { disk.put(ck, PvCached(src, null, System.currentTimeMillis())) } }
    }

    fun key(plugin: String, view: String, q: Map<String, String> = emptyMap()) =
        if (q.isEmpty()) "$plugin\n$view" else "$plugin\n$view\n${q[Constants.QUERY_SLOT].orEmpty()}\n${q[Constants.QUERY_SLOT_CTX].orEmpty()}"
    private fun parts(key: String) = key.split("\n").let { it[0] to it[1] }

    // 每个界面上次换上的批量接口界面: 批量接口重取带回新界面才换, 同一份不重复换 (免得冲掉动作回包)
    private val seeds = HashMap<String, PluginView>()

    /** seed: 插槽批量接口已带回的界面, 有就直接用, 不再单独取一次; 批量接口重取带回新的就换上。 */
    fun ensure(plugin: String, view: String, q: Map<String, String> = emptyMap(), seed: PluginView? = null) {
        val k = key(plugin, view, q)
        queries[k] = q
        if (seed != null) {
            if (seeds[k] === seed && k in slots) return
            seeds[k] = seed
            slots[k] = (slots[k] ?: PvSlot()).copy(view = seed, error = null, loading = false)
            keep(plugin, view, q, seed)
            return
        }
        if (k in slots) return
        load(plugin, view, q)
    }

    /** 先画磁盘上的上一份, 再带 ETag 校对 (ui.pview.cache 的 core:); done 在最后一帧并进后调。 */
    fun load(plugin: String, view: String, q: Map<String, String> = emptyMap(), done: (() -> Unit)? = null) {
        val k = key(plugin, view, q)
        if (slots[k]?.view == null) slots[k] = (slots[k] ?: PvSlot()).copy(loading = true)
        val ck = cacheKey(plugin, view, q)
        scope.launch(Dispatchers.IO) {
            pvOpen(ck?.let { disk }, ck.orEmpty(), { etag ->
                val head = etag?.let { mapOf(Api.HEADER_IF_NONE_MATCH to it) } ?: emptyMap()
                val r = Api.call(context, "GET", listOf(Constants.PLUGIN_VIEW_API, plugin, view), query = PvFeats.with(q), headers = head)
                PvFetched(r.code, r.body?.takeIf { !r.notModified }, r.etag, r.error ?: if (r.body != null && !r.notModified) "界面解析失败" else null)
            }, { f -> scope.launch(Dispatchers.Main) { slots[k] = pvMerge(slots[k] ?: PvSlot(), f) } })
            withContext(Dispatchers.Main) { done?.invoke() }
        }
    }

    fun show(k: String) { shown[k] = (shown[k] ?: 0) + 1 }

    fun hide(k: String) { shown[k]?.let { if (it <= 1) shown.remove(k) else shown[k] = it - 1 } }

    /** 下拉刷新: 重取正画在屏上的界面, 全部回来后调 done。 */
    fun refreshShown(done: () -> Unit) {
        val keys = shown.keys.toList()
        if (keys.isEmpty()) return done()
        var left = keys.size
        keys.forEach { k -> parts(k).let { (p, v) -> load(p, v, queries[k].orEmpty()) { if (--left == 0) done() } } }
    }

    /** go: 回包带了去向 (#1311, 协议 ViewReply.go) 时交给它, 宿主照点链接那样打开。 */
    fun act(plugin: String, view: String, a: PvAction, form: Map<String, Any>?, q: Map<String, String> = emptyMap(), go: (String) -> Unit = {}, done: (Boolean) -> Unit) {
        val k = key(plugin, view, q)
        // 点下先套 optimistic 补丁 (ui.pview.optimistic 的 core:), 回包覆盖, 失败退回并给重试
        val o = optimisticStart(slots[k]?.view, a)
        if (o != null) slots[k] = (slots[k] ?: PvSlot()).copy(view = o.shown)
        scope.launch(Dispatchers.IO) {
            val r = Api.call(context, "POST", listOf(Constants.PLUGIN_VIEW_API, plugin, view), PvJson.actBody(a, form), PvFeats.with(q) + (Constants.QUERY_VIEW_PATCH to Constants.VIEW_PATCH_ON))
            val v = r.body?.optJSONObject("view")?.let { runCatching { PvJson.view(it) }.getOrNull() }
            val ops = r.body?.optJSONArray("patch")?.takeIf { v == null && it.length() > 0 }
            withContext(Dispatchers.Main) {
                // 动作回了 copy (如连接提示): 放进剪贴板, 提示照常显示 (#216)
                r.body?.optString("copy")?.ifEmpty { null }?.let { text ->
                    clipWrite(context, text)
                }
                val cur = slots[k] ?: PvSlot()
                if (o != null && r.error != null) {
                    val back = optimisticUndo(cur.view, o)
                    slots[k] = cur.copy(view = back ?: cur.view, note = "$TXT_UNDONE: ${r.error}", retry = { act(plugin, view, a, form, q, go, done) })
                    if (back == null) load(plugin, view, q)
                    done(false)
                    return@withContext
                }
                // patch (协议 ViewReply.patch): 只换同 key 的节点, 界面不重载, 滚动与展开都留着; 换不上 (找不到 key, 没有来源) 退回重取
                val patched = ops?.let { o -> (cur.view?.src as? JSONObject)?.let { runCatching { PvJson.patch(it, o)?.let(PvJson::view) }.getOrNull() } }
                slots[k] = cur.copy(view = v ?: patched ?: cur.view, note = r.error ?: r.body?.optString("toast")?.ifEmpty { null }, retry = null)
                if (r.error == null) keep(plugin, view, q, v ?: patched ?: cur.view?.takeIf { o != null })
                if (ops != null && patched == null) load(plugin, view, q)
                done(r.error == null)
                r.body?.optString("go")?.ifEmpty { null }?.let(go)
            }
        }
    }

    fun onFrame(frame: ServerFrame): Boolean {
        // 带 owner 的是别人共享给我的那份变了 (#204): 共享来的界面 (如共享给我的待办, #1362) 同样要重取
        if (frame !is ServerFrame.PDataSync) return false
        for (k in slots.keys.toList()) {
            val (plugin, view) = parts(k)
            if (plugin != frame.plugin || slots[k]?.view?.refreshData != true) continue
            pending[k]?.cancel()
            pending[k] = scope.launch { delay(DATA_DEBOUNCE_MS); load(plugin, view, queries[k].orEmpty()) }
        }
        return false
    }

    /** 重连后补取 (断线期间的 pdata_sync 收不到)。 */
    fun onOnline() = slots.keys.toList().forEach { k -> parts(k).let { (p, v) -> load(p, v, queries[k].orEmpty()) } }

    companion object {
        /** 退出登录或换服务端时删掉本机存的界面 (同 Web 整库清掉)。 */
        fun clearDisk(context: Context) {
            runCatching { File(context.filesDir, CACHE_DIR).deleteRecursively() }
        }
    }

    fun dismiss(plugin: String, view: String, q: Map<String, String> = emptyMap()) {
        val k = key(plugin, view, q)
        slots[k]?.let { slots[k] = it.copy(note = null, retry = null) }
    }
}

/** 页面在前台 (至少 STARTED) 才算可见; 退到后台就停轮询。 */
@Composable
fun rememberPageVisible(): Boolean {
    val owner = LocalLifecycleOwner.current
    var on by remember { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, _ -> on = owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    return on
}

/**
 * 插件界面里的站内地址 (#1361, 协议 VIEW_IN_APP "#/"): 所在页面给处理器, 认得的 (如 GitHub 页的仓库详情, 选择仓库) 就地切子页, 返回真;
 * 认不得的交给 [NavRouter] (插件页, 会话这类全局去向), 都不认就丢掉, 不开浏览器。
 */
val LocalViewLinks = staticCompositionLocalOf<(String) -> Boolean> { { false } }

/** 动作回包的去向 (#1311, 同 Web core/pview.ts onGo): 认得的宿主 (如待办详情就地开抽屉) 先拿, 返回真就不再按链接打开。 */
object ViewGo {
    private val hooks = LinkedHashSet<(String) -> Boolean>()

    /** 登记一个处理器, 返回注销函数。只在界面线程调用。 */
    fun on(f: (String) -> Boolean): () -> Unit {
        hooks.add(f)
        return { hooks.remove(f) }
    }

    fun take(url: String): Boolean = hooks.toList().any { it(url) }
}

/** 一个插件界面的宿主回调: 动作回到这个界面 (带插槽查询), 链接与动作回的去向照点链接打开。 */
@Composable
fun rememberPvHost(views: PluginViews, plugin: String, view: String, query: Map<String, String>): PvHost {
    val context = LocalContext.current
    val links = LocalViewLinks.current
    return remember(plugin, view, query, links) {
        object : PvHost {
            override fun now() = System.currentTimeMillis()
            override fun local(ts: Long, fmt: String): String = SimpleDateFormat(LOCAL_FMT[fmt] ?: LOCAL_FMT.getValue("datetime"), Locale.ROOT).format(Date(ts))
            override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) =
                views.act(plugin, view, action, form, query, { url -> if (!ViewGo.take(url)) open(url) }, done)
            override fun open(url: String) {
                if (!url.startsWith(VIEW_IN_APP)) Browser.open(context, url)
                else if (!links(url)) NavCodec.parseHref(url)?.let { NavRouter.open(it) }
            }
        }
    }
}

/**
 * 插件界面: 取界面, 交给共享组件库通用渲染 (Kit 件); 链接交给系统 (装了商城 App 的直接打开)。
 * query 是插槽打开时的 ?slot=&ctx= (动作同样带上), seed 是插槽批量接口带回的界面, minPoll 是插槽的最小刷新间隔 (秒);
 * poll 为假时不按 refresh.everySec 自己轮询 (插槽区块由批量接口那一层统一重取)。
 */
@Composable
fun PluginViewItem(views: PluginViews, plugin: String, view: String, query: Map<String, String> = emptyMap(), seed: PluginView? = null, minPoll: Int = 0, poll: Boolean = true) {
    LaunchedEffect(plugin, view, query, seed) { views.ensure(plugin, view, query, seed) }
    val k = views.key(plugin, view, query)
    DisposableEffect(k) {
        views.show(k)
        onDispose { views.hide(k) }
    }
    val slot = views.slots[k]
    val every = if (poll) slot?.view?.everySec?.coerceAtLeast(minPoll) else null
    val visible = rememberPageVisible()
    if (every != null && visible) LaunchedEffect(plugin, view, query, every) { while (true) { delay(every * SEC_MS); views.load(plugin, view, query) } }
    val host = rememberPvHost(views, plugin, view, query)
    val err = slot?.error
    if (slot?.view == null && err == null && query[Constants.QUERY_SLOT] == SLOT_APP_PAGE) return KitLoading(rows = PAGE_SKELETON_ROWS)
    val v = slot?.view ?: return StateBody(err?.let { CardState.Error(it) } ?: CardState.Loading, onRetry = { views.load(plugin, view, query) }) {}
    // 断网时淡色一行 (同 Web), 别的错误照旧醒目
    if (err != null) Text(err, if (err.startsWith(TXT_STALE)) Aioa.colors.textSecondary else Aioa.colors.danger, 12)
    slot.note?.let { note ->
        val again = slot.retry
        com.hengxin.aioa.ui.ErrorNote(note, onRetry = again?.let { { views.dismiss(plugin, view, query); it() } }, onDismiss = { views.dismiss(plugin, view, query) })
    }
    PluginViewBody(v, host)
}
