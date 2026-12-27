package com.hengxin.aioa.ui.groupinfo

import com.hengxin.aioa.proto.fileSizeText
import com.hengxin.hxui.META_LEAD
import com.hengxin.hxui.Field
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.Point
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.ImageBitmap
import com.hengxin.hxui.KitImage
import com.hengxin.hxui.KitImageViewer
import com.hengxin.hxui.KitViewerAction
import com.hengxin.aioa.ui.chat.FileTransfer
import com.hengxin.aioa.ui.chat.THUMB_PX
import com.hengxin.aioa.ui.chat.VIEW_PX
import com.hengxin.aioa.ui.chat.autoImage
import com.hengxin.aioa.ui.chat.imageOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.data.MessageDb
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Glyph
import com.hengxin.hxui.Icon
import com.hengxin.hxui.Text
import com.hengxin.hxui.pointerTap
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.chat.plainPreview
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 查找与群文件都只读本地库 (打开不请求); 更早的消息在群里上翻时才从云端补
private const val SCAN = 3000
private const val SHOWN = 200
// 和 KitRow 行首图标块一样大
private val FACE = META_LEAD
private val TIME = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)

/** 搜索框: 圆角矩形, 放大镜 + 输入。 */
@Composable
internal fun SearchBox(value: String, hint: String, onChange: (String) -> Unit) {
    Field(value, onChange, Modifier.padding(top = 14.dp).fillMaxWidth(), placeholder = hint)
}

private fun open(model: ChatModel, group: String, m: ServerFrame.Msg) {
    model.groups.page = ChatPage.CHAT
    model.groups.openAt(group, m.seq)
}

private fun sizeText(n: Long): String = fileSizeText(n)

/** 查找记录 (files = false) 或群文件 (= 群历史里带非图片附件的消息, 切点 ui.chat.info.files; 图片在群相册, #691)。点一条回群里定位。 */
@Composable
internal fun GroupSearchPage(model: ChatModel, group: String, files: Boolean, onBack: () -> Unit, onContext: (() -> Unit)? = null) {
    val db = MessageDb.get(LocalContext.current)
    var q by remember { mutableStateOf("") }
    val all by produceState<List<ServerFrame.Msg>?>(null, group, files) {
        value = withContext(Dispatchers.IO) { db.inGroup(group, SCAN).filter { !files || it.file?.image == false }.asReversed() }
    }
    val hits = remember(all, q) {
        val k = q.trim()
        all.orEmpty().filter { k.isEmpty() || (it.file?.name ?: it.text).contains(k, ignoreCase = true) }.take(SHOWN)
    }
    val title = if (files) "群文件" else "查找记录"
    GiPage(title, model.groups.directory.title(group), onBack) {
        // 共享上下文 (#2127) 置顶在群文件最上面, 同 Web
        if (files && onContext != null) ContextDirEntry(group, onContext)
        SearchBox(q, if (files) "搜索文件名" else "搜索本群消息") { q = it }
        if (!files && q.isBlank()) {
            GiNote("输入关键字, 在本机已有的本群消息里查找")
            return@GiPage
        }
        // 群文件列哪些 (切点 ui.chat.info.files): core 是非图片附件
        if (files) Point(POINT_INFO_FILES) { HitList(model, group, files, all, hits) } else HitList(model, group, files, all, hits)
    }
}

@Composable
private fun HitList(model: ChatModel, group: String, files: Boolean, all: List<ServerFrame.Msg>?, hits: List<ServerFrame.Msg>) {
    val c = Aioa.colors
    GiSection(if (files) "文件" else "结果", hits.size) {
        if (all == null) GiNote("正在读取...")
        else if (hits.isEmpty()) GiNote(if (files) "本机还没有这个群的文件" else "没找到, 更早的消息在群里上翻加载后再搜")
        hits.forEach { m ->
            val f = m.file
            if (f != null) KitRow(f.name, TIME.format(Date(m.ts)), value = sizeText(f.size), valueColor = c.textSecondary, lead = { GlassGlyph("file", c.textSecondary) }, onClick = { open(model, group, m) })
            else KitRow(plainPreview(m.text), TIME.format(Date(m.ts)), lead = { com.hengxin.aioa.ui.chat.SenderAvatar(m, FACE) }, onClick = { open(model, group, m) })
        }
    }
}

