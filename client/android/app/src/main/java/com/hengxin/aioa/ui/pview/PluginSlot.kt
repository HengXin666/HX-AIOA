package com.hengxin.aioa.ui.pview

import com.hengxin.hxui.page
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.hxui.KitTone
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.settings.ContribCache
import com.hengxin.aioa.ui.settings.PluginClient
import com.hengxin.aioa.ui.settings.PluginEvents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// 插件界面插槽的宿主 (#214, protocol/src/v1/ui-slots.ts): 宿主画外框 (标题, 图标, 背景), 插件只给内容树。
// 挂载清单 (只有声明, 列入口 / 选卡片用) 走 plugin-contrib/mounts; 要画的界面走批量接口 plugin-slot/{slot} (plugin= / only= 让服务端只渲染要的)。
const val SLOT_APP_PAGE = "app.page"
const val SLOT_PLUGIN_DETAIL = "plugin.detail"
const val SLOT_OVERVIEW_CARD = "overview.card"
const val SLOT_HOST_DETAIL = "host.detail"
const val SLOT_REPO_DETAIL = "repo.detail"
const val SLOT_RES_DETAIL = "res.detail"
// 插件空间面板 (#209)
const val SLOT_SPACE_PANEL = "space.panel"
// 宿主原生页的插槽 (#1359, protocol HOST_PAGES): 资源子项, 插件空间整页, 插件空间页头动作
const val SLOT_RES_NAV = "res.nav"
const val SLOT_SPACE_PAGE = "space.page"
const val SLOT_SPACE_ACTION = "space.action"
// 插槽上下文键, 与 protocol SLOT_CTX_PATH / SLOT_CTX_HOST / SLOT_CTX_REPO 一致
const val SLOT_CTX_PATH = "path"
const val SLOT_CTX_HOST = "host"
const val SLOT_CTX_REPO = "repo"
// 挂载清单的扩展点, 与 protocol MOUNTS_POINT 一致
const val MOUNTS_POINT = "mounts"
// overview.card 的最小刷新间隔 (秒), 与协议 SLOTS["overview.card"].minPoll 一致
const val OVERVIEW_MIN_POLL_S = 60
private const val SEC_MS = 1000L
private const val K_ITEMS = "items"
private const val K_TITLE = "title"
private const val Q_PLUGIN = "plugin"
private const val Q_ONLY = "only"

/** 一项挂载: 插件 plugin 的界面 view 挂在插槽 slot; seed 是批量接口带回的界面, 取失败时给 error。 */
data class SlotMount(
    val id: String,
    val slot: String,
    val plugin: String,
    val view: String,
    val title: String,
    val icon: String? = null,
    val summary: String? = null,
    val order: Int = 0,
    val seed: PluginView? = null,
    val error: String? = null,
    // 宿主原生页 id (与 view 二选一, protocol HOST_PAGES)
    val host: String? = null,
    // overview.card 默认勾上 (#1311, protocol MountDecl.pin): 用户没取消过就显示
    val pin: Boolean = false,
    // app.page 只作别处的子页时为 false (#1738, protocol MountDecl.entry): 插件页面不列入口, 跳转照常
    val entry: Boolean = true,
)

object SlotJson {
    private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) optString(k).ifEmpty { null } else null

    private fun mount(m: JSONObject): SlotMount = SlotMount(
        m.optString("id"), m.optString("slot"), m.optString("plugin"), m.optString("view"), m.optString(K_TITLE).ifEmpty { m.optString("id") },
        m.str("icon"), m.str("summary"), m.optInt("order"),
        m.optJSONObject("view$")?.let { runCatching { PvJson.view(it) }.getOrNull() }, m.str("error"), m.str("host"), m.optBoolean("pin"), m.optBoolean("entry", true),
    )

    /** 批量接口 SlotReply 的 items (带界面); 服务端已排好序, 这里再按 order 稳定排一次。 */
    fun items(o: JSONObject): List<SlotMount> = mounts(o.optJSONArray(K_ITEMS) ?: JSONArray())

    /** 挂载清单 (plugin-contrib/mounts 的 items, 只有声明); 缺 id / 插槽 / 插件的丢掉。 */
    fun mounts(a: JSONArray): List<SlotMount> =
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map(::mount)
            .filter { it.id.isNotEmpty() && it.slot.isNotEmpty() && it.plugin.isNotEmpty() }
            .sortedWith(compareBy<SlotMount>({ it.order }, { it.id }))
}

