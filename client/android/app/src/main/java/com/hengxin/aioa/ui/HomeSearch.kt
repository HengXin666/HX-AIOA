package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.kit.DialogBackdrop
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.chat.SenderAvatar
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.groupinfo.SearchBox
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import com.hengxin.aioa.ui.settings.PluginCommands
import com.hengxin.aioa.ui.settings.pluginChannel
import com.hengxin.aioa.ui.settings.pluginToast
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 侧栏搜索 (#139): 只读本机已有的群与消息, 打开不请求; 更早的消息要进群上翻后才搜得到
private const val SCAN = 5000
private const val GROUPS_SHOWN = 20
private const val MSGS_SHOWN = 60
// 和 MetaRow 行首图标块一样大
private val FACE = META_LEAD
private val TIME = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)

/** 搜索结果: 群 (按名字或 id) 与消息 (按正文或文件名), 都只取本机的。纯函数, 便于单测。 */
internal fun searchHome(q: String, groups: List<Pair<String, String>>, msgs: List<ServerFrame.Msg>): Pair<List<Pair<String, String>>, List<ServerFrame.Msg>> {
    val k = q.trim()
    if (k.isEmpty()) return emptyList<Pair<String, String>>() to emptyList()
    val g = groups.filter { (key, title) -> title.contains(k, ignoreCase = true) || key.contains(k, ignoreCase = true) }.take(GROUPS_SHOWN)
    val m = msgs.asReversed().filter { it.deleted == null && (it.file?.name ?: it.text).contains(k, ignoreCase = true) }.take(MSGS_SHOWN)
    return g to m
}

/** 结果的一组: 小标题 + MetaGroup, 行间不画线 (布局 v2 S09)。 */
@Composable
private fun Section(title: String, count: Int, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    SectionTitle(title, count)
    MetaGroup(content = content)
}

/** 侧栏 "搜索" 打开的全屏页: 点群进群, 点消息进群并定位到那条; 返回键关闭。 */
@Composable
fun HomeSearchPage(chat: ChatModel, onOpenGroup: (String) -> Unit, onOpenAt: (String, Long) -> Unit, onClose: () -> Unit) {
    val c = Aioa.colors
    val db = MessageDb.get(LocalContext.current)
    var q by rememberSaveable { mutableStateOf("") }
    val all by produceState<List<ServerFrame.Msg>?>(null) { value = withContext(Dispatchers.IO) { db.recent(SCAN) } }
    val dir = chat.groups.directory
    val groups = chat.groups.rows().map { it.key to (it.meta?.title?.takeIf { t -> t.isNotBlank() } ?: it.key) }
    val (gHits, mHits) = remember(q, all, groups) { searchHome(q, groups, all.orEmpty()) }
    // 插件命令 (commands 扩展点, #176): 按标题搜, 点一下执行并 toast 结果
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val commands by PluginCommands.cache.flow.collectAsState()
    val cHits = remember(q, commands) { q.trim().let { k -> if (k.isEmpty()) emptyList() else commands.filter { it.title.contains(k, ignoreCase = true) }.take(GROUPS_SHOWN) } }
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DialogBackdrop { CompositionLocalProvider(LocalLiuli provides true) { Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TopBarSquare("chevron-left", onClose, Modifier.padding(top = 14.dp))
                Box(Modifier.weight(1f)) { SearchBox(q, "搜索群, 会话, 消息与插件命令") { q = it } }
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
                if (q.isBlank()) {
                    Box(Modifier.padding(top = 20.dp, start = 16.dp, end = 16.dp)) { StateBody(CardState.Empty, "输入关键字, 在本机已有的群与消息里查找", emptyIcon = "search") {} }
                    return@Column
                }
                if (cHits.isNotEmpty()) Section("插件命令", cHits.size) {
                    cHits.forEach { cmd ->
                        MetaRow(cmd.title, cmd.plugin, lead = { GlassGlyph(cmd.icon ?: "play", c.textSecondary) }, onClick = {
                            scope.launch { pluginToast(context, PluginCommands.run(context, cmd, pluginChannel(cmd.plugin), chat::sendTo)) }
                        })
                    }
                }
                if (gHits.isNotEmpty()) Section("群与会话", gHits.size) {
                    gHits.forEach { (key, title) ->
                        MetaRow(title, key, lead = { GroupAvatar(key, dir.metas[key], FACE) }, end = { MetaChevron() }, onClick = { onOpenGroup(key) })
                    }
                }
                Section("消息 · 本机缓存", mHits.size) {
                    if (all == null) Box(Modifier.padding(16.dp)) { StateBody(CardState.Loading) {} }
                    else if (mHits.isEmpty()) Box(Modifier.padding(16.dp)) { StateBody(CardState.Empty, "没找到; 更早的消息进群上翻加载后再搜", emptyIcon = "search") {} }
                    mHits.forEach { m ->
                        val key = m.groupKey()
                        MetaRow(
                            m.file?.name ?: plainPreview(m.text), dir.title(key), status = TIME.format(Date(m.ts)),
                            lead = { if (m.file != null) GlassGlyph("file", c.textSecondary) else SenderAvatar(m, FACE) },
                            onClick = { onOpenAt(key, m.seq) },
                        )
                    }
                }
            }
        } } }
    }
}
