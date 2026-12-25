package com.hengxin.aioa.ui.pview

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.hxui.SectionTitle
import org.json.JSONArray

// 总览上的插件卡片 (#214 插槽 overview.card, 对照 Web overview/PluginCards.tsx): 插件默认不进总览,
// 用户在 "添加卡片" 里勾选了才显示; 挂载声明了 pin 的 (#1311, 如重点待办) 默认显示, 用户取消过才不显示;
// 勾选与取消过的挂载 id 记在本机偏好, 只用批量接口 only= 取要显示的那几张。

/** 勾选的卡片 (挂载 id) 的本机偏好: 存成 JSON 数组字符串, 与 Web localStorage "aioa.overview.cards" 同形。 */
object OverviewCardPrefs {
    private const val PREFS = "overview"
    private const val K_CARDS = "plugin_cards"
    private const val K_UNPINNED = "plugin_cards_off"

    fun decode(raw: String?): List<String> = runCatching {
        val a = JSONArray(raw ?: return emptyList())
        (0 until a.length()).mapNotNull { a.opt(it) as? String }.filter { it.isNotEmpty() }.distinct()
    }.getOrDefault(emptyList())

    fun encode(ids: List<String>): String = JSONArray(ids).toString()

    /** 勾上加到末尾, 取消就去掉; 重复勾选不重复记。 */
    fun flip(ids: List<String>, id: String, on: Boolean): List<String> = if (on) (ids - id) + id else ids - id

    /**
     * 要显示的卡片: 勾选过且挂载还在 (插件卸载或撤掉挂载后自然不显示), 保持勾选顺序; 再接声明了 pin 且用户没取消过的 (按挂载顺序)。
     */
    fun shown(pinned: List<String>, mounts: List<SlotMount>, unpinned: List<String> = emptyList()): List<String> =
        pinned.filter { id -> mounts.any { it.id == id } } + mounts.filter { it.pin && it.id !in pinned && it.id !in unpinned }.map { it.id }

    /** 取消一张 pin 卡片要记下 (否则下次又默认显示); 重新勾上就从取消记录里去掉。 */
    fun flipOff(unpinned: List<String>, m: SlotMount, on: Boolean): List<String> = if (on || !m.pin) unpinned - m.id else (unpinned - m.id) + m.id

    fun read(context: Context): List<String> = decode(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(K_CARDS, null))

    fun write(context: Context, ids: List<String>) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_CARDS, encode(ids)).apply()
    }

    fun readOff(context: Context): List<String> = decode(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(K_UNPINNED, null))

    fun writeOff(context: Context, ids: List<String>) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_UNPINNED, encode(ids)).apply()
    }
}

/** 总览 "插件卡片" 区: 没有任何 overview.card 挂载时整区不显示; 右上 "添加卡片" 打开底部抽屉勾选。 */
@Composable
fun OverviewPluginCards(views: PluginViews, modifier: Modifier = Modifier) {
    val mounts = rememberMounts(SLOT_OVERVIEW_CARD)
    if (mounts.isEmpty()) return
    val context = LocalContext.current.applicationContext
    var pinned by remember { mutableStateOf(OverviewCardPrefs.read(context)) }
    var off by remember { mutableStateOf(OverviewCardPrefs.readOff(context)) }
    var picking by remember { mutableStateOf(false) }
    val shown = OverviewCardPrefs.shown(pinned, mounts, off)
    // 用户没亲手勾的默认卡片, 界面空着就不画 (同原来的重点待办: 没有就不占位置)
    val quiet = remember(shown, pinned) { (shown - pinned.toSet()).toSet() }
    Column(modifier) {
        SectionTitle("插件卡片", shown.size, action = "添加卡片", onAction = { picking = true })
        if (shown.isNotEmpty()) PluginSlotBlocks(SLOT_OVERVIEW_CARD, views, only = shown, quiet = quiet)
    }
    if (picking) {
        val actions = mounts.map { m ->
            val on = m.id in shown
            SheetAction(m.icon ?: "puzzle", m.title, m.summary.orEmpty(), on = on) {
                pinned = OverviewCardPrefs.flip(pinned, m.id, !on).also { OverviewCardPrefs.write(context, it) }
                off = OverviewCardPrefs.flipOff(off, m, !on).also { OverviewCardPrefs.writeOff(context, it) }
            }
        }
        ActionSheet("插件提供的总览卡片", actions, { picking = false })
    }
}