/** 插件页面要列的 app.page 入口 (同协议 pageEntries): 去掉只作子页的。 */
fun pageEntries(pages: List<SlotMount>): List<SlotMount> = pages.filter { it.entry }

/** 某插槽的挂载声明, 按 order, id 排 (与 Web useMounts 一致)。 */
fun mountsIn(all: List<SlotMount>, slot: String): List<SlotMount> = all.filter { it.slot == slot }.sortedWith(compareBy<SlotMount>({ it.order }, { it.id }))

/** 挂载清单的本地缓存: 跟其它扩展点一起在 PluginContrib 里加载, 刷新, 清掉。 */
object PluginMounts {
    val cache = ContribCache(MOUNTS_POINT, emptyList<SlotMount>()) { SlotJson.mounts(it) }
}

/** 某插槽的挂载声明 (不取界面)。 */
@Composable
fun rememberMounts(slot: String): List<SlotMount> {
    val all by PluginMounts.cache.flow.collectAsState()
    return remember(all, slot) { mountsIn(all, slot) }
}

/** 插槽的 ?slot=&ctx= 查询参数 (单个界面经插槽打开); ctx 只在有值时带。 */
fun slotQuery(slot: String, ctx: Map<String, String> = emptyMap()): Map<String, String> = buildMap {
    put(Constants.QUERY_SLOT, slot)
    if (ctx.isNotEmpty()) put(Constants.QUERY_SLOT_CTX, JSONObject(ctx).toString())
}

/** 批量接口的查询参数: 端与构建号 + vf + ctx + plugin (只要这个插件的) + only (只要这几项挂载)。 */
fun slotBatchQuery(base: Map<String, String>, ctx: Map<String, String> = emptyMap(), plugin: String? = null, only: List<String>? = null): Map<String, String> = buildMap {
    putAll(base)
    // 本端画得了的新节点 (#2351), 宿主据它降级
    put(PvFeats.QUERY, PvFeats.query.second)
    if (ctx.isNotEmpty()) put(Constants.QUERY_SLOT_CTX, JSONObject(ctx).toString())
    plugin?.let { put(Q_PLUGIN, it) }
    only?.let { put(Q_ONLY, it.joinToString(",")) }
}

/**
 * 一层轮询的间隔 (秒): 挂载界面里写了 refresh.everySec 的取最小值, 不低于插槽下限 minPoll; 都没写就不轮询 (null)。
 * 卡片自己不再单独轮询, 批量接口重取时连界面一起带回。
 */
fun slotPollSec(items: List<SlotMount>, minPoll: Int): Int? =
    items.mapNotNull { it.seed?.everySec }.minOrNull()?.coerceAtLeast(minPoll)

/** 各插槽的界面 (按 插槽 + ctx + plugin + only 一份), 带 ETag: 没变的服务端回 304, 沿用上次。 */
object PluginSlots {
    val items = mutableStateMapOf<String, List<SlotMount>>()
    val errors = mutableStateMapOf<String, String>()
    private val etags = HashMap<String, String>()

    fun key(slot: String, ctx: Map<String, String> = emptyMap(), plugin: String? = null, only: List<String>? = null) =
        listOf(slot, if (ctx.isEmpty()) "" else JSONObject(ctx).toString(), plugin.orEmpty(), only?.joinToString(",") ?: "*").joinToString("\n")

