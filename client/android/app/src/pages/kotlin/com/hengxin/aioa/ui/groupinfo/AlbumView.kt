package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTextSize
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.pointerTap

// 群相册的画法 (#691, 同 Web ui/chat/info/files.tsx AlbumPage): App 的 GroupSearch.kt 取数与解码, 这里只排版; :ui 的截图测试编这个文件
// 三个切点同协议 files.ts: 群文件列表, 群相册入口行, 群相册网格
const val POINT_INFO_FILES = "ui.chat.info.files"
const val POINT_INFO_ALBUM_ENTRY = "ui.chat.info.album.entry"
const val POINT_INFO_ALBUM = "ui.chat.info.album"
const val ALBUM_TITLE = "群相册"
const val ALBUM_BACK = "在聊天中查看"
private const val ALBUM_EMPTY = "还没有人发过图片"
private const val ALBUM_ICON = "image"
private const val COLS = 4
private val GAP = 6.dp
private val PLACEHOLDER_ICON = 22.dp

/** 一格: bitmap 为空时画占位 (还没下载, 或太大要点开才下)。 */
data class AlbumTile(val id: String, val name: String, val bitmap: ImageBitmap?)

/** 群信息的聊天记录一段 (同 Web 群信息 "聊天记录" 一组): 查找聊天记录 / 群文件 / 精选 三个快捷格, 紧贴下面一行不显眼的群相册入口。 */
@Composable
fun ChatRecordsNav(albumCount: Int?, modifier: Modifier, onSearch: () -> Unit, onFiles: () -> Unit, onPicks: () -> Unit, onAlbum: () -> Unit) {
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Quick("search", "查找聊天记录", Modifier.weight(1f), onSearch)
            Quick("folder", "群文件", Modifier.weight(1f), onFiles)
            Quick("sparkles", "精选", Modifier.weight(1f), onPicks)
        }
        AlbumEntryRow(albumCount, Modifier.padding(top = 4.dp), onAlbum)
    }
}

@Composable
private fun Quick(icon: String, label: String, modifier: Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    ListGroup(modifier.pointerTap(onClick)) {
        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(icon, c.text, 20.dp)
            Text(label, c.textSecondary, 12)
        }
    }
}

/** 群信息里群相册的入口 (切点 ui.chat.info.album.entry): 紧贴快捷格下面的一行, 同 Web "群文件" 下一行, 不另起卡片, 不画图标块, 只给张数 (count 为 null 是还在数)。 */
@Composable
fun AlbumEntryRow(count: Int?, modifier: Modifier = Modifier, onOpen: () -> Unit) = Point(POINT_INFO_ALBUM_ENTRY) {
    val c = Aioa.colors
    KitRow(ALBUM_TITLE, modifier = modifier, value = count?.toString(), valueColor = c.textSecondary, onClick = onOpen, end = { MetaChevron() })
}

/** 群相册网格 (切点 ui.chat.info.album): 群里发过的图片按新到旧, 一行四格; tiles 为 null 是还在读。点一格交给调用方看大图。 */
@Composable
fun AlbumGrid(tiles: List<AlbumTile>?, onOpen: (Int) -> Unit) = Point(POINT_INFO_ALBUM) {
    // 顶栏已写 "群相册", 这里不再套同名卡片头, 只一行张数
    Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (!tiles.isNullOrEmpty()) KitText("${tiles.size} 张 · 新的在前", Modifier.padding(horizontal = 4.dp), KitTextSize.S, Aioa.colors.textSecondary)
        when {
            tiles == null -> KitLoading()
            tiles.isEmpty() -> KitQuiet(ALBUM_EMPTY, icon = ALBUM_ICON)
            else -> Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                tiles.chunked(COLS).forEachIndexed { r, row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                        for (k in 0 until COLS) {
                            val t = row.getOrNull(k)
                            Box(Modifier.weight(1f).aspectRatio(1f)) { if (t != null) AlbumCell(t) { onOpen(r * COLS + k) } }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AlbumCell(t: AlbumTile, onClick: () -> Unit) {
    // 还没下载的也画整格灰底占位, 图标居中, 不像缺了一格
    val b = t.bitmap
    val bg = if (b == null) Modifier.background(Aioa.colors.surfaceAlt) else Modifier
    Box(Modifier.fillMaxSize().clip(RoundedCornerShape(AioaShape.control)).then(bg).pointerTap(onClick), contentAlignment = Alignment.Center) {
        if (b != null) Image(b, t.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Icon(ALBUM_ICON, Aioa.colors.textSecondary, PLACEHOLDER_ICON)
    }
}
