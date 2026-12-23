// 看大图 (#535 #1090, 与 Web kit/image-viewer.tsx 同名; docs/design/ui-spec/patterns/image.md 第 3 节): 双指缩放, 双击放大或复原, 放大后拖动;
// 没放大时左右滑翻页; 返回键, 点空白, 右上 × 关闭; 动作在底部 (更换, 保存), 分享一类在右上 ⋯ (切点 ui.image.menu)。头像 (round) 圆形取景, 不缩放。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.center
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

/** 一张图: bitmap 还没取到 (null) 显示加载中, failed 为真显示取不到; file 是本机原文件路径 (有就分享原文件)。 */
data class KitImage(val bitmap: ImageBitmap?, val alt: String, val failed: Boolean = false, val file: String? = null)

/** 底部动作: 收当前是第几张。 */
data class KitViewerAction(val label: String, val icon: String? = null, val onSelect: (Int) -> Unit)

const val POINT_IMAGE_VIEWER = "ui.image.viewer"
const val POINT_IMAGE_MENU = "ui.image.menu"

/** 切点 ui.image.menu 的切面: 拿到这张图与 next (里层的项), 可加, 删, 改, 不调 next 就是整个替换。 */
typealias KitImageMenuAdvice = (image: KitImage, next: () -> List<KitMenuItem>) -> List<KitMenuItem>

/** 宿主挂的 ⋯ 菜单切面, 后挂的在外层 (App 根上是 core:image-share)。 */
val LocalKitImageMenu = staticCompositionLocalOf<List<KitImageMenuAdvice>> { emptyList() }

/** 按切面一层层算 ⋯ 菜单: 最里层是调用方给的 base。 */
fun kitImageMenu(image: KitImage, base: List<KitMenuItem>, advice: List<KitImageMenuAdvice>): List<KitMenuItem> =
    advice.fold<KitImageMenuAdvice, () -> List<KitMenuItem>>({ base }) { inner, a -> { a(image, inner) } }()

private const val ROUND_FILL = 0.8f
private val FLIP = 64.dp

/** 全屏看图对话框。onIndex 在翻页时告诉调用方, 好按需取下一张; menu 给这一张的 ⋯ 菜单项 (切面在外层再加)。 */
@Composable
fun KitImageViewer(
    images: List<KitImage>,
    index: Int = 0,
    onClose: () -> Unit,
    actions: List<KitViewerAction> = emptyList(),
    onIndex: ((Int) -> Unit)? = null,
    round: Boolean = false,
    gone: String = "图片取不到了",
    menu: (Int) -> List<KitMenuItem> = { emptyList() },
) {
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) { KitImageViewerBody(images, index, onClose, actions, onIndex, round, gone, menu) }
}

/** 看图的内容 (截图与画廊直接画它); zoom 与 menuOpen 只给截图摆初始样子。 */
@Composable
fun KitImageViewerBody(
    images: List<KitImage>,
    index: Int = 0,
    onClose: () -> Unit,
    actions: List<KitViewerAction> = emptyList(),
    onIndex: ((Int) -> Unit)? = null,
    round: Boolean = false,
    gone: String = "图片取不到了",
    menu: (Int) -> List<KitMenuItem> = { emptyList() },
    zoom: Float = 1f,
    menuOpen: Boolean = false,
) = Point(POINT_IMAGE_VIEWER) {
    val c = Aioa.colors
    // 底是 scrim (亮色主题是黑), 字照底色取对比色, 不用正文色
    val ink = contrastOn(c.scrim)
    var at by remember(index) { mutableIntStateOf(index.coerceIn(0, (images.size - 1).coerceAtLeast(0))) }
    var scale by remember(at) { mutableFloatStateOf(if (round) 1f else zoom.coerceIn(1f, KIT_ZOOM_MAX)) }
    var offset by remember(at) { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(Size.Zero) }
    var menuShown by remember { mutableStateOf(menuOpen) }
    val cur = images.getOrNull(at)
    val flip = { step: Int ->
        val next = at + step
        if (step != 0 && next in images.indices) {
            at = next
            onIndex?.invoke(next)
        }
    }
    LaunchedEffect(images.size) { if (at >= images.size && images.isNotEmpty()) at = images.size - 1 }
    Box(
        Modifier.fillMaxSize().background(c.scrim)
            .onSizeChanged { box = Size(it.width.toFloat(), it.height.toFloat()) }
            .pointerInput(round) {
                detectTapGestures(onTap = { onClose() }, onDoubleTap = { p ->
                    if (round) return@detectTapGestures
                    val s = kitDoubleTapScale(scale)
                    offset = kitClampPan(kitZoomAround(offset, p - box.center, scale, s), s, box)
                    scale = s
                })
            }
            .pointerInput(round, at) {
                if (round) return@pointerInput
                val flipPx = FLIP.toPx()
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    // 只有从原大开始, 全程没捏合的单指横滑才算翻页
                    var swipe = scale <= 1f
                    var moved = Offset.Zero
                    var past = false
                    do {
                        val e = awaitPointerEvent()
                        val z = e.calculateZoom()
                        val pan = e.calculatePan()
                        moved += pan
                        if (z != 1f) swipe = false
                        past = past || z != 1f || moved.getDistance() > viewConfiguration.touchSlop
                        if (past) {
                            val q = e.calculateCentroid(useCurrent = false)
                            if (!swipe && q != Offset.Unspecified) {
                                val s = (scale * z).coerceIn(1f, KIT_ZOOM_MAX)
                                offset = kitClampPan(kitZoomAround(offset, q - box.center, scale, s) + pan, s, box)
                                scale = s
                            }
                            e.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (e.changes.any { it.pressed })
                    if (swipe) flip(kitSwipeStep(moved.x, flipPx))
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val b = cur?.bitmap
        val alt = cur?.alt.orEmpty()
        when {
            b != null && round -> BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                val side = minOf(maxWidth, maxHeight) * ROUND_FILL
                Image(b, alt, Modifier.size(side).clip(CircleShape), contentScale = ContentScale.Crop)
            }
            b != null -> Image(
                b, alt, Modifier.fillMaxSize().graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y),
                contentScale = ContentScale.Fit,
            )
            cur == null || cur.failed -> Text(gone, ink, 13)
            else -> Spinner(28.dp, ink)
        }
        val items = cur?.let { kitImageMenu(it, menu(at), LocalKitImageMenu.current) }.orEmpty()
        Box(Modifier.fillMaxSize().safeDrawingPadding()) {
            Row(Modifier.align(Alignment.TopEnd).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (kitMenuShown(items).isNotEmpty()) Box {
                    HxButton(onClick = { menuShown = true }, icon = "ellipsis", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
                    KitMenu(menuShown, { menuShown = false }, items, alignEnd = true)
                }
                HxButton(onClick = onClose, icon = "x", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
            }
            Row(Modifier.align(Alignment.BottomCenter).padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (images.size > 1) {
                    HxButton(onClick = { flip(-1) }, icon = "chevron-left", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon, enabled = at > 0)
                    Text("${at + 1} / ${images.size}", ink, 13)
                    HxButton(onClick = { flip(1) }, icon = "chevron-right", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon, enabled = at < images.size - 1)
                }
                actions.forEach { a -> HxButton(a.label, { a.onSelect(at) }, variant = HxButtonVariant.Secondary, icon = a.icon) }
            }
        }
    }
}
