package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.StillChat
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.FlatSwitch
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.HxContextBar
import com.hengxin.hxui.HxPageHeader
import com.hengxin.hxui.HxRisePage
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitInlineEdit
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.MessageMetrics
import com.hengxin.hxui.Point
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.pointerTap
import com.hengxin.hxui.rememberRiseAnchor
import kotlinx.coroutines.launch

// 议题内页与 @ 开成议题的画法 (#833, 同 Web 样图 f3 f4), 只依赖 kit 与 TopicModel: App 与截图测试画同一份

private val LABEL_W = 64.dp
private const val PLACEHOLDER = "点了写"

/**
 * 切点 ui.chat.topic.panel 的 core (新稿 v5 静): 议题内页顶上一条议题条 (编号, 标题, 状态, 验收进度), 点开从这一条长成议题页:
 * 证据链 (阶段, 负责人, 原话, 验收, 交付, 协作); 页头 ⋯ 开出原有的改字段 (分类, 状态, 目标, 现在, 来龙去脉, 结论, 引用, 关联, 参与)
 * 与改动记录 (每行可回退)。open 是议题页开没开, onToggle 开关它 (返回键与页头返回都关); group 是群名, atOf 按序号取那条的时间, onReassign 给了才有 换人。
 */
@Composable
fun TopicPanelView(
    t: Topic,
    open: Boolean,
    onToggle: () -> Unit,
    canEdit: Boolean,
    onSave: suspend (TopicField, String) -> Unit,
    onRef: (Long) -> Unit,
    onLink: (TopicLink) -> Unit,
    face: TopicFace,
    edits: List<TopicEdit>?,
    now: Long,
    onRevert: suspend (TopicEdit) -> Unit,
    people: String = "",
    threads: TopicThreadList? = null,
    loadThread: (suspend (String) -> List<ThreadEntryRow>)? = null,
    escalateThread: (suspend (String) -> Unit)? = null,
    group: String = "",
    atOf: (Long) -> Long? = { null },
    onReassign: (() -> Unit)? = null,
) = Point(Topics.POINT_PANEL) {
    StillChat {
        val bar = rememberRiseAnchor()
        HxContextBar("#${t.id}", t.title, TopicStill.status(t), progress = TopicStill.progress(t), anchor = bar, onClick = onToggle)
        RiseLayer(open, onToggle) {
            HxRisePage(open, anchor = bar) {
                TopicPage(t, now, canEdit, onSave, onRef, onLink, face, edits, onRevert, people, threads, loadThread, onBack = onToggle, escalateThread = escalateThread, group = group, atOf = atOf, onReassign = onReassign)
            }
        }
    }
}

/** 议题页 (新稿 v5 议题页 · 证据链): 页头 "#编号 标题" 与 "群名 · 开于 …", 证据链, 协作; 页头 ⋯ 开合 "卡片" 段与改动记录; 铺满, 由 TopicPanelView 从议题条长出来。 */
@Composable
fun TopicPage(
    t: Topic,
    now: Long,
    canEdit: Boolean,
    onSave: suspend (TopicField, String) -> Unit,
    onRef: (Long) -> Unit,
    onLink: (TopicLink) -> Unit,
    face: TopicFace,
    edits: List<TopicEdit>?,
    onRevert: suspend (TopicEdit) -> Unit,
    people: String,
    threads: TopicThreadList?,
    loadThread: (suspend (String) -> List<ThreadEntryRow>)?,
    onBack: () -> Unit,
    escalateThread: (suspend (String) -> Unit)? = null,
    group: String = "",
    atOf: (Long) -> Long? = { null },
    onReassign: (() -> Unit)? = null,
) = Column(Modifier.fillMaxSize().statusBarsPadding()) {
    var card by rememberSaveable(t.id) { mutableStateOf(false) }
    HxPageHeader("#${t.id} ${t.title}", sub = TopicStill.pageSub(group, t, now), onBack = onBack, onMore = { card = !card })
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = MessageMetrics.PAGE)) {
        val collab: (@Composable ColumnScope.() -> Unit)? = if (threads != null && !threads.empty && loadThread != null) ({ TopicThreadsView(threads, t.id, now, loadThread, escalateThread, t.track.acceptance, TopicStill.rounds(t)) }) else null
        TopicEvidence(t, now, onRef, { u -> onLink(TopicLink(Topics.KIND_URL, u)) }, face, collab, atOf, onReassign.takeIf { canEdit })
        TopicTreeBlock(t, now)
        if (card) {
            TopicCardFold(t, canEdit, onSave, onRef, onLink, face, people)
            if (!edits.isNullOrEmpty()) TopicEditsView(edits, now, canEdit, onRevert)
        }
        Spacer(Modifier.height(PAGE_END))
    }
}

private val PAGE_END = 24.dp

