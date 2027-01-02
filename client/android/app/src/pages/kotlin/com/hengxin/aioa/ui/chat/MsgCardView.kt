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
import com.hengxin.aioa.kit.LocalStillRoom
import com.hengxin.hxui.HxFootnote
import com.hengxin.hxui.HxLive
import com.hengxin.hxui.HxMessageActions
import com.hengxin.hxui.HxResult
import com.hengxin.hxui.HxResultList
import com.hengxin.hxui.HxStep
import com.hengxin.hxui.HxStepState
import com.hengxin.hxui.HxTextAction
import com.hengxin.hxui.HxTrace
import com.hengxin.aioa.kit.LiuliBubble
import com.hengxin.aioa.kit.LiuliBubbleClip
import com.hengxin.aioa.kit.liuliBubbleMaterial
import com.hengxin.hxui.Point
import com.hengxin.hxui.Spinner
import com.hengxin.hxui.Text
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardConv
import com.hengxin.aioa.proto.MsgCardFace
import com.hengxin.aioa.proto.MsgCardFile
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardSeg
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.MsgCardTail
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.color
import com.hengxin.hxui.pointerTap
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
        // 服务端标了 fold 的长正文默认收起 (#30230, 同 Web Part); 回合卡里不折, 由 TurnBody 直接画
        is MsgCardPart.Md -> if (p.fold) FoldText { text(p.text) } else text(p.text)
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
    now: Long? = null,
    // 分段卡片 (#861) 每段的头像与时间, 由调用方画 (我那段是账号头像, Agent 段是品牌)
    segAvatar: @Composable (MsgCardSeg) -> Unit = {},
    segTime: (Long) -> String? = { null },
    // 回合卡里补充气泡的头像 (#29821): uid 是补充人 (旧卡没有为 null, 调用方按主人画), 由调用方画账号头像
    insAvatar: @Composable (uid: String?, name: String) -> Unit = { _, _ -> },
    // 看对话 (#2120 一): 卡上盖了 conv 且调用方给了去处才出键; 截图测试与信息流不给
    onConv: ((MsgCardConv, MsgCardFace) -> Unit)? = null,
) = Point(MsgCards.POINT) {
    val face = card.face
    if (face != null) {
        TurnCard(card, face, fg, TurnSlots(text, media, file, bitmap, insAvatar), modifier, now ?: rememberTick(), onConv)
    } else if (card.segs.isNotEmpty()) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ConvView(card.segs.map { g -> ConvSeg(g.id, g.who ?: if (g.user) "我" else "Agent", g.at?.let(segTime), g.user, { segAvatar(g) }) { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { g.parts.forEach { Part(it, fg, text, media) } } } }, fg)
            // 通知群的会话卡 (#1835): 一段段对话之后, 卡尾接并进来的通知小字 (同 Web SegTail)
            if (card.tail.isNotEmpty()) Point(MsgCards.POINT_TAIL) { TailBox(fg) { TailNotes(card.tail, fg, now ?: rememberTick()) } }
        }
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
    val insAvatar: @Composable (String?, String) -> Unit,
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
 * 此刻在做什么写在卡尾 (TurnTail)。字色跟气泡 (fg)。
 */
@Composable
private fun ColumnScope.TurnBody(card: MsgCard, face: MsgCardFace, fg: Color, slots: TurnSlots, now: Long) {
    card.parts.forEach { p ->
        when {
            p is MsgCardPart.Note && p.ins != null -> TurnInsert(p, now, slots.insAvatar)
            p is MsgCardPart.Md -> slots.text(p.text)
            p is MsgCardPart.Media -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                MsgCards.runs(p.media).forEach { run -> if (run.size > 1) TurnAlbum(run, slots) else TurnMedia(run.first(), slots) }
            }
            else -> Part(p, fg, slots.text, slots.media)
        }
    }
}

/** 卡尾小字 (#1835): 原来单发的通知 (已回复 / 出错 / 收到补充) 一行一条, 前面是时间 (同 Web TailNotes)。 */
@Composable
private fun TailNotes(tail: List<MsgCardTail>, fg: Color, now: Long) {
    val muted = fg.copy(alpha = MUTED_ALPHA)
    tail.forEach { t ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(MsgCards.timeText(t.at, now), muted, TIME_SP)
            Box(Modifier.weight(1f, fill = false)) { Text(t.text, if (t.tone == "danger") KitTone.Danger.color(muted) else muted, TIME_SP, maxLines = Int.MAX_VALUE) }
        }
    }
}

