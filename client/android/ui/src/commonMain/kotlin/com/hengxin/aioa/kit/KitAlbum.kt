package com.hengxin.aioa.kit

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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 多张图的宫格 (与 Web kit/album.tsx 同名, docs/design/ui-spec/patterns/image.md): cols 列方形格; 给了 max 只画前 max 格, 多的在最后一格盖 "+N";
// 格下可带一行说明; bitmap 为空时画占位 (wait 时转圈, note 写原因); 点一格交给调用方 (KitImageViewer 左右翻)

/** 一格: bitmap 为空是还没取到或取不到 (note 写明), wait 时转圈。 */
data class KitAlbumTile(val key: String, val bitmap: ImageBitmap?, val alt: String, val caption: String? = null, val wait: Boolean = false, val note: String? = null)

/** 消息里连着的图: 2 张并排, 3 到 4 张 2x2, 更多时第 4 格 +N (同 Web KIT_ALBUM_MAX / kitAlbumCols)。 */
const val KIT_ALBUM_MAX = 4
fun kitAlbumCols(n: Int): Int = if (n <= 1) 1 else 2

private val GAP = 6.dp
private val PLACEHOLDER_ICON = 22.dp
private val SPIN = 18.dp
private const val NOTE_SP = 11
private const val CAPTION_SP = 12
private const val MORE_SP = 20
private const val MORE_SCRIM = .7f
private const val ICON = "image"

@Composable
fun KitAlbum(tiles: List<KitAlbumTile>, modifier: Modifier = Modifier, cols: Int = kitAlbumCols(tiles.size), max: Int = Int.MAX_VALUE, onOpen: (Int) -> Unit) {
    val shown = tiles.take(max)
    val more = tiles.size - shown.size
    Column(modifier, verticalArrangement = Arrangement.spacedBy(GAP)) {
        shown.chunked(cols).forEachIndexed { r, row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                for (k in 0 until cols) {
                    val i = r * cols + k
                    val t = row.getOrNull(k)
                    Box(Modifier.weight(1f)) { if (t != null) Tile(t, if (i == shown.lastIndex) more else 0) { onOpen(i) } }
                }
            }
        }
    }
}

@Composable
private fun Tile(t: KitAlbumTile, more: Int, onClick: () -> Unit) {
    val c = Aioa.colors
    val b = t.bitmap
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        // 还没取到的也画整格灰底占位, 图标居中, 不像缺了一格
        val bg = if (b == null) Modifier.background(c.surfaceAlt) else Modifier
        Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(AioaShape.control)).then(bg).pointerTap(onClick), contentAlignment = Alignment.Center) {
            if (b != null) {
                Image(b, t.caption ?: t.alt, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (t.wait) Spinner(SPIN, c.textSecondary) else Icon(ICON, c.textSecondary, PLACEHOLDER_ICON)
                    t.note?.let { Text(it, c.textSecondary, NOTE_SP) }
                }
            }
            if (more > 0) Box(Modifier.fillMaxSize().background(c.page.copy(alpha = MORE_SCRIM)), contentAlignment = Alignment.Center) { Text("+$more", c.text, MORE_SP, weight = FontWeight.Medium) }
        }
        t.caption?.let { Text(it, c.textSecondary, CAPTION_SP, Modifier.padding(horizontal = 2.dp)) }
    }
}
