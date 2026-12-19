package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KIT_ALBUM_MAX
import com.hengxin.aioa.kit.KitAlbum
import com.hengxin.aioa.kit.KitAlbumTile
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitGlow
import com.hengxin.aioa.kit.KitGlowLook
import com.hengxin.aioa.kit.KitGlowTrigger
import com.hengxin.aioa.kit.KitImage
import com.hengxin.aioa.kit.KitImageViewer
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ChatGroup
import com.hengxin.aioa.kit.LiuliBubble
import com.hengxin.aioa.kit.LiuliBubbleShape
import com.hengxin.aioa.kit.LocalChatQuote
import com.hengxin.aioa.kit.color
import com.hengxin.aioa.kit.liuliBubbleMaterial
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardFace
import com.hengxin.aioa.proto.MsgCardFile
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.TurnRecord
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.Sheet
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import kotlinx.coroutines.delay

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画在气泡里: 正文, 折叠的操作, 图片与文件, 提示; 与 Web chat/MsgCard.tsx 同排法.
// 带 face 的是回合卡 (#687 #782): 卡头 + 子消息气泡串, 排序, 折叠, 状态与小事实都由服务端算好, 这里只读字段.
// 只依赖 kit 与 proto; 正文, 附件与群文件由调用方给 (App 用 MarkdownText, 云 Agent 的 MediaList 与 FileCard), 截图测试直接渲染它
private const val SMALL_SP = 12
// 收起的长正文露约 6 行, 同 Web line-clamp-6
private val FOLD_H = 132.dp
private val WAIT_W = 160.dp
private val WAIT_H = 96.dp
private val ICON = 14.dp
private val ALBUM_W = 260.dp
// 回合卡整列的宽 (同 Web 34rem 的手机版: 跟气泡最大宽), 子消息之间 4, 卡头各行 6
private val SUB_GAP = 4.dp
private val DOT = 8.dp
private val LIVE_DOT = 12.dp
private const val TIME_SP = 11
// 相对时间 (刚刚, N 分钟前) 每 30 秒重算一次, 同 Web
private const val NOW_TICK_MS = 30_000L

@Composable
private fun rememberTick(): Long = produceState(System.currentTimeMillis()) {
    while (true) {
        delay(NOW_TICK_MS)
        value = System.currentTimeMillis()
    }
}.value

private fun stepState(status: String) = when (status) {
    MsgCards.RUNNING -> ChatToolState.Running
    MsgCards.ERROR -> ChatToolState.Failed
    else -> ChatToolState.Done
}

private fun tone(t: String): KitTone = KitTone.entries.firstOrNull { it.key == t } ?: KitTone.Default

@Composable
private fun Part(p: MsgCardPart, fg: Color, text: @Composable (String) -> Unit, media: @Composable (List<MsgCardMedia>) -> Unit) {
    when (p) {
        is MsgCardPart.Md -> text(p.text)
        is MsgCardPart.Steps -> KitFold(MsgCards.stepsTitle(p.steps), MsgCards.stepsSummary(p.steps)) {
            p.steps.forEach { ChatToolCard(it.name, stepState(it.status), fg, it.summary) }
        }
        is MsgCardPart.Media -> media(p.media)
        is MsgCardPart.Note -> KitNotice(p.text, if (p.danger) KitTone.Danger else KitTone.Primary)
    }
}

@Composable
fun MsgCardView(
    card: MsgCard,
    fg: Color,
    text: @Composable (String) -> Unit,
    media: @Composable (List<MsgCardMedia>) -> Unit,
    modifier: Modifier = Modifier,
    file: @Composable (MsgCardFile) -> Unit = {},
    bitmap: @Composable (MsgCardMedia) -> ImageBitmap? = { null },
    onRecord: (() -> Unit)? = null,
    now: Long? = null,
) = Point(MsgCards.POINT) {
    val face = card.face
    if (face != null) {
        TurnCard(card, face, TurnSlots(text, media, file, bitmap), modifier, onRecord, now ?: rememberTick())
    } else {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) { card.parts.forEach { Part(it, fg, text, media) } }
    }
}

/** 服务端标了 fold 的长正文: 收起时露前几行, 下面 展开全文 / 收起。 */
@Composable
private fun FoldText(content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Box(if (open) Modifier else Modifier.heightIn(max = FOLD_H).clipToBounds()) { content() }
        HxButton(if (open) MsgCards.FOLD_CLOSE else MsgCards.FOLD_OPEN, { open = !open }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = if (open) "chevron-up" else "chevron-down")
    }
}

