package com.hengxin.aioa.ui.chat

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.kit.KitAvatarMotion
import com.hengxin.aioa.proto.GifDecode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import java.util.WeakHashMap

// 动图头像 (#2190, 同 Web core/avatars.ts): Avatars.load 读到多帧 GIF 时把首帧位图和原文件记在这里;
// kit 的 KitAvatar 列表画首帧加 GIF 标, KitAvatarEdit (资料卡, 设置里的头像) 才按这里解出的帧播; 只在屏上且 App 在前台时走帧, 进后台不耗电。
object AvatarMotion : KitAvatarMotion {
    // 同协议 gifCrop 的 KEEP_FRAMES: 再多就隔帧并延时, 免得一张动图占太多内存
    private const val MAX_FRAMES = 120
    // 浏览器把 0 与 1 (10ms) 的帧延时当 100ms 画, 两端一样快
    private const val MIN_DELAY_CS = 2
    private const val SLOW_MS = 100L
    private const val CS_MS = 10L

    private val gifs = WeakHashMap<ImageBitmap, ByteArray>()

    /** 头像文件是多帧 GIF 时记下首帧与原文件; 静图不记。 */
    fun note(still: ImageBitmap, bytes: ByteArray) {
        if (GifDecode.countFrames(bytes) > 1) synchronized(gifs) { gifs[still] = bytes }
    }

    override fun animated(photo: ImageBitmap): Boolean = synchronized(gifs) { gifs.containsKey(photo) }

    private class Frames(val images: List<ImageBitmap>, val delays: List<Long>)

    private fun frames(bytes: ByteArray): Frames {
        val step = maxOf(1, (GifDecode.countFrames(bytes) + MAX_FRAMES - 1) / MAX_FRAMES)
        val images = ArrayList<ImageBitmap>()
        val delays = ArrayList<Long>()
        var seen = 0
        GifDecode.decode(bytes) { f, w, h ->
            val ms = if (f.delay < MIN_DELAY_CS) SLOW_MS else f.delay * CS_MS
            if (seen++ % step != 0) {
                delays[delays.size - 1] += ms
                return@decode
            }
            val px = IntArray(w * h)
            val c = f.rgba
            for (i in px.indices) {
                val o = i * 4
                px[i] = ((c[o + 3].toInt() and 0xFF) shl 24) or ((c[o].toInt() and 0xFF) shl 16) or ((c[o + 1].toInt() and 0xFF) shl 8) or (c[o + 2].toInt() and 0xFF)
            }
            images.add(Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888).asImageBitmap())
            delays.add(ms)
        }
        return Frames(images, delays)
    }

    @Composable
    override fun frame(photo: ImageBitmap): ImageBitmap {
        val bytes = remember(photo) { synchronized(gifs) { gifs[photo] } } ?: return photo
        val decoded by produceState<Frames?>(null, bytes) { value = withContext(Dispatchers.Default) { runCatching { frames(bytes) }.getOrNull() } }
        var at by remember(bytes) { mutableIntStateOf(0) }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        LaunchedEffect(decoded, lifecycle) {
            val f = decoded ?: return@LaunchedEffect
            if (f.images.size < 2) return@LaunchedEffect
            lifecycle.currentStateFlow.collectLatest { state ->
                while (state.isAtLeast(Lifecycle.State.RESUMED)) {
                    delay(f.delays[at % f.images.size])
                    at = (at + 1) % f.images.size
                }
            }
        }
        return decoded?.images?.getOrNull(at) ?: photo
    }
}
