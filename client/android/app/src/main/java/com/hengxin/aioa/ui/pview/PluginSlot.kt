package com.hengxin.aioa.ui.pview

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.ui.settings.PluginClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 插件界面插槽的宿主 (#214, protocol/src/v1/ui-slots.ts): 宿主画外框 (标题, 图标, 背景), 插件只给内容树
const val SLOT_APP_PAGE = "app.page"
const val SLOT_PLUGIN_DETAIL = "plugin.detail"
const val SLOT_OVERVIEW_CARD = "overview.card"
const val SLOT_HOST_DETAIL = "host.detail"
// overview.card 的最小刷新间隔 (秒), 与协议 SLOTS["overview.card"].minPoll 一致
private const val OVERVIEW_MIN_POLL_S = 60
private const val SEC_MS = 1000L
private const val K_ITEMS = "items"
private const val K_TITLE = "title"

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
)

object SlotJson {
    private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) optString(k).ifEmpty { null } else null

    fun items(o: JSONObject): List<SlotMount> {
        val a = o.optJSONArray(K_ITEMS) ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { m ->
            SlotMount(
                m.optString("id"), m.optString("slot"), m.optString("plugin"), m.optString("view"), m.optString(K_TITLE),
                m.str("icon"), m.str("summary"), m.optInt("order"),
                m.optJSONObject("view$")?.let { runCatching { PvJson.view(it) }.getOrNull() }, m.str("error"),
            )
        }.sortedBy { it.order }
    }
}

/** 插槽的 ?slot=&ctx= 查询参数; ctx 只在有值时带。 */
fun slotQuery(slot: String, ctx: Map<String, String> = emptyMap()): Map<String, String> = buildMap {
    put(Constants.QUERY_SLOT, slot)
    if (ctx.isNotEmpty()) put(Constants.QUERY_SLOT_CTX, JSONObject(ctx).toString())
}

/** 各插槽的挂载 (按 插槽 + ctx 一份), 带 ETag: 没变的服务端回 304, 沿用上次。 */
object PluginSlots {
    val items = mutableStateMapOf<String, List<SlotMount>>()
    val errors = mutableStateMapOf<String, String>()
    private val etags = HashMap<String, String>()

    fun key(slot: String, ctx: Map<String, String>) = if (ctx.isEmpty()) slot else "$slot\n${JSONObject(ctx)}"

    suspend fun load(context: Context, slot: String, ctx: Map<String, String> = emptyMap()) {
        val k = key(slot, ctx)
        val q = PluginClient.query(context) + (if (ctx.isEmpty()) emptyMap() else mapOf(Constants.QUERY_SLOT_CTX to JSONObject(ctx).toString()))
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

/** 取某插槽的挂载: 页面可见时取一次; everySec > 0 时按间隔重取 (不可见就停)。 */
@Composable
fun rememberSlot(slot: String, ctx: Map<String, String> = emptyMap(), everySec: Int = 0): List<SlotMount> {
    val context = LocalContext.current.applicationContext
    val visible = rememberPageVisible()
    LaunchedEffect(slot, ctx, visible) {
        if (!visible) return@LaunchedEffect
        while (true) {
            PluginSlots.load(context, slot, ctx)
            if (everySec <= 0) break
            delay(everySec * SEC_MS)
        }
    }
    return PluginSlots.items[PluginSlots.key(slot, ctx)].orEmpty()
}

/** 没有共享的界面状态时 (如插件详情页单独打开) 就地建一份。 */
@Composable
fun rememberViews(views: PluginViews?): PluginViews {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    return views ?: remember { PluginViews(context, scope) }
}

@Composable
private fun MountBody(views: PluginViews, m: SlotMount, ctx: Map<String, String>, minPoll: Int = 0) {
    m.error?.let { return KitNotice(it, KitTone.Danger, title = "界面加载失败") }
    PluginViewItem(views, m.plugin, m.view, slotQuery(m.slot, ctx), m.seed, minPoll)
}

/** app.page 子页: KitPage (标题 = 挂载 title, 图标 = icon, 页头背景) 包插件界面; 返回由调用方的 BackHandler 管。 */
@Composable
fun PluginSlotPage(m: SlotMount, views: PluginViews, onBack: () -> Unit, ctx: Map<String, String> = emptyMap()) {
    KitPage(m.title, Modifier.fillMaxSize().background(Aioa.colors.background).imePadding(), subtitle = m.summary, icon = m.icon, onBack = onBack) { MountBody(views, m, ctx) }
}

/** plugin.detail: 插件详情页选项下方, 本插件每个挂载一段 KitFold。 */
@Composable
fun PluginDetailSlot(plugin: String, views: PluginViews) {
    val list = rememberSlot(SLOT_PLUGIN_DETAIL).filter { it.plugin == plugin }
    list.forEach { m -> KitFold(m.title, m.summary) { MountBody(views, m, emptyMap()) } }
}

/**
 * 区块外框的插槽 (overview.card, host.detail): 每个挂载一张 KitBlock。
 * overview.card 默认不显示, 入口 ("添加卡片") 还没接 (见 client/android/AGENTS.md); host.detail 等主机详情页有了再挂。
 */
@Composable
fun PluginSlotBlocks(slot: String, views: PluginViews, ctx: Map<String, String> = emptyMap(), modifier: Modifier = Modifier) {
    val poll = if (slot == SLOT_OVERVIEW_CARD) OVERVIEW_MIN_POLL_S else 0
    val list = rememberSlot(slot, ctx, poll)
    if (list.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        list.forEach { m -> KitBlock(m.title, icon = m.icon) { MountBody(views, m, ctx, poll) } }
    }
}