/** 还在取的附件转圈占位, 取不到的只写名字。 */
@Composable
private fun MediaWait(m: MsgCardMedia) {
    val c = Aioa.colors
    Column(
        Modifier.size(WAIT_W, WAIT_H).border(1.dp, c.border, RoundedCornerShape(HxUi.Radius.md)).padding(horizontal = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
    ) {
        if (m.wait) Spinner(16.dp, c.textSecondary)
        Text(m.name ?: if (m.image) "图片" else "文件", c.textSecondary, SMALL_SP)
        Text(if (m.wait) MsgCards.MEDIA_WAIT else MsgCards.MEDIA_GONE, c.textSecondary, SMALL_SP)
    }
}

/** 回合卡里由调用方画的东西: 正文, 按地址的附件, 群文件卡, 图的位图 (宫格与看大图用)。 */
private class TurnSlots(
    val text: @Composable (String) -> Unit,
    val media: @Composable (List<MsgCardMedia>) -> Unit,
    val file: @Composable (MsgCardFile) -> Unit,
    val bitmap: @Composable (MsgCardMedia) -> ImageBitmap?,
)

/** 单个附件: 群文件照文件卡画, 按地址的照附件列表, 还在取 / 取不到的占位; 图的说明写在下面。 */
@Composable
private fun TurnMedia(m: MsgCardMedia, slots: TurnSlots) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val f = m.file
    when {
        f != null -> slots.file(f)
        m.url != null -> slots.media(listOf(m))
        else -> MediaWait(m)
    }
    m.caption?.let { Text(it, Aioa.colors.textSecondary, SMALL_SP) }
}

/** 连着的几张图聚成宫格 (2 张并排, 3 到 4 张 2x2, 更多 +N), 说明在格下; 点开看大图, 左右翻这一组。 */
@Composable
private fun TurnAlbum(run: List<MsgCardMedia>, slots: TurnSlots) {
    var at by remember { mutableStateOf<Int?>(null) }
    val maps = run.map { slots.bitmap(it) }
    val tiles = run.mapIndexed { i, m ->
        val has = m.file != null || m.url != null
        KitAlbumTile(m.file?.id ?: m.id ?: "$i", maps[i], m.file?.name ?: m.name ?: "图片", m.caption, m.wait, if (has) null else if (m.wait) MsgCards.MEDIA_WAIT else MsgCards.MEDIA_GONE)
    }
    KitAlbum(tiles, Modifier.widthIn(max = ALBUM_W), max = KIT_ALBUM_MAX) { at = it }
    at?.let { i ->
        val images = tiles.map { t -> KitImage(t.bitmap, t.caption ?: t.alt, failed = t.bitmap == null && !t.wait && t.note != null) }
        KitImageViewer(images, i, onClose = { at = null }, gone = MsgCards.MEDIA_GONE, onIndex = { at = it })
    }
}

/** 一条子消息的气泡 (#782, 同 Web TurnSub): 连发组中间那种圆角 (靠头像一侧 6, 不接尾巴), 底与字取琉璃气泡材质。 */
@Composable
private fun SubBubble(pad: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val shape = remember { LiuliBubbleShape(ChatGroup.Mid, false) }
    val mat = liuliBubbleMaterial(false)
    Column(
        Modifier.dropShadow(shape, LiuliBubble.shadow).background(mat.bg, shape).clip(shape)
            .padding(horizontal = if (pad) LiuliBubble.padH else 6.dp, vertical = if (pad) LiuliBubble.padV else 6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        content = content,
    )
}

/** 提示 (#782, 同 Web TurnNote): 气泡外一行通知, 图标 + 语义色字, 时间在行尾; 不画框与底色。 */
@Composable
private fun TurnNote(p: MsgCardPart.Note, now: Long) {
    val c = Aioa.colors
    val tone = if (p.danger) c.danger else c.textSecondary
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(if (p.danger) "alert-triangle" else "bell", tone, ICON)
        Box(Modifier.weight(1f, fill = false)) { Text(p.text, tone, SMALL_SP, maxLines = Int.MAX_VALUE) }
        MsgCards.partTime(p.t, now)?.let { Text(it, c.textSecondary, TIME_SP) }
    }
}

/** 更早的段收起后的一行 (同 Web FoldRow): 点了展开, 展开后同一行 "收起过程"; 箭头同 Web KitChevron, 收起向下, 展开向上。 */
@Composable
private fun FoldRow(open: Boolean, label: String, toggle: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.clickable(onClick = toggle).padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, ICON)
        Text(if (open) FOLD_CLOSE else label, c.textSecondary, SMALL_SP)
    }
}

