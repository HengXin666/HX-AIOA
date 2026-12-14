package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.Image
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
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.pointerTap

// 群相册的画法 (#691, 同 Web ui/chat/info/files.tsx AlbumPage): App 的 GroupSearch.kt 取数与解码, 这里只排版; :ui 的截图测试编这个文件
const val POINT_INFO_ALBUM = "ui.chat.info.album"
const val ALBUM_TITLE = "群相册"
const val ALBUM_BACK = "在聊天中查看"
private const val ALBUM_EMPTY = "还没有人发过图片"
private const val ALBUM_ICON = "image"
private const val COLS = 4
private val GAP = 6.dp

/** 一格: bitmap 为空时画占位 (还没下载, 或太大要点开才下)。 */
data class AlbumTile(val id: String, val name: String, val bitmap: ImageBitmap?)

/** 群信息里群相册的入口: 群文件旁的次级入口, 一行, 只给张数 (count 为 null 是还在数)。 */
@Composable
fun AlbumEntryRow(count: Int?, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val c = Aioa.colors
    KitRowGroup(modifier) {
        KitRow(ALBUM_TITLE, lead = { GlassGlyph(ALBUM_ICON, c.textSecondary) }, value = count?.toString(), valueColor = c.textSecondary, onClick = onOpen, end = { MetaChevron() })
    }
}

/** 群相册网格 (切点 ui.chat.info.album): 群里发过的图片按新到旧, 一行四格; tiles 为 null 是还在读。点一格交给调用方看大图。 */
@Composable
fun AlbumGrid(tiles: List<AlbumTile>?, onOpen: (Int) -> Unit) = Point(POINT_INFO_ALBUM) {
    KitBlock(ALBUM_TITLE, Modifier.padding(top = 14.dp), icon = ALBUM_ICON, count = tiles?.size ?: 0) {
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
    Box(Modifier.fillMaxSize().clip(RoundedCornerShape(AioaShape.control)).pointerTap(onClick), contentAlignment = Alignment.Center) {
        val b = t.bitmap
        if (b != null) Image(b, t.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else GlassGlyph(ALBUM_ICON, Aioa.colors.textSecondary)
    }
}
