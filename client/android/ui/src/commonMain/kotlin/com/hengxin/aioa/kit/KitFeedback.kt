// HX-UI: Sonner (toast) + CopyField。操作反馈与复制分享 (#549, docs/design/ui-spec/patterns/feedback.md), 对齐 Web ui/kit/feedback.tsx:
// 一个 toast (底部居中琉璃小胶囊, 2 秒, 失败带 "重试", 可撤销带 "撤销"), 一个复制按钮 (图标变对勾, 字变 "已复制" 1.5 秒, field 框复制成功时扫一次光, 不另弹 toast)。页面不直接用剪贴板与 toast, tools/check-feedback.ts 守。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** 与 Web feedback-const.ts 同值 */
const val KIT_TOAST_MS = 2000L
const val KIT_TOAST_LONG_MS = 3500L
const val KIT_TOAST_ACTION_MS = 5000L
const val KIT_COPIED_MS = 1500L
const val KIT_COPIED = "已复制"
const val KIT_RETRY = "重试"
const val KIT_UNDO = "撤销"
const val KIT_SAVE_FAILED = "保存失败"
// 底部抬高: 让开首页的岛与聊天输入卡
private val KIT_TOAST_LIFT = 96.dp
private val KIT_TOAST_MAX = 320.dp

/** 当前这条 toast; 新的顶替旧的 */
object KitToastState {
    data class Note(val text: String, val error: Boolean, val action: String?, val onAction: (() -> Unit)?, val ms: Long, val id: Long)
    var current by mutableStateOf<Note?>(null)
        internal set
    private var seq = 0L

    internal fun post(text: String, error: Boolean, long: Boolean, retry: (() -> Unit)?, undo: (() -> Unit)?) {
        val action = if (retry != null) KIT_RETRY else if (undo != null) KIT_UNDO else null
        val ms = if (action != null) KIT_TOAST_ACTION_MS else if (long) KIT_TOAST_LONG_MS else KIT_TOAST_MS
        current = Note(text, error, action, retry ?: undo, ms, ++seq)
    }
}

/** 轻量提示, 任何线程可调: 一句话; 失败 error = true 并给 retry; 可撤销的成功给 undo。根上放一个 [KitToastHost]。 */
fun kitToast(text: String, error: Boolean = false, long: Boolean = false, retry: (() -> Unit)? = null, undo: (() -> Unit)? = null) =
    KitToastState.post(text, error, long, retry, undo)

/** 页面里拿 toast 的入口, 与 Web kitToast 的 success / error 同名 */
class KitToast internal constructor() {
    fun show(text: String, long: Boolean = false) = kitToast(text, long = long)
    fun success(text: String, undo: (() -> Unit)? = null) = kitToast(text, undo = undo)
    fun error(reason: String, retry: (() -> Unit)? = null) = kitToast(reason, error = true, retry = retry)
}

@Composable
fun rememberKitToast(): KitToast = remember { KitToast() }

/** 根上放一个: 底部居中的琉璃小胶囊, 从下滑上来, 到时淡出 */
@Composable
fun KitToastHost() {
    val note = KitToastState.current
    LaunchedEffect(note?.id) {
        if (note == null) return@LaunchedEffect
        delay(note.ms)
        if (KitToastState.current?.id == note.id) KitToastState.current = null
    }
    Box(Modifier.fillMaxSize().navigationBarsPadding().imePadding().padding(bottom = KIT_TOAST_LIFT), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(note != null, enter = slideInVertically(HxMotion.snappy()) { it } + fadeIn(tween(120)), exit = fadeOut(tween(180))) {
            note?.let { ToastPill(it) }
        }
    }
}

@Composable
private fun ToastPill(n: KitToastState.Note) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(percent = 50)
    Row(
        Modifier.widthIn(max = KIT_TOAST_MAX).overlayGlass(shape, OverlayTier.toast).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val tone = if (n.error) c.danger else c.success
        Box(Modifier.size(16.dp).clip(CircleShape).background(tone), contentAlignment = Alignment.Center) { Icon(if (n.error) "x" else "check", c.onAccent, 11.dp) }
        Text(n.text, c.text, 13, Modifier.weight(1f, fill = false), weight = FontWeight.Medium, maxLines = 2)
        if (n.action != null) Text(n.action, c.accent, 13, Modifier.pointerTap { KitToastState.current = null; n.onAction?.invoke() }, weight = FontWeight.Medium)
    }
}

/** 复制并 toast; 菜单项里的复制用它 (Web kitCopy), 按钮用 [KitCopy] */
class KitCopier internal constructor(private val clip: ClipboardManager) {
    operator fun invoke(text: String, ok: String = KIT_COPIED) {
        write(text)
        kitToast(ok)
    }

    /** 只写剪贴板不提示: KitCopy 自己在按钮上给反馈 */
    internal fun write(text: String) = clip.setText(AnnotatedString(text))
}

@Composable
fun rememberKitCopy(): KitCopier {
    val clip = LocalClipboardManager.current
    return remember(clip) { KitCopier(clip) }
}

/**
 * 唯一的复制按钮: 图标 + 可选文字, 点了图标变对勾, 字变 "已复制" 1.5 秒, 不另弹 toast; field 时是只读等宽框 + 右侧复制 (命令, 链接, 邀请码), 复制成功时流光扫过一次, 不变边色 (同 Web)。
 * write 给了就用它写剪贴板 (如标为敏感内容), 反馈不变。
 */
@Composable
fun KitCopy(
    value: String,
    modifier: Modifier = Modifier,
    label: String = "",
    field: Boolean = false,
    multiline: Boolean = false,
    write: ((String) -> Unit)? = null,
    // 暂时不能复制 (如还在验证), 同 Web disabled
    enabled: Boolean = true,
    onCopied: () -> Unit = {},
) {
    val copier = rememberKitCopy()
    var done by remember { mutableStateOf(false) }
    // 复制框复制成功时流光扫一次 (#577)
    var glows by remember { mutableStateOf(0) }
    LaunchedEffect(done) { if (done) { delay(KIT_COPIED_MS); done = false } }
    val click = {
        if (write != null) write(value) else copier.write(value)
        done = true
        glows++
        onCopied()
    }
    val button: @Composable (Modifier) -> Unit = { m ->
        HxButton(if (done && label.isNotEmpty()) KIT_COPIED else label, click, m, variant = HxButtonVariant.Ghost, size = if (label.isEmpty()) HxButtonSize.IconSm else HxButtonSize.Sm, icon = if (done) "check" else "copy", enabled = enabled)
    }
    if (!field) return button(modifier)
    Row(modifier.kitGlow(KitGlowTrigger.Once, glows), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        CodeBlock(value, Modifier.weight(1f), lineNumbers = false, wrap = multiline)
        button(Modifier)
    }
}