/** 默认露出的第一段: 最后两段与最后一条补充起; 更早的至少两段才收成一行 (#805 #782, 同 Web turnOpenFrom)。 */
internal fun turnOpenFrom(parts: List<MsgCardPart>): Int {
    val lastIns = parts.indexOfLast { it is MsgCardPart.Note && it.ins != null }
    val at = minOf(maxOf(0, parts.size - OPEN_LAST), if (lastIns < 0) parts.size else lastIns)
    return if (at >= FOLD_MIN) at else 0
}

/** 更早的段合成一行 (#782, 同 Web turnEarlier): 更早 N 段 · 操作 N 步 · 附件 · 提示。 */
internal fun turnEarlier(parts: List<MsgCardPart>): String {
    val steps = parts.sumOf { if (it is MsgCardPart.Steps) it.steps.size else 0 }
    return listOfNotNull(
        "$EARLIER ${parts.size} 段",
        if (steps > 0) "操作 $steps 步" else null,
        if (parts.any { it is MsgCardPart.Media }) "附件" else null,
        if (parts.any { it is MsgCardPart.Note }) "提示" else null,
    ).joinToString(" · ")
}

/** 每段一条子消息 (#773 #782): 正文, 操作, 图片画成连发的气泡, 出现 / 更新时间在气泡右下 (#712); 提示是气泡外的一行通知; 还在做时末尾一个气泡写此刻在做什么。 */
@Composable
private fun TurnBody(card: MsgCard, face: MsgCardFace, slots: TurnSlots, now: Long) {
    val c = Aioa.colors
    val fg = liuliBubbleMaterial(false).fg
    val cut = turnOpenFrom(card.parts)
    var open by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(SUB_GAP)) {
        if (cut > 0) FoldRow(open, turnEarlier(card.parts.take(cut))) { open = !open }
        card.parts.forEachIndexed { i, p ->
            if (i < cut && !open) return@forEachIndexed
            val time: @Composable () -> Unit = { MsgCards.partTime(p.t, now)?.let { Text(it, c.textSecondary, TIME_SP) } }
            when (p) {
                is MsgCardPart.Note -> if (p.ins != null) TurnInsert(p, now) else TurnNote(p, now)
                is MsgCardPart.Media -> SubBubble(pad = false) {
                    MsgCards.runs(p.media).forEach { run -> if (run.size > 1) TurnAlbum(run, slots) else TurnMedia(run.first(), slots) }
                    Box(Modifier.align(Alignment.End).padding(horizontal = 6.dp)) { time() }
                }
                else -> SubBubble {
                    if (p is MsgCardPart.Md && p.fold) FoldText { slots.text(p.text) } else Part(p, fg, slots.text, slots.media)
                    Box(Modifier.align(Alignment.End)) { time() }
                }
            }
        }
        face.live?.let { live ->
            SubBubble {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Spinner(LIVE_DOT, c.accent)
                    Box(Modifier.weight(1f, fill = false)) { KitGlow(trigger = KitGlowTrigger.Always, look = KitGlowLook.Ink) { Text(live, fg, 14) } }
                    face.liveAt?.let { Text(MsgCards.timeText(it, now), c.textSecondary, TIME_SP) }
                }
            }
        }
    }
}

private const val OPEN_LAST = 2
// 更早的只有一段时不收, 收成一行省不了地方
private const val FOLD_MIN = 2
private const val EARLIER = "更早"
private const val FOLD_CLOSE = "收起过程"
private const val INSERT = "补充"
private const val INSERT_ALPHA = 0.12f

/** 主人在回合中途的补充 (#805): 强调色一行写谁补充, 下面浅底一块原话, 一直展开。 */
@Composable
private fun TurnInsert(p: MsgCardPart.Note, now: Long) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("${p.by ?: "有人"} $INSERT", c.info, TIME_SP, weight = FontWeight.Medium)
            MsgCards.partTime(p.t, now)?.let { Text(it, c.textSecondary, TIME_SP) }
        }
        Box(Modifier.background(c.info.copy(alpha = INSERT_ALPHA), RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) { Text(p.text, c.text, SMALL_SP, maxLines = Int.MAX_VALUE) }
    }
}

