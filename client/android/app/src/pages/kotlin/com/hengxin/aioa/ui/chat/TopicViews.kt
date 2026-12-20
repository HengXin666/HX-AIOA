package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap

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
 * 切点 ui.chat.topic.card 的 core: 群流里的议题卡 (end 为结论卡)。卡头 图标 + 标题 + 状态; 进行中写 目标 / 现在, 结论卡写结论;
 * 卡脚 参与者, 条数, 多久前, 右边 "进入议题 ›" (结论卡 "看过程 ›"); 有收进的消息时最下面一行 "N 条已收进议题, 展开"。
 */
@Composable
fun TopicCardView(t: Topic, end: Boolean, now: Long, unfolded: Boolean, onOpen: () -> Unit, onFold: () -> Unit, face: TopicFace) = Point(Topics.POINT_CARD) {
    val c = Aioa.colors
    // Card 自带内边距与 8dp 行距, 这里不再套一层 padding
    Card(Modifier.fillMaxWidth(), onClick = onOpen) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(if (end && t.status == TopicStatus.Done) "circle-check" else if (end) "ban" else "messages-square", topicTone(t.status), 18.dp)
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
                Text(if (end) "看过程" else "进入议题", c.accent, 13, weight = FontWeight.Medium)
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
    HxButton(Topics.entryText(open), onClick, Modifier.padding(end = 4.dp), variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "messages-square")

/**
 * 切点 ui.chat.topic.list 的 core: 议题列表 (群顶栏 "议题 N" 与群信息 "议题" 行进来是同一页)。顶上筛选 进行中 / 已结 / 全部 带个数;
 * 每行 状态点 + 标题, 次行 "现在" (已结写结论), 再一行 参与 · 条数 · 多久前; 四态: 加载骨架, 出错重试, 空 (分清筛选造成的空), 有内容。
 */
@Composable
fun TopicListView(topics: List<Topic>?, error: String?, filter: TopicFilter, onFilter: (TopicFilter) -> Unit, now: Long, onOpen: (Topic) -> Unit, onRetry: () -> Unit, onNew: () -> Unit) = Point(Topics.POINT_LIST) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val all = topics.orEmpty()
        KitChips(TopicFilter.entries, { it == filter }, { it.text }, onFilter, count = { f -> if (topics == null || f == TopicFilter.All) null else Topics.count(all, f) })
        when {
            topics == null && error != null -> KitError(error, title = "议题没取到", onRetry = onRetry)
            topics == null -> KitLoading(rows = 4)
            all.isEmpty() -> KitQuiet("这个群还没有议题。在群里 @Agent 时打开 开成议题, 或点右上 新议题", icon = "messages-square", action = { HxButton("新议题", onNew, size = HxButtonSize.Sm, icon = "plus") })
            else -> {
                val shown = Topics.filter(all, filter)
                if (shown.isEmpty()) KitQuiet(if (filter == TopicFilter.Open) "没有进行中的议题" else "还没有结束的议题", icon = "messages-square", action = { HxButton("看全部", { onFilter(TopicFilter.All) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm) })
                else KitRowGroup { shown.forEach { t -> TopicRow(t, now) { onOpen(t) } } }
            }
        }
    }
}

@Composable
fun TopicRow(t: Topic, now: Long, onClick: () -> Unit) =
    KitRow(t.title, Topics.line(t), tags = listOf(KitTag(t.status.text, if (t.open) KitTone.Primary else if (t.status == TopicStatus.Done) KitTone.Success else KitTone.Muted)), status = Topics.facts(t, now), dim = !t.open, subLines = 2, onClick = onClick)
