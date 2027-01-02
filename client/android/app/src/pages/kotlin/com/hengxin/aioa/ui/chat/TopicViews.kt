package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.proto.RailWorker
import com.hengxin.aioa.proto.RailWorkers
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Card
import com.hengxin.hxui.Dot
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.Text
import com.hengxin.hxui.color
import com.hengxin.hxui.pointerTap

// 议题 (#833) 在群流与列表里的画法, 只依赖 kit 与本包的 TopicModel: App 与截图测试画同一份 (同 Web 样图 docs/design/mockups/topic.html f1 f2)

/** 头像由调用方画 (App 走 PersonFace / Agent 头像, 截图走 KitAvatar)。 */
typealias TopicFace = @Composable (TopicPerson, Dp) -> Unit

private val FACE = 18.dp
private const val FACES_SHOWN = 3
private val FACE_OVERLAP = (-6).dp

/** 状态标签的语义色: 进行中主色, 已结成功色, 放弃次要色。 */
@Composable
fun topicTone(s: TopicStatus): Color = when (s) {
    TopicStatus.Open -> Aioa.colors.accent
    TopicStatus.Done -> Aioa.colors.success
    TopicStatus.Dropped -> Aioa.colors.textSecondary
}

@Composable
fun TopicStatusTag(s: TopicStatus) = KitTagChip(KitTag(s.text, if (s == TopicStatus.Open) KitTone.Primary else KitTone.Muted), topicTone(s))

/** 参与者头像叠成一排 (至多 3 个), 后面写人数; 没给参与者时不画。 */
@Composable
fun TopicFaces(t: Topic, face: TopicFace) {
    if (t.people.isEmpty()) return
    // 头像叠一点, 同 Web 样图 (负间距只是叠放, 不画边框)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(FACE_OVERLAP)) {
        t.people.take(FACES_SHOWN).forEach { p -> face(p, FACE) }
    }
}

/**
 * 切点 ui.chat.topic.card 的 core: 群流里的议题卡 (end 为结论卡)。卡头 图标 + 标题 + 状态; 进行中写 目标 / 现在, 已结的卡与结论卡写结论;
 * 卡脚 参与者, 条数, 多久前, 右边 "进入议题 ›" (已结 "看过程 ›", 同 Web topicFace, #1086); 有收进的消息时最下面一行 "N 条已收进议题, 展开"。
 */
@Composable
fun TopicCardView(t: Topic, end: Boolean, now: Long, unfolded: Boolean, onOpen: () -> Unit, onFold: () -> Unit, face: TopicFace) = Point(Topics.POINT_CARD) {
    val c = Aioa.colors
    // Card 自带内边距与 8dp 行距, 这里不再套一层 padding
    Card(Modifier.fillMaxWidth(), onClick = onOpen) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(if (t.open) "topic" else if (t.status == TopicStatus.Done) "circle-check" else "ban", topicTone(t.status), 18.dp)
                Text(t.title, c.text, 15, Modifier.weight(1f), weight = FontWeight.SemiBold, maxLines = 2)
                TopicStatusTag(t.status)
            }
            if (end || !t.open) TopicLine("结论", t.card.conclusion ?: t.card.goal)
            else {
                TopicLine("目标", t.card.goal)
                t.card.now?.let { TopicLine("现在", it) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TopicFaces(t, face)
                Text(Topics.facts(t, now), c.textSecondary, 12, Modifier.weight(1f), maxLines = 2)
                Text(if (end || !t.open) "看过程" else "进入议题", c.accent, 13, weight = FontWeight.Medium)
                Icon("chevron-right", c.accent, 14.dp)
            }
            if (!end && t.collected.isNotEmpty()) Row(
                Modifier.fillMaxWidth().pointerTap(onFold).padding(top = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(if (unfolded) "chevron-up" else "chevron-down", c.textSecondary, 14.dp)
                Text(Topics.foldText(t.collected.size, unfolded), c.textSecondary, 12)
            }
        }
    }
}

