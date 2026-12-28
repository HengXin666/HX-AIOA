// 头像的唯一入口 (#535, 与 Web kit/avatar-edit.tsx 同名; docs/design/ui-spec/patterns/image.md 第 1, 3 节; 手势表 kitFaceAction):
// 点 = 看大图 (能改时底部 "更换"), 能改时没图点 = 直接更换, 长按 = 直接更换; 更换必经 KitImagePicker 1:1 圆形裁剪。
// 选好先换上本地预览并转圈 (乐观显示), onSave 失败退回原图并 toast "没换成: <原因>"; 不给 onSave 就是只读。头像本身仍由 KitAvatar 画。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import com.hengxin.hxui.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private const val BADGE = 0.34f
private const val SCRIM_ALPHA = 0.5f
private const val RING = 0.06f
private const val FULL = 360f
private const val TOP = -90f

private data class Optimistic(val img: KitPicked, val saving: Boolean, val base: ImageBitmap?)

/**
 * face / seed 交给 KitAvatar 画; label 是对象说法 ("群头像", "头像"); src 是大图 (不给用 face.photo);
 * progress 是调用方自己在传的进度 (0..1, 后台续传时离开页面再回来也看得到), 不为空就盖进度圈并且暂不让换。
 */
@Composable
fun KitAvatarEdit(
    face: Face,
    size: Dp,
    label: String,
    src: ImageBitmap? = null,
    onSave: (suspend (KitPicked) -> Unit)?,
    modifier: Modifier = Modifier,
    seed: String = label,
    progress: Float? = null,
    // 有图时也画可换角标 (管理弹层等入口, 同 Web KitAvatarEdit badge); 默认只在没图时画
    badge: Boolean = false,
) {
    val c = Aioa.colors
    val pick = rememberKitImagePicker()
    val scope = rememberCoroutineScope()
    var viewing by remember { mutableStateOf(false) }
    var opt by remember { mutableStateOf<Optimistic?>(null) }
    val big = src ?: face.photo
    val shown = opt?.img?.preview ?: big
    val editable = onSave != null
    val saving = opt?.saving == true || progress != null

    // 新图存好后, 等对象资料里的头像换掉再撤预览, 免得闪回旧图
    LaunchedEffect(big, opt) { opt?.let { if (!it.saving && big !== it.base) opt = null } }

    fun change() {
        val save = onSave ?: return
        if (saving) return
        viewing = false
        scope.launch {
            val img = try {
                pick(KitPickOptions(KitCrop.Avatar, animated = true)).firstOrNull()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                kitToast("没换成: ${e.message ?: "读不了这张图片"}", error = true)
                null
            } ?: return@launch
            opt = Optimistic(img, true, big)
            try {
                save(img)
                opt = opt?.copy(saving = false)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                opt = null
                kitToast("没换成: ${e.message ?: "上传失败"}", error = true)
            }
        }
    }

    fun act(g: KitFaceGesture) = when (kitFaceAction(g, editable, shown != null)) {
        KitFaceAct.View -> viewing = true
        KitFaceAct.Change -> change()
        null -> Unit
    }

    val latest = rememberUpdatedState<(KitFaceGesture) -> Unit> { g -> act(g) }
    val inert = !editable && shown == null
    val say = when {
        editable && shown != null -> "$label: 点开看大图, 长按更换"
        editable -> "设置$label"
        else -> "看$label"
    }
    val touch = if (inert) Modifier else Modifier
        .semantics {
            role = Role.Button
            contentDescription = say
            onClick { latest.value(KitFaceGesture.Tap); true }
            if (editable) onLongClick { latest.value(KitFaceGesture.Press); true }
        }
        .pointerInput(editable) {
            detectTapGestures(onTap = { latest.value(KitFaceGesture.Tap) }, onLongPress = if (editable) ({ latest.value(KitFaceGesture.Press) }) else null)
        }
    Box(modifier.size(size).then(touch), contentAlignment = Alignment.Center) {
        val o = opt
        if (o != null) Image(o.img.preview, label, Modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
        // 动图头像在这里动 (#2190, 同 Web KitAvatarEdit play); 列表里同一张画首帧加 GIF 标
        else KitAvatar(seed, size, face, play = true)
        if (saving) {
            Box(Modifier.size(size).clip(CircleShape).background(c.scrim.copy(alpha = SCRIM_ALPHA)))
            val p = progress
            if (p != null && p < 1f) {
                Canvas(Modifier.size(size)) {
                    val w = this.size.minDimension * RING
                    drawArc(c.text.copy(alpha = SCRIM_ALPHA), 0f, FULL, false, style = Stroke(w))
                    drawArc(c.text, TOP, FULL * p, false, style = Stroke(w, cap = StrokeCap.Round))
                }
            } else Spinner(size * BADGE, c.text)
        }
        if (editable && o == null && (badge || shown == null) && !saving) {
            Box(Modifier.align(Alignment.BottomEnd).size(size * BADGE).clip(CircleShape).background(c.accent), contentAlignment = Alignment.Center) {
                Icon("image", c.onAccent, size * BADGE * BADGE * 2)
            }
        }
    }
    if (viewing) {
        KitImageViewer(
            listOf(KitImage(shown, label)), 0, { viewing = false },
            actions = if (editable) listOf(KitViewerAction("更换", "image") { change() }) else emptyList(),
            round = true,
        )
    }
}