/** 本机库里本群带图片的消息, 新的在前, 同一张图只留最新一条 (同 Web photosOf)。 */
private fun albumOf(db: MessageDb, group: String): List<ServerFrame.Msg> =
    db.inGroup(group, SCAN).filter { it.file?.image == true }.asReversed().distinctBy { it.file?.id }

/** 群信息的聊天记录一段: 快捷格与群相册入口, 张数从本机库数。 */
@Composable
internal fun ChatRecords(group: String, modifier: Modifier, onSearch: () -> Unit, onFiles: () -> Unit, onPicks: () -> Unit, onAlbum: () -> Unit) {
    val db = MessageDb.get(LocalContext.current)
    val n by produceState<Int?>(null, group) { value = withContext(Dispatchers.IO) { albumOf(db, group).size } }
    ChatRecordsNav(n, modifier, onSearch, onFiles, onPicks, onAlbum)
}

/** 群相册 (#691, 切点 ui.chat.info.album): 小图自动下载做缩略图, 点开 KitImageViewer 看大图可左右翻, 底部 "在聊天中查看" 回到那一条。 */
@Composable
internal fun GroupAlbumPage(model: ChatModel, group: String, onBack: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val db = MessageDb.get(context)
    val msgs by produceState<List<ServerFrame.Msg>?>(null, group) { value = withContext(Dispatchers.IO) { albumOf(db, group) } }
    val thumbs = remember(group) { mutableStateMapOf<String, ImageBitmap>() }
    val big = remember(group) { mutableStateMapOf<String, ImageBitmap>() }
    var at by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(msgs) {
        msgs?.mapNotNull { it.file }?.forEach { f -> imageOf(context, f, THUMB_PX, autoImage(f))?.let { thumbs[f.id] = it } }
    }
    GiPage(ALBUM_TITLE, model.groups.directory.title(group), onBack) {
        AlbumGrid(msgs?.mapNotNull { m -> m.file?.let { AlbumTile(it.id, it.name, thumbs[it.id]) } }) { at = it }
    }
    val list = msgs ?: return
    val i = at ?: return
    LaunchedEffect(i) { list[i].file?.let { f -> if (big[f.id] == null) imageOf(context, f, VIEW_PX, true)?.let { big[f.id] = it } } }
    val images = list.map { m -> m.file.let { f -> KitImage(f?.let { big[it.id] ?: thumbs[it.id] }, f?.name.orEmpty(), file = f?.takeIf { big[it.id] != null }?.let { FileTransfer.cached(context, it)?.path }) } }
    val back = KitViewerAction(ALBUM_BACK, "message-square") { k -> at = null; open(model, group, list[k]) }
    KitImageViewer(images, i, onClose = { at = null }, actions = listOf(back), onIndex = { at = it })
}

/** 精选: 收录目标 (日报 / 周报群) 一览, 点进去看; 消息长按 "收录" 到这些群。 */
@Composable
internal fun GroupPicksPage(model: ChatModel, group: String, onBack: () -> Unit) {
    val c = Aioa.colors
    val g = model.groups
    val digests = g.directory.digests()
    GiPage("精选", g.directory.title(group), onBack) {
        GiSection("日报 / 周报群", digests.size) {
            if (digests.isEmpty()) GiNote("还没有日报 / 周报群。在某个群的设置里把群类型标成日报或周报, 这里的消息长按就能收录过去。")
            digests.forEachIndexed { i, m ->
                KitRow(m.title ?: m.channel, com.hengxin.aioa.ui.chat.digestLabel(m.digest).orEmpty(), lead = { com.hengxin.aioa.ui.chat.GroupAvatar(m.channel, m, FACE) },
                    onClick = { g.page = ChatPage.CHAT; g.openGroup(m.channel) }, end = { MetaChevron() })
            }
        }
        GiNote("在群里长按一条消息, 选 \"精选\" 收录到上面的群。")
    }
}
