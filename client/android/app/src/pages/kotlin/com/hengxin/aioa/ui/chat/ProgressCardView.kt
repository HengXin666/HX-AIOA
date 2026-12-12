package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitAgentCard
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitLine
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.FaceLine
import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressCards

// 派活进度卡 (#636, 切点 ui.chat.card.progress): proto 的显示模型画成 KitAgentCard, 与 Web chat/ProgressCard.tsx 同排法; 只依赖 kit 与 proto, 截图测试直接渲染它
private const val MINUTE = 60_000L
private const val HOUR = 60 * MINUTE
private const val DAY = 24 * HOUR

private fun tone(t: String?): KitTone = KitTone.entries.firstOrNull { it.key == t } ?: KitTone.Default
private fun tag(t: FaceTag) = KitTag(t.text, tone(t.tone))

/** 多久前: 与 Web 插件界面 ago 同档 (刚刚 / 分钟 / 小时 / 天)。 */
fun progressAgo(at: Long, now: Long): String {
    val d = (now - at).coerceAtLeast(0)
    return when {
        d < MINUTE -> "刚刚"
        d < HOUR -> "${d / MINUTE} 分钟前"
        d < DAY -> "${d / HOUR} 小时前"
        else -> "${d / DAY} 天前"
    }
}

private fun line(l: FaceLine?, now: Long): KitLine? = l?.let { KitLine(it.text, it.label, tone = tone(it.tone), end = it.at?.let { at -> progressAgo(at, now) }) }

@Composable
fun ProgressCardView(card: ProgressCard, now: Long, modifier: Modifier = Modifier) {
    val f = ProgressCards.face(card)
    val uri = LocalUriHandler.current
    val manual = f.manual
    KitAgentCard(
        f.title, tag(f.state), modifier, prefix = f.prefix, series = f.series,
        plan = f.plan?.let { Triple(it.i, it.n, it.step) }, ckpt = line(f.ckpt, now), err = line(f.err, now),
        facts = f.facts.map { KitFact(it.label, it.value) },
        actions = if (f.links.isEmpty()) null else ({ f.links.forEach { l -> HxButton(l.label, { uri.openUri(l.url) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "external-link") } }),
        fold = manual?.line, detail = if (manual == null) null else ({ KitCopy(manual.text, field = true, multiline = true) }),
    )
}