    suspend fun load(context: Context, slot: String, ctx: Map<String, String> = emptyMap(), plugin: String? = null, only: List<String>? = null) {
        val k = key(slot, ctx, plugin, only)
        // 什么都没勾选就不必问服务端
        if (only != null && only.isEmpty()) {
            items[k] = emptyList()
            return
        }
        val q = slotBatchQuery(PluginClient.query(context), ctx, plugin, only)
        val head = etags[k]?.takeIf { k in items }?.let { mapOf(Api.HEADER_IF_NONE_MATCH to it) } ?: emptyMap()
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(Constants.PLUGIN_SLOT_API, slot), query = q, headers = head) }
        if (r.notModified) return
        val body = r.body
        if (body == null) {
            errors[k] = r.error ?: "取插槽失败"
            return
        }
        r.etag?.let { etags[k] = it }
        errors.remove(k)
        items[k] = SlotJson.items(body)
    }

    /** 退出登录或换服务端时丢掉, 免得沿用上一个账号的挂载。 */
    fun clear() {
        items.clear()
        errors.clear()
        etags.clear()
    }
}

/**
 * 取某插槽要画的界面: 页面可见时取一次, 插件变了 (plugin_update) 重取;
 * minPoll > 0 时按 [slotPollSec] 的间隔重取 (只这一层轮询), 不在前台就停。
 */
@Composable
fun rememberSlot(slot: String, ctx: Map<String, String> = emptyMap(), plugin: String? = null, only: List<String>? = null, minPoll: Int = 0): List<SlotMount> {
    val context = LocalContext.current.applicationContext
    val visible = rememberPageVisible()
    val rev by PluginEvents.rev.collectAsState()
    val k = PluginSlots.key(slot, ctx, plugin, only)
    LaunchedEffect(k, visible, rev) {
        if (!visible) return@LaunchedEffect
        while (true) {
            PluginSlots.load(context, slot, ctx, plugin, only)
            if (minPoll <= 0) break
            val every = slotPollSec(PluginSlots.items[k].orEmpty(), minPoll) ?: break
            delay(every * SEC_MS)
        }
    }
    return PluginSlots.items[k].orEmpty()
}

/** 没有共享的界面状态时 (如插件详情页单独打开) 就地建一份。 */
@Composable
fun rememberViews(views: PluginViews?): PluginViews {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    return views ?: remember { PluginViews(context, scope) }
}

/** poll 为假时界面自己不轮询 (由批量接口那一层带回新界面)。 */
@Composable
private fun MountBody(views: PluginViews, m: SlotMount, ctx: Map<String, String>, poll: Boolean = true) {
    m.error?.let { return KitNotice(it, KitTone.Danger, title = "界面加载失败") }
    PluginViewItem(views, m.plugin, m.view, slotQuery(m.slot, ctx), m.seed, poll = poll)
}

/** 深链 / 通知要打开的插件页面: 插件 (可空, 只按挂载 id 找), 挂载 id, 子路径 (ctx.path, 默认空)。 */
data class PluginPageRoute(val plugin: String?, val mount: String, val path: String = "")

/**
 * 从深链或通知打开 app.page 子页的入口: [open] 记下目标, 插件页 (我的 → 插件) 显示时接走并打开;
 * 切到插件页由调用方负责。路由写法与 Web 一致: plugins/<插件>/<挂载>[/<子路径>]。
 */
object PluginPageNav {
    private val _pending = MutableStateFlow<PluginPageRoute?>(null)
    val pending: StateFlow<PluginPageRoute?> = _pending

    fun open(mount: String, path: String = "", plugin: String? = null) {
        _pending.value = PluginPageRoute(plugin, mount, path.trim('/'))
    }

    /** 深链路由 "plugins/<插件>/<挂载>/<子路径...>" (前导 # 与 / 可有可无); 认不出返回 null。 */
    fun parse(route: String): PluginPageRoute? {
        val parts = route.trimStart('#', '/').split('/').filter { it.isNotEmpty() }
        if (parts.size < 3 || parts[0] != "plugins") return null
        return PluginPageRoute(parts[1], parts[2], parts.drop(3).joinToString("/"))
    }

