package com.hengxin.aioa.ui.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.KitMenuBox
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.TextDialog

private val STATE_ICON = listOf(MARK_STAR to "star", MARK_USED to "square-check", MARK_DEAD to "ban")
private const val NOISE_ASK = "可选理由"

/** 一条的反馈菜单 (#678, 同 Web feed-actions.tsx): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 二选一; 标噪音先问一句理由 (可空)。 */
fun feedMenu(marks: FeedMarkStore, key: String, askNoise: () -> Unit): List<KitMenuItem> {
    val f = marks.facts(key)
    val noise = f.label == LABEL_NOISE
    return STATE_ICON.map { (s, icon) -> KitMenuItem(STATE_TEXT.getValue(s), icon, checked = f.state == s) { marks.toggle(s, key) } } +
        KitMenuItem.Sep +
        KitMenuItem(LABEL_TEXT.getValue(LABEL_USEFUL), "thumbs-up", checked = f.label == LABEL_USEFUL) { marks.toggleLabel(LABEL_USEFUL, key) } +
        KitMenuItem(if (noise) LABEL_TEXT.getValue(LABEL_NOISE) else "${LABEL_TEXT.getValue(LABEL_NOISE)} ($NOISE_ASK)", "thumbs-down", checked = noise) {
            if (noise) marks.toggleLabel(LABEL_NOISE, key) else askNoise()
        }
}

/** 长按卡片 (content 拿到 open 交给 onLongClick) 出 [feedMenu]; 选噪音弹理由框, 空着也能提交。 */
@Composable
fun FeedMenuBox(marks: FeedMarkStore, key: String, content: @Composable (open: () -> Unit) -> Unit) {
    var ask by remember { mutableStateOf(false) }
    KitMenuBox({ feedMenu(marks, key) { ask = true } }, content = content)
    TextDialog(
        ask, "标为${LABEL_TEXT.getValue(LABEL_NOISE)}", "", { note -> marks.noise(key, note) }, { ask = false },
        label = "为什么不想看 ($NOISE_ASK)", placeholder = "比如: 广告, 早就知道了", confirmLabel = "标为${LABEL_TEXT.getValue(LABEL_NOISE)}",
    )
}
