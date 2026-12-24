package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.ChatToolCard
import com.hengxin.aioa.kit.ChatToolState
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.HxUi
import com.hengxin.hxui.Icon
import com.hengxin.aioa.kit.KIT_ALBUM_MAX
import com.hengxin.aioa.kit.KitAlbum
import com.hengxin.aioa.kit.KitAlbumTile
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitImage
import com.hengxin.hxui.KitImageViewer
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.aioa.kit.ChatGroup
import com.hengxin.aioa.kit.LiuliBubble
import com.hengxin.aioa.kit.LiuliBubbleClip
import com.hengxin.aioa.kit.liuliBubbleMaterial
import com.hengxin.hxui.Point
import com.hengxin.hxui.Spinner
import com.hengxin.hxui.Text
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardFace
import com.hengxin.aioa.proto.MsgCardFile
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardSeg
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.TurnRecord
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.color
import com.hengxin.hxui.Sheet
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import kotlinx.coroutines.delay

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画在气泡里: 正文, 折叠的操作, 图片与文件, 提示; 与 Web chat/MsgCard.tsx 同排法.
// 带 face 的是桥接回合 (#687): #15364 起画进消息气泡 (不再是 KitAgentCard), 排序, 状态与小事实都由服务端算好, 这里只读字段.
// 只依赖 kit 与 proto; 正文, 附件与群文件由调用方给 (App 用 MarkdownText, 云 Agent 的 MediaList 与 FileCard), 截图测试直接渲染它
private const val SMALL_SP = 12
// 收起的长正文露约 6 行, 同 Web line-clamp-6
private val FOLD_H = 132.dp
private val WAIT_W = 160.dp
private val WAIT_H = 96.dp
private val ICON = 14.dp
private val ALBUM_W = 260.dp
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
    // 分段卡片 (#861) 每段的头像与时间, 由调用方画 (我那段是账号头像, Agent 段是品牌)
    segAvatar: @Composable (MsgCardSeg) -> Unit = {},
    segTime: (Long) -> String? = { null },
) = Point(MsgCards.POINT) {
    val face = card.face
    if (face != null) {
        TurnCard(card, face, fg, TurnSlots(text, media, file, bitmap), modifier, onRecord, now ?: rememberTick())
    } else if (card.segs.isNotEmpty()) {
        ConvView(card.segs.map { g -> ConvSeg(g.id, g.who ?: if (g.user) "我" else "Agent", g.at?.let(segTime), g.user, { segAvatar(g) }) { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { g.parts.forEach { Part(it, fg, text, media) } } } }, fg, modifier)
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

/**
 * 这一回合按网关原始顺序 (#15364): 说的话直接是正文 (气泡由消息行套, 同别的发言), 长正文不再折; 操作收成一行, 附件, 提示照旧, 主人补充靠右。
 * 进行中时下面一行写它此刻在做什么。字色跟气泡 (fg)。
 */
@Composable
private fun ColumnScope.TurnBody(card: MsgCard, face: MsgCardFace, fg: Color, slots: TurnSlots, now: Long) {
    val muted = fg.copy(alpha = MUTED_ALPHA)
    card.parts.forEach { p ->
        when {
            p is MsgCardPart.Note && p.ins != null -> TurnInsert(p, now)
            p is MsgCardPart.Media -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                MsgCards.runs(p.media).forEach { run -> if (run.size > 1) TurnAlbum(run, slots) else TurnMedia(run.first(), slots) }
            }
            else -> Part(p, fg, slots.text, slots.media)
        }
    }
    face.live?.let { live ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Spinner(ICON, muted)
            Box(Modifier.weight(1f, fill = false)) { Text(live, muted, SMALL_SP) }
            face.liveAt?.let { Text(MsgCards.timeText(it, now), muted, TIME_SP) }
        }
    }
}

/** 正文下方一行淡色小字 (#712 的卡头搬到这里, #15364): 状态词, "更新于", 执行记录; 小事实另起一行。 */
@Composable
private fun TurnMeta(face: MsgCardFace, fg: Color, onRecord: (() -> Unit)?, now: Long) {
    val muted = fg.copy(alpha = MUTED_ALPHA)
    val t = tone(face.tone)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KitTagChip(KitTag(face.label, t, live = face.live != null), t.color(muted))
            Text("${MsgCards.UPDATED} ${MsgCards.timeText(face.upd ?: face.at, now)}", muted, TIME_SP)
            if (onRecord != null && face.src != null) HxButton(MsgCards.RECORD, onRecord, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        if (face.facts.isNotEmpty()) Text(face.facts.joinToString("  ") { (l, v) -> "$l $v" }, muted, TIME_SP)
    }
}

private const val INSERT = "补充"
private const val INSERT_WHO = "有人"
// 补充气泡最宽占卡内宽度的比例, 同 Web max-w-[85%]; 字同聊天气泡正文
private const val INSERT_MAX = 0.85f
private const val INSERT_SP = 14

/**
 * 主人在回合中途的补充 (#805): 整段靠右 (#827, 同 Web TurnInsert), 头行 "名字 补充 时间" 右对齐,
 * 原话画成和自己发言同一种气泡 (kit liuliBubbleMaterial(mine) + 气泡外形), 最宽约 85%, 一直展开。
 */
@Composable
private fun TurnInsert(p: MsgCardPart.Note, now: Long) {
    val c = Aioa.colors
    val mat = liuliBubbleMaterial(mine = true)
    val clip = remember { LiuliBubbleClip(ChatGroup.Last, mine = true) }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(p.by ?: INSERT_WHO, c.text, TIME_SP, weight = FontWeight.Medium)
            Text(INSERT, c.textSecondary, TIME_SP)
            MsgCards.partTime(p.t, now)?.let { Text(it, c.textSecondary, TIME_SP) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Spacer(Modifier.weight(1f - INSERT_MAX))
            Box(Modifier.weight(INSERT_MAX, fill = false).background(mat.bg, clip).padding(horizontal = LiuliBubble.padH, vertical = LiuliBubble.padV)) {
                Text(p.text, mat.fg, INSERT_SP, maxLines = Int.MAX_VALUE)
            }
        }
    }
}

/**
 * 桥接回合 (#687, #15364 改): 回的话和群里别的发言一样画在消息气泡里 (GroupRoom 不再标 ChatMsg.card, 引用块由消息行画), 一眼看得见, 不收进卡;
 * 切点 ui.chat.turn.thread 包住整段 (同 Web TurnCardView)。
 */
@Composable
private fun TurnCard(card: MsgCard, face: MsgCardFace, fg: Color, slots: TurnSlots, modifier: Modifier, onRecord: (() -> Unit)?, now: Long) =
    Point(MsgCards.POINT_THREAD) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(BODY_GAP)) {
            TurnBody(card, face, fg, slots, now)
            TurnMeta(face, fg, onRecord, now)
        }
    }

private val RECORD_MAX_H = 560.dp
// 回合里各段的间距, 同 Web gap-2
private val BODY_GAP = 8.dp
// 气泡里的淡色小字: 气泡字色压淡
private const val MUTED_ALPHA = 0.62f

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