/** 卡尾那一块的框 (同 Web turn-tail: 细描边, 圆角, 淡色小字)。 */
@Composable
private fun TailBox(fg: Color, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.border(1.dp, fg.copy(alpha = TAIL_BORDER_ALPHA), RoundedCornerShape(6.dp)).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp), content = content,
    )
}

/**
 * 卡尾一块 (#1835, 切点 ui.chat.turn.tail, 同 Web TurnCardView 的 turn-tail): 首行 状态 · 此刻在做什么 · 时间, 下面是并进来的通知小字与小事实;
 * 执行记录已去掉。时间与动态都是服务端盖的字段, 这里只读。
 */
@Composable
private fun TurnTail(card: MsgCard, face: MsgCardFace, fg: Color, now: Long, onConv: ((MsgCardConv, MsgCardFace) -> Unit)?) = Point(MsgCards.POINT_TAIL) {
    val muted = fg.copy(alpha = MUTED_ALPHA)
    val t = tone(face.tone)
    val at = if (face.live != null) face.liveAt ?: face.upd ?: face.at else face.upd ?: face.at
    TailBox(fg) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KitTagChip(KitTag(face.label, t, live = face.live != null), t.color(muted))
            face.live?.let { live ->
                Spinner(ICON, muted)
                Box(Modifier.weight(1f, fill = false)) { Text(live, muted, TIME_SP) }
            }
            Text(MsgCards.timeText(at, now), muted, TIME_SP)
            // 看对话 ↗ (#2120 一, 同 Web data-turn-conv): 首行右端, 只给盖了 conv 的桥接回合
            val conv = face.conv
            if (conv != null && onConv != null) {
                Spacer(Modifier.weight(1f))
                Point(MsgCards.POINT_OPEN_CONV) { Text("${MsgCards.CONV_TITLE} ↗", muted, TIME_SP, Modifier.pointerTap { onConv(conv, face) }) }
            }
        }
        TailNotes(card.tail, fg, now)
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
 * 原话画成和自己发言同一种气泡 (kit liuliBubbleMaterial(mine) + 气泡外形), 最宽约 85%, 一直展开; 气泡右边画补充人头像 (#29821, 同群里自己发言)。
 */
@Composable
private fun TurnInsert(p: MsgCardPart.Note, now: Long, avatar: @Composable (String?, String) -> Unit) {
    val c = Aioa.colors
    val mat = liuliBubbleMaterial(mine = true)
    val clip = remember { LiuliBubbleClip(ChatGroup.Last, mine = true) }
    val name = p.by ?: INSERT_WHO
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(name, c.text, TIME_SP, weight = FontWeight.Medium)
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
        avatar(p.uid, name)
    }
}

/** 静 (v5) 的补充: 头行 "名字 补充 时间" 靠右, 原话是自己发言那种次面胶囊 (HxMine), 不用强调色气泡, 不画头像。 */
@Composable
private fun StillInsert(p: MsgCardPart.Note, now: Long) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(p.by ?: INSERT_WHO, c.textSecondary, TIME_SP, weight = FontWeight.Medium)
            Text(INSERT, c.textSecondary, TIME_SP)
            MsgCards.partTime(p.t, now)?.let { Text(it, c.textSecondary, TIME_SP) }
        }
        com.hengxin.hxui.HxMine(p.text)
    }
}

/**
 * 桥接回合 (#687, #15364 改): 回的话和群里别的发言一样画在消息气泡里 (GroupRoom 不再标 ChatMsg.card, 引用块由消息行画), 一眼看得见, 不收进卡;
 * 切点 ui.chat.turn.thread 包住整段 (同 Web TurnCardView)。
 */
@Composable
private fun TurnCard(card: MsgCard, face: MsgCardFace, fg: Color, slots: TurnSlots, modifier: Modifier, now: Long, onConv: ((MsgCardConv, MsgCardFace) -> Unit)?) =
    Point(MsgCards.POINT_THREAD) {
        if (LocalStillRoom.current) StillTurn(card, face, fg, slots, modifier, now, onConv)
        else Column(modifier, verticalArrangement = Arrangement.spacedBy(BODY_GAP)) {
            TurnBody(card, face, fg, slots, now)
            TurnTail(card, face, fg, now, onConv)
        }
    }

// 回合里各段的间距, 同 Web gap-2
private val BODY_GAP = 8.dp
// 气泡里的淡色小字: 气泡字色压淡
private const val MUTED_ALPHA = 0.62f
// 卡尾框的描边: 气泡字色更淡
private const val TAIL_BORDER_ALPHA = 0.22f