/** 子项与关卡 (#2543): 证据链下面直接露出, 不收进 "卡片"; 有才出。 */
@Composable
private fun TopicTreeBlock(t: Topic, now: Long) {
    val tree = TopicTree.view(t.tree)
    if (tree.gate != null || tree.rows.isNotEmpty()) Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tree.gate?.let { g -> PanelRow("关卡") { TopicGateLine(g, now) } }
        if (tree.rows.isNotEmpty()) PanelRow("子项") { TopicChildrenView(tree) }
    }
}

/** 原有的改字段, 收在证据链下面一段; 分类, 状态, 目标, 现在, 来龙去脉点了就地改, 引用点了回群流定位, 关联点了打开。 */
@Composable
private fun TopicCardFold(t: Topic, canEdit: Boolean, onSave: suspend (TopicField, String) -> Unit, onRef: (Long) -> Unit, onLink: (TopicLink) -> Unit, face: TopicFace, people: String) {
    val c = Aioa.colors
    KitFold("卡片", Topics.PANEL_NOTE, Modifier.padding(top = 16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PanelTag(t, canEdit) { onSave(TopicField.Tag, it) }
            PanelRow("状态") { TopicStateChips(t, canEdit, onSave) }
            PanelEdit("目标", t.card.goal, canEdit, false) { onSave(TopicField.Goal, it) }
            PanelEdit("现在", t.card.now.orEmpty(), canEdit && t.open, true) { onSave(TopicField.Now, it) }
            PanelEdit("来龙去脉", t.card.story.orEmpty(), canEdit, true) { onSave(TopicField.Story, it) }
            t.card.conclusion?.let { PanelRow("结论") { Text(it, c.text, 13, maxLines = Int.MAX_VALUE) } }
            if (t.card.refs.isNotEmpty()) PanelRow("引用") {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    t.card.refs.forEach { s -> Text("#$s", c.accent, 13, Modifier.pointerTap { onRef(s) }) }
                }
            }
            if (t.links.isNotEmpty()) PanelRow("关联") {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { t.links.forEach { l -> Text(l.label, c.accent, 13, Modifier.pointerTap { onLink(l) }) } }
            }
            val names = if (t.people.isNotEmpty()) Topics.peopleText(t) else people
            if (names.isNotEmpty()) PanelRow("参与") {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TopicFaces(t, face)
                    Text(names, c.textSecondary, 13, Modifier.weight(1f), maxLines = 2)
                }
            }
        }
    }
}

@Composable
private fun PanelRow(label: String, body: @Composable () -> Unit) = Row(verticalAlignment = Alignment.Top) {
    Text(label, Aioa.colors.textSecondary, 13, Modifier.width(LABEL_W))
    Column(Modifier.weight(1f)) { body() }
}

@Composable
private fun PanelEdit(label: String, value: String, enabled: Boolean, clearable: Boolean, onSave: suspend (String) -> Unit) = PanelRow(label) {
    KitInlineEdit(value, onSave, Modifier.fillMaxWidth(), allowEmpty = clearable, singleLine = false, placeholder = if (enabled) PLACEHOLDER else "", label = label, enabled = enabled, sizeSp = 13)
}

/** 主分类 (#1838, 同 Web TopicView 的 TagLine): 当前分类块 (没打的标 自动), 预设点一下就换, 也能就地写自己的; 清空回到按标题推断。 */
@Composable
private fun PanelTag(t: Topic, enabled: Boolean, onSave: suspend (String) -> Unit) = PanelRow("分类") {
    val scope = rememberCoroutineScope()
    val tag = com.hengxin.aioa.kit.TopicTags.of(t.title, t.tag)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            com.hengxin.aioa.kit.KitTopicTag(tag, androidx.compose.ui.text.TextStyle(fontSize = 13.sp))
            if (tag.auto) Text("自动", Aioa.colors.textSecondary, 12)
            if (enabled) com.hengxin.aioa.kit.TopicTags.presets.filter { it != t.tag }.forEach { name ->
                Text(name, Aioa.colors.accent, 13, Modifier.pointerTap { scope.launch { runCatching { onSave(name) } } })
            }
        }
        if (enabled) KitInlineEdit(t.tag?.takeIf { it !in com.hengxin.aioa.kit.TopicTags.presets }.orEmpty(), onSave, Modifier.fillMaxWidth(), allowEmpty = true, singleLine = true, placeholder = "自定义分类", label = "自定义分类", sizeSp = 13)
    }
}

/** 改动记录: 新的在上, 每行 "谁 改了 哪项", 次行改前 → 改后; 没被回退过的行尾 "回退"。 */
@Composable
fun TopicEditsView(edits: List<TopicEdit>, now: Long, canEdit: Boolean, onRevert: suspend (TopicEdit) -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<Long?>(null) }
    val undone = edits.mapNotNullTo(HashSet()) { it.reverted }
    KitFold("改动记录", "${edits.size} 条") {
        edits.sortedByDescending { it.id }.forEach { e ->
            val title = if (e.reverted != null) "${e.name} 回退了 ${e.field.text}" else "${e.name} 改了 ${e.field.text}"
            val can = canEdit && e.reverted == null && e.id !in undone
            KitRow(
                title, "${e.before} → ${e.after}", status = Topics.ago(e.at, now), subLines = 3,
                tags = if (e.id in undone) listOf(KitTag("已回退")) else emptyList(),
                end = if (!can) null else ({
                    HxButton("回退", {
                        busy = e.id
                        scope.launch { runCatching { onRevert(e) }.onFailure { kitToast("没回退: ${it.message}", error = true) }; busy = null }
                    }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Xs, icon = "undo-2", loading = busy == e.id)
                }),
            )
        }
    }
}