    fun take(): PluginPageRoute? = _pending.getAndUpdate { null }
}

/** 在挂载清单里找路由指向的那一项。 */
fun findPage(pages: List<SlotMount>, r: PluginPageRoute): SlotMount? = pages.firstOrNull { it.id == r.mount && (r.plugin == null || it.plugin == r.plugin) }

/** app.page 子页的上下文: 子路径非空才带 ctx.path (与 Web PluginPage 一致)。 */
fun pageCtx(path: String): Map<String, String> = if (path.isEmpty()) emptyMap() else mapOf(SLOT_CTX_PATH to path)

/**
 * app.page 子页: KitPage (标题 = 挂载 title, 图标 = icon, 没给图标是品牌字标, 页头背景) 包插件界面;
 * 只取这一个界面 (plugin-view?slot=app.page&ctx={path}), 先画本机上一份, 可下拉刷新; 返回由调用方的 BackHandler 管。
 */
@Composable
fun PluginSlotPage(m: SlotMount, views: PluginViews, onBack: () -> Unit, path: String = "") {
    PvRefreshBox(views) {
        KitPage(m.title, Modifier.fillMaxSize().background(Aioa.colors.page).imePadding(), subtitle = m.summary, icon = m.icon, onBack = onBack) {
            MountBody(views, m.copy(seed = null, error = null), pageCtx(path))
        }
    }
}

/** plugin.detail: 插件详情页选项下方, 本插件每个挂载一段 KitFold; 批量接口带 plugin= 只取这个插件的。 */
@Composable
fun PluginDetailSlot(plugin: String, views: PluginViews) {
    val list = rememberSlot(SLOT_PLUGIN_DETAIL, plugin = plugin).filter { it.plugin == plugin }
    list.forEach { m -> KitFold(m.title, m.summary) { MountBody(views, m, emptyMap()) } }
}

/** 界面只有空列表 (或空状态) 时算空: 默认显示的卡片 (重点待办这类, #1311) 空着就不占位置。 */
fun pvEmpty(v: PluginView): Boolean = v.nodes.isNotEmpty() && v.nodes.all { n -> n is PvNode.Empty || (n is PvNode.Rows && n.rows.isEmpty()) }

/**
 * 区块外框的插槽 (overview.card, host.detail): 每个挂载一张 KitBlock。only 非空时只取这几项挂载 (总览勾选的卡片), plugin 给了只取这个插件的;
 * 只有批量接口这一层轮询 (overview.card 不低于 60 秒, 不在前台不轮询), 卡片自己不再轮询; more 是外框右上的入口 (如铃铛里的 GitHub 今天去 GitHub 页, #1361), 宿主给;
 * quiet 里的挂载 (用户没亲手勾的默认卡片) 界面为空时整张不画。
 */
@Composable
fun PluginSlotBlocks(slot: String, views: PluginViews, ctx: Map<String, String> = emptyMap(), only: List<String>? = null, plugin: String? = null, modifier: Modifier = Modifier, more: Pair<String, () -> Unit>? = null, quiet: Set<String> = emptySet()) {
    val minPoll = if (slot == SLOT_OVERVIEW_CARD) OVERVIEW_MIN_POLL_S else 1
    val list = rememberSlot(slot, ctx, plugin = plugin, only = only, minPoll = minPoll).filter { m ->
        (plugin == null || m.plugin == plugin) && !(m.id in quiet && (views.slots[views.key(m.plugin, m.view, slotQuery(m.slot, ctx))]?.view ?: m.seed)?.let(::pvEmpty) == true)
    }
    if (list.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        list.forEach { m -> KitBlock(m.title, icon = m.icon, action = more?.first.orEmpty(), onAction = more?.second ?: {}) { MountBody(views, m, ctx, poll = false) } }
    }
}