// 回合落定 (服务端 turnFace 的 success) 后等的是议题验收, 不写时间 (同 v5)
private const val SETTLED_TONE = "success"
private const val SETTLED_NEXT = "待验收"
private val PROGRESS = Regex("""(\d+)\s*/\s*(\d+)""")
// 一个或几个 "数 单位" (单位 1~2 个字, 不含 / 与 #): 用时, 段数, 条数这类
private val QUANTITY = Regex("""\d+(\.\d+)?\s*[^\s\d/#]{1,2}(\s+\d+(\.\d+)?\s*[^\s\d/#]{1,2})*""")

/** 卡上一条小事实 -> 交付块一行: "#2433 评审中" 拆成标题与状态, 只有进度 ("2/3") 时是状态, 没满时带转圈; 数量 ("1 段", "2 分 52 秒") 不拆, 单位贴着数。 */
internal fun stillResult(fact: Pair<String, String>): HxResult {
    val (label, value) = fact
    if (QUANTITY.matches(value.trim())) return HxResult(label, value.trim(), "")
    val cut = value.lastIndexOf(' ')
    val title = if (cut > 0) value.substring(0, cut) else ""
    val status = if (cut > 0) value.substring(cut + 1) else value
    val p = PROGRESS.matchEntire(status)
    return HxResult(label, title, status, running = p != null && p.groupValues[1].toInt() < p.groupValues[2].toInt())
}

private fun stillStep(status: String) = when (status) {
    MsgCards.RUNNING -> HxStepState.Running
    MsgCards.ERROR -> HxStepState.Failed
    else -> HxStepState.Done
}

/**
 * 静排法的回合 (#2559, 新稿 v5): 在做时说的话下面一行转圈的那一步 (第 n 步，共 m 步); 落定的回合不出步骤行, 有步骤出错才出 "N 步操作";
 * 说的话, 附件, 补充照原顺序不套框; 小事实 (PR, CI) 收成交付块, 落定写 "回合落定 · 待验收" (验收在议题上, 回合不算完成), 看对话 ↗ 照旧。
 */
@Composable
private fun StillTurn(card: MsgCard, face: MsgCardFace, fg: Color, slots: TurnSlots, modifier: Modifier, now: Long, onConv: ((MsgCardConv, MsgCardFace) -> Unit)?) {
    val steps = card.parts.filterIsInstance<MsgCardPart.Steps>().flatMap { it.steps }
    val at = steps.indexOfFirst { it.status == MsgCards.RUNNING }
    val live = face.live?.let { HxLive(it, if (at >= 0) "第 ${at + 1} 步，共 ${steps.size} 步" else null) }
    val trace: @Composable (Modifier) -> Unit = { m ->
        if (steps.isNotEmpty() || live != null) HxTrace(MsgCards.stepsTitle(steps), steps.map { HxStep(it.name, it.summary, state = stillStep(it.status)) }, m, live = live)
    }
    Column(modifier.fillMaxWidth()) {
        // 还在做时转圈的那一步跟在说的话下面 (同 v5); 落定的只在有步骤出错时把步骤一行放正文上面
        if (live == null && steps.any { it.status == MsgCards.ERROR }) trace(Modifier)
        Column(verticalArrangement = Arrangement.spacedBy(BODY_GAP)) {
            card.parts.forEach { p ->
                when {
                    p is MsgCardPart.Steps -> Unit
                    p is MsgCardPart.Note && p.ins != null -> StillInsert(p, now)
                    p is MsgCardPart.Md -> slots.text(p.text)
                    p is MsgCardPart.Media -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        MsgCards.runs(p.media).forEach { run -> if (run.size > 1) TurnAlbum(run, slots) else TurnMedia(run.first(), slots) }
                    }
                    else -> Part(p, fg, slots.text, slots.media)
                }
            }
        }
        if (live != null) trace(Modifier.padding(top = BODY_GAP))
        Point(MsgCards.POINT_TAIL) {
            val stamp = if (face.live != null) face.liveAt ?: face.upd ?: face.at else face.upd ?: face.at
            if (face.facts.isNotEmpty()) HxResultList(face.facts.map(::stillResult))
            if (face.live == null) HxFootnote("${face.label} · ${if (face.tone == SETTLED_TONE) SETTLED_NEXT else MsgCards.timeText(stamp, now)}")
            card.tail.forEach { t -> HxFootnote("${MsgCards.timeText(t.at, now)}  ${t.text}") }
            val conv = face.conv
            if (conv != null && onConv != null) Point(MsgCards.POINT_OPEN_CONV) {
                HxMessageActions(listOf(HxTextAction("${MsgCards.CONV_TITLE} ↗") { onConv(conv, face) }))
            }
        }
    }
}