/** 卡头次行 (#782, 同 Web): 状态点 + 状态词 · 更新于 X · 执行记录 (onRecord 给了才有)。 */
@Composable
private fun TurnHead(face: MsgCardFace, onRecord: (() -> Unit)?, now: Long) {
    val c = Aioa.colors
    val t = tone(face.tone)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (face.live != null) Spinner(LIVE_DOT, t.color(c.accent)) else Box(Modifier.size(DOT).clip(CircleShape).background(t.color(c.textSecondary)))
        Text(face.label, t.color(c.text), SMALL_SP)
        Text("·", c.textSecondary, SMALL_SP)
        Text("${MsgCards.UPDATED} ${MsgCards.timeText(face.upd ?: face.at, now)}", c.textSecondary, SMALL_SP)
        // 执行记录同 Web: 图标 + 常规字次要色
        if (onRecord != null && face.src != null) Row(Modifier.clickable(onClick = onRecord).padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon("scroll-text", c.textSecondary, ICON)
            Text(MsgCards.RECORD, c.textSecondary, SMALL_SP)
        }
    }
}

/**
 * 回合卡 (#687 #782): 卡顶是引用 (消息行经 LocalChatQuote 交来, 发起人与原话; 没有引用时写这回合回的那句), 下一行状态与 "更新于" / 执行记录 (#712, 同 Web),
 * 下面每段一条子消息气泡, 小事实一行淡字收尾。
 */
@Composable
private fun TurnCard(card: MsgCard, face: MsgCardFace, slots: TurnSlots, modifier: Modifier, onRecord: (() -> Unit)?, now: Long) {
    val c = Aioa.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LocalChatQuote.current?.invoke() ?: Text(face.title, c.textSecondary, SMALL_SP, maxLines = 2)
        TurnHead(face, onRecord, now)
        TurnBody(card, face, slots, now)
        // 小事实与上方多留一点距离, 不和提示的时间读成一块
        if (face.facts.isNotEmpty()) Box(Modifier.padding(top = 4.dp)) { Text(face.facts.joinToString(" · ") { (l, v) -> "$l $v" }, c.textSecondary, TIME_SP) }
    }
}

private val RECORD_MAX_H = 560.dp

/**
 * 执行记录弹层 (#712, 同 Web TurnRecordView 抽屉): 网关里这个对话的完整记录, 这一回合标出, 进行中的那一步工具名旁转圈;
 * rec 为 null 是在取, 失败写服务端的原话 (无权限时是 "只有接入它的人与能 @ 它的群成员能看执行记录")。取数在 App (CtxApi), 这里只画。
 */
@Composable
fun TurnRecordPanel(rec: Result<TurnRecord>?, now: Long, close: () -> Unit) = Sheet(close) { TurnRecordBody(rec, now) }

/** 弹层里的内容 (截图测试把它摆进 ShotSheet, Dialog 窗口画不进场景)。 */
@Composable
fun TurnRecordBody(rec: Result<TurnRecord>?, now: Long) {
    val c = Aioa.colors
    run {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).heightIn(max = RECORD_MAX_H).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(MsgCards.RECORD, c.text, 17)
            when {
                rec == null -> Spinner(16.dp, c.textSecondary)
                rec.isFailure -> KitNotice(rec.exceptionOrNull()?.message.orEmpty(), KitTone.Danger)
                rec.getOrThrow().items.isEmpty() -> KitNotice(rec.getOrThrow().note ?: MsgCards.RECORD_NONE, KitTone.Primary)
                else -> {
                    val t = rec.getOrThrow()
                    Text("${t.agent} 在网关里的对话${if (t.owner.isNotEmpty()) ", ${t.owner} 接入" else ""}", c.textSecondary, 13)
                    t.items.forEach {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(if (it.user) t.owner.ifEmpty { MsgCards.RECORD_OWNER } else t.agent, c.text, 13)
                                if (it.at > 0) Text(MsgCards.timeText(it.at, now), c.textSecondary, 12)
                                if (it.mine) KitTagChip(KitTag(MsgCards.RECORD_TURN, KitTone.Primary), c.accent)
                            }
                            if (it.text.isNotBlank()) Text(it.text, c.text, 14, maxLines = Int.MAX_VALUE)
                            it.steps.forEach { s ->
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Icon("terminal", c.textSecondary, ICON)
                                    Text(s.name, c.text, 12)
                                    if (s.status == MsgCards.RUNNING) Spinner(12.dp, c.textSecondary)
                                    s.summary?.let { x -> Text(x, c.textSecondary, 12) }
                                }
                            }
                            it.live?.let { l -> Text(l, c.accent, 12) }
                        }
                    }
                }
            }
        }
    }
}