/** 议题内页输入框上方一行: "发到议题" 标签与议题名, 发出的消息带 topic。 */
@Composable
fun TopicSendLabel(title: String) = Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    KitTagChip(KitTag(Topics.SEND_LABEL, KitTone.Primary), Aioa.colors.accent)
    Text(title, Aioa.colors.textSecondary, 12, Modifier.weight(1f))
}

/** 切点 ui.chat.topic.compose: 输入框有 @Agent 时上方的 开成议题 开关 (默认关, 每人每群记住), 整行点也切换。 */
@Composable
fun TopicSwitchRow(on: Boolean, onChange: (Boolean) -> Unit) = Point(Topics.POINT_COMPOSE) {
    KitRow("开成议题", Topics.SWITCH_HINT, subLines = 2, end = { FlatSwitch(on) { onChange(it) } }, onClick = { onChange(!on) })
}

/** 选择态的底栏: 起点之后几条, 已选几条; 取消回普通输入, 下一步填标题与关联。 */
@Composable
fun TopicPickBar(after: Int, picked: Int, next: String, onCancel: () -> Unit, onNext: () -> Unit) = Point(Topics.POINT_COMPOSE) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(Topics.pickNote(after, picked), Aioa.colors.warning, 12, maxLines = 2)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("取消", onCancel, Modifier.weight(1f), variant = HxButtonVariant.Outline)
            HxButton(next, onNext, Modifier.weight(1f), icon = "chevron-right")
        }
    }
}

/**
 * 开议题的底部弹层内容 (开成议题 / 拉出议题 / 列表 新议题 同一份): 标题 (预填), 关联 (粘贴链接加一条, 群的 Git 项目自动带上), 主键。
 * onAdd 返回错误文案 (不是链接) 或 null。
 */
@Composable
fun ColumnScope.TopicCreateBody(
    heading: String,
    title: String,
    onTitle: (String) -> Unit,
    links: List<TopicLink>,
    onAdd: (String) -> String?,
    onRemove: (TopicLink) -> Unit,
    repo: String?,
    action: String,
    busy: Boolean,
    error: String?,
    onSubmit: () -> Unit,
) {
    val c = Aioa.colors
    var draft by remember { mutableStateOf("") }
    var linkErr by remember { mutableStateOf("") }
    val add = {
        val e = onAdd(draft)
        if (e != null) linkErr = e else { draft = ""; linkErr = "" }
    }
    SheetHeader(heading)
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(title, onTitle, label = "标题", placeholder = "这件事叫什么")
        Field(
            draft, { draft = it; linkErr = "" }, label = "关联", placeholder = "粘贴 issue / PR / 需求单 / 链接",
            hint = repo?.let { "群的 Git 项目 ${it.substringAfter("://")} 自动带上" }.orEmpty(), error = linkErr,
            end = { Icon("plus", c.accent, 18.dp, Modifier.pointerTap { if (draft.isNotBlank()) add() }) },
        )
        // 加上的关联列在输入框下面, 行尾 x 去掉
        if (links.isNotEmpty()) KitRowGroup {
            links.forEach { l -> KitRow(l.label, lead = { Icon("link", c.textSecondary, 16.dp) }, end = { Icon("x", c.textSecondary, 16.dp, Modifier.pointerTap { onRemove(l) }) }) }
        }
        error?.let { Text(it, c.danger, 12, maxLines = 3) }
        HxButton(action, onSubmit, Modifier.fillMaxWidth().padding(bottom = 12.dp), enabled = title.isNotBlank() && !busy, loading = busy)
    }
}

/** "放进议题…" 的弹层内容: 列进行中的议题, 点一个把这条消息加进它的引用 (原消息留在群流)。 */
@Composable
fun ColumnScope.TopicChooseBody(topics: List<Topic>?, now: Long, onPick: (Topic) -> Unit) {
    SheetHeader("放进议题")
    Text("这条消息加进议题卡的引用, 原消息留在群流", Aioa.colors.textSecondary, 12, Modifier.padding(horizontal = 20.dp), maxLines = 2)
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
        val open = topics?.filter { it.open }
        when {
            open == null -> com.hengxin.hxui.KitLoading(rows = 3)
            open.isEmpty() -> KitQuiet("没有进行中的议题。长按消息用 拉出议题 新开一个", icon = "topic")
            else -> KitRowGroup { open.forEach { t -> TopicRow(t, now) { onPick(t) } } }
        }
    }
}