@Composable
private fun TopicLine(label: String, text: String) = Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Text("$label:", Aioa.colors.textSecondary, 13)
    Text(text, Aioa.colors.text, 13, Modifier.weight(1f), maxLines = 3)
}

/** 群顶栏的 "议题 N" 胶囊 (N 为进行中的个数), 点了进议题列表。 */
@Composable
fun TopicEntry(open: Int, onClick: () -> Unit) =
    HxButton(Topics.entryText(open), onClick, Modifier.padding(end = 4.dp), variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "topic")

/**
 * 切点 ui.chat.topic.list 的 core: 议题列表 (群顶栏 "议题 N" 与群信息 "议题" 行进来是同一页)。顶上筛选 进行中 / 已结 / 全部 带个数;
 * 每行 状态点 + 标题, 次行 "现在" (已结写结论), 再一行 参与 · 条数 · 多久前; 四态: 加载骨架, 出错重试, 空 (分清筛选造成的空), 有内容;
 * 取到后最下面 "未归类" 一组 (没挂议题的派活, 切点 ui.chat.topic.unsorted)。
 */
@Composable
fun TopicListView(topics: List<Topic>?, error: String?, filter: TopicFilter, onFilter: (TopicFilter) -> Unit, now: Long, onOpen: (Topic) -> Unit, onRetry: () -> Unit, rail: TopicRail? = null, unsorted: List<TopicUnsorted> = emptyList(), onAttach: ((TopicUnsorted) -> Unit)? = null, onNew: () -> Unit) = Point(Topics.POINT_LIST) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val all = topics.orEmpty()
        KitChips(TopicFilter.entries, { it == filter }, { it.text }, onFilter, count = { f -> if (topics == null || f == TopicFilter.All) null else Topics.count(all, f) })
        when {
            topics == null && error != null -> KitError(error, title = "议题没取到", onRetry = onRetry)
            topics == null -> KitLoading(rows = 4)
            all.isEmpty() -> KitQuiet("这个群还没有议题。在群里 @Agent 时打开 开成议题, 或点右上 新议题", icon = "topic", action = { HxButton("新议题", onNew, size = HxButtonSize.Sm, icon = "plus") })
            else -> {
                val shown = Topics.filter(all, filter)
                if (shown.isEmpty()) KitQuiet(if (filter == TopicFilter.Open) "没有进行中的议题" else "还没有结束的议题", icon = "topic", action = { HxButton("看全部", { onFilter(TopicFilter.All) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm) })
                else KitRowGroup {
                    shown.forEach { t ->
                        val workers = if (t.open && rail != null) rail.workers(t) else emptyList()
                        TopicRow(t, now, if (workers.isEmpty() || rail == null) null else { { TopicRailWorkers(workers, rail.open(t), { rail.toggle(t) }, rail.face) } }) { onOpen(t) }
                    }
                }
            }
        }
        if (topics != null) TopicUnsortedView(unsorted, onAttach)
    }
}

/** 切点 ui.chat.topic.unsorted 的 core (同 Web TopicRail UnsortedGroup): 议题列表下 "未归类" 一组, 本群没挂议题的派活, 次行照画服务端状态句; 不自动开议题, 行尾 挂到议题 (#2594); 没有不画。 */
@Composable
fun TopicUnsortedView(items: List<TopicUnsorted>, onAttach: ((TopicUnsorted) -> Unit)? = null) {
    if (items.isEmpty()) return
    Point(Topics.POINT_UNSORTED) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SectionTitle(Topics.UNSORTED_TITLE, count = items.size)
            Text(Topics.UNSORTED_HINT, Aioa.colors.textSecondary, 12)
            KitRowGroup {
                items.forEach { u ->
                    key(u.gid) {
                        KitRow(u.name, u.line, lead = { GlassGlyph("inbox") }, end = onAttach?.let { a -> { HxButton(Topics.UNSORTED_ATTACH, { a(u) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm) } })
                    }
                }
            }
        }
    }
}

