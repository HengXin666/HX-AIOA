package com.hengxin.aioa.ui.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import com.hengxin.aioa.kit.KitMenuBox
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.kit.rememberKitCopy

// Menu labels match the Web card buttons; the same text, icons and order live in Web feed-actions.tsx
private val STATE_MENU = listOf(Triple(MARK_STAR, "收藏", "star"), Triple(MARK_USED, "用过了", "check"), Triple(MARK_DEAD, "标失效", "ban"))
val NOISE_ASK = "${LABEL_TEXT.getValue(LABEL_NOISE)}…"
val NOISE_TITLE = "标为${LABEL_TEXT.getValue(LABEL_NOISE)}"
const val NOISE_DESC = "写一句为什么不想看 (可不写), 推送方下一轮按它少推这一类。"
const val NOISE_HINT = "比如: 广告, 早就知道了, 不是我关心的方向"
const val NOISE_FIELD = "理由"
const val OPEN_POST = "打开原帖"
const val COPY_LINK = "复制链接"
private const val LINK_COPIED = "链接已复制"

/**
 * 一条的反馈菜单 (#678, 同 Web feed-actions.tsx): 有用 / 噪音… / 关联错了 (带 rel 才有, #732) 在前, 再 收藏 / 用过了 / 标失效, 最后 打开原帖 / 复制链接 (有链接才有);
 * 标噪音先问一句理由 (可空)
 */
fun feedMenu(marks: FeedMarkStore, key: String, url: String?, askNoise: () -> Unit, browse: (String) -> Unit = {}, copy: (String) -> Unit = {}, hasRel: Boolean = false): List<KitMenuItem> {
    val f = marks.facts(key)
    val noise = f.label == LABEL_NOISE
    return listOf(
        KitMenuItem(LABEL_TEXT.getValue(LABEL_USEFUL), "thumbs-up", checked = f.label == LABEL_USEFUL) { marks.toggleLabel(LABEL_USEFUL, key) },
        KitMenuItem(if (noise) LABEL_TEXT.getValue(LABEL_NOISE) else NOISE_ASK, "thumbs-down", checked = noise) {
            if (noise) marks.toggleLabel(LABEL_NOISE, key) else askNoise()
        },
        KitMenuItem(com.hengxin.aioa.proto.FeedRels.WRONG, "unlink", checked = marks.relWrong(key), hidden = !hasRel) { marks.toggleRel(key) },
        KitMenuItem.Sep,
    ) + STATE_MENU.map { (s, label, icon) -> KitMenuItem(label, icon, checked = f.state == s) { marks.toggle(s, key) } } + listOf(
        KitMenuItem.Sep,
        KitMenuItem(OPEN_POST, "external-link", hidden = url == null) { url?.let(browse) },
        KitMenuItem(COPY_LINK, "link", hidden = url == null) { url?.let(copy) },
    )
}

/** 长按卡片 (content 拿到 open 交给 onLongClick) 出 [feedMenu]; 选噪音弹理由框, 空着也能提交。 */
@Composable
fun FeedMenuBox(marks: FeedMarkStore, item: FeedItem, content: @Composable (open: () -> Unit) -> Unit) {
    var ask by remember { mutableStateOf(false) }
    val uri = LocalUriHandler.current
    val clip = rememberKitCopy()
    val key = item.key
    KitMenuBox({ feedMenu(marks, key, item.url, { ask = true }, { u -> marks.opened(key); uri.openUri(u) }, { u -> clip(u, LINK_COPIED) }, item.rel != null) }, content = content)
    TextDialog(
        ask, NOISE_TITLE, "", { note -> marks.noise(key, note) }, { ask = false },
        label = NOISE_FIELD, placeholder = NOISE_HINT, confirmLabel = NOISE_TITLE, description = NOISE_DESC, allowEmpty = true,
    )
}