/** 挂到议题… 的弹层内容 (#2594, 同 Web UnsortedAttach): 第一行 新议题…, 下面列本群进行中的议题, 点一个把这条派活收进去。 */
@Composable
fun ColumnScope.UnsortedAttachBody(item: TopicUnsorted, topics: List<Topic>?, now: Long, onNew: () -> Unit, onPick: (Topic) -> Unit) {
    SheetHeader(Topics.UNSORTED_ATTACH)
    Text(Topics.attachNote(item.name), Aioa.colors.textSecondary, 12, Modifier.padding(horizontal = 20.dp), maxLines = 2)
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
        val open = topics?.filter { it.open }
        if (open == null) com.hengxin.hxui.KitLoading(rows = 3)
        else KitRowGroup {
            KitRow(Topics.UNSORTED_ATTACH_NEW, lead = { GlassGlyph("plus") }, onClick = onNew)
            open.forEach { t -> TopicRow(t, now) { onPick(t) } }
        }
    }
}

/** 议题列表的一行; below 常驻在文字下面 (进行中议题的 "N 个在干活")。 */
@Composable
fun TopicRow(t: Topic, now: Long, below: (@Composable ColumnScope.() -> Unit)? = null, onClick: () -> Unit) =
    KitRow(t.title, Topics.line(t), tags = listOf(KitTag(t.status.text, if (t.open) KitTone.Primary else if (t.status == TopicStatus.Done) KitTone.Success else KitTone.Muted)), status = Topics.facts(t, now), dim = !t.open, subLines = 2, onClick = onClick, below = below)

/** 议题列表里 "N 个在干活" 的数据与开合 (切点 ui.chat.topic.rail): workers 给一个进行中议题里在干活的, open 是它展开了没有, toggle 开合, face 画头像。 */
class TopicRail(val workers: (Topic) -> List<RailWorker>, val open: (Topic) -> Boolean, val toggle: (Topic) -> Unit, val face: TopicFace)

private val RAIL_FACE = 20.dp
private val RAIL_ICON = 14.dp
private const val RAIL_SP = 12

private fun railTone(t: FaceTag): KitTone = KitTone.entries.firstOrNull { it.key == t.tone } ?: KitTone.Default

/**
 * 切点 ui.chat.topic.rail 的 core (#1282, 同 Web topic/RailWorkers.tsx): 进行中议题行下常驻; 默认收起 (RailWorkers.OPEN, #30230), 只露 › + 一排状态色点 + "N 个在干活";
 * 点开后每个 Agent 一行: 头像, 名字, 行尾状态标签, 下面当前进度一行与细进度条 (AgentWorkBar)。点这一行只开合, 不进议题。
 */
@Composable
fun TopicRailWorkers(workers: List<RailWorker>, open: Boolean, onToggle: () -> Unit, face: TopicFace) = Point(RailWorkers.POINT) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.pointerTap(onToggle), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(if (open) "chevron-down" else "chevron-right", c.textSecondary, RAIL_ICON)
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) { workers.forEach { w -> Dot(railTone(w.state).color(c.text)) } }
            Text(RailWorkers.label(workers.size), c.textSecondary, RAIL_SP)
        }
        if (open) workers.forEach { w -> RailWorkerRow(w, face) }
    }
}

@Composable
private fun RailWorkerRow(w: RailWorker, face: TopicFace) {
    val c = Aioa.colors
    val tone = railTone(w.state)
    Row(Modifier.fillMaxWidth().padding(start = RAIL_ICON / 2), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        face(TopicPerson(w.id, w.name, agent = true), RAIL_FACE)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(w.name, c.text, 13, Modifier.weight(1f), weight = FontWeight.Medium)
                KitTagChip(KitTag(w.state.text, tone, live = w.live), tone.color(c.textSecondary))
            }
            if (w.line.isNotEmpty()) Text(w.line, c.textSecondary, RAIL_SP, maxLines = 2)
            w.work?.let { AgentWorkBar(it) }
        }
    }
}
