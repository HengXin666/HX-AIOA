package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.ChatPillFace
import com.hengxin.aioa.kit.ChatWorkPill
import com.hengxin.aioa.kit.KitOrbit
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.proto.AgentTodo
import com.hengxin.aioa.proto.AgentWork
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.ui.groupinfo.agentKitFace
import com.hengxin.aioa.ui.groupinfo.agentPhotoId
import com.hengxin.aioa.ui.groupinfo.agentSeed
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.ProgressBar
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.Spinner
import com.hengxin.hxui.Text
import com.hengxin.hxui.TopBarSquare
import com.hengxin.hxui.color
import com.hengxin.hxui.pointerTap

// 工作中胶囊的弹层与成员行里 Agent 在做的活 (#789, 切点 ui.chat.agent.work, 同 Web chat/AgentWork.tsx): 只依赖 kit 与 proto, App 与截图测试画同一份
const val POINT_WORK_PILL = "ui.chat.work.pill"
private val FACE = 40.dp
// 进度条定宽 (同 Web #799): 各行同长, 不随行尾标签变
private val BAR_W = 128.dp
private const val TITLE = "工作中"
private const val CLOSE = "关闭"
// 行尾 › (同成员页 Agent 行): 让人看出能点
private const val CHEVRON = "chevron-right"
private val CHEVRON_SIZE = 12.dp
// 次行字号: 第几步, 检查点, 清单
private const val SUB_SP = 12
// To Do 清单 (#827, 同 Web AgentTodo): 已做打勾, 待做空心虚线圈 (kit 图标表没有 circle), 正在做转圈; 收起行与项文字对齐
private const val TODO_CHECK = "check"
private const val TODO_OPEN = "circle-dashed"
private val TODO_ICON = 14.dp
private val TODO_GAP = 6.dp
private val TODO_ROW_GAP = 4.dp

/** 胶囊里的一个 Agent: text 是在线状态的一行 ("名字: 此刻动态" / "名字 工作中", 只有卡时为空), work 是它在本群做的活, running 是此刻在干活。 */
data class WorkPillRow(val id: String, val name: String, val text: String, val work: AgentWork?, val running: Boolean, val face: AgentFace = AgentFace())

/** 胶囊上那一行字 (同 Web ChatAgentRail): 一个写 "名字 工作中", 多个写 "N 个 Agent 工作中"; 各自在做什么在弹层里。 */
fun workPillLabel(rows: List<WorkPillRow>): String = if (rows.size == 1) "${rows[0].name} $TITLE" else "${rows.size} 个 Agent $TITLE"

/** 一个 Agent 的头像: 种子与画法同消息里 (agentKitFace / agentSeed, #1147)。 */
@Composable
internal fun WorkFace(r: WorkPillRow, size: Dp, photo: @Composable (String?) -> ImageBitmap?) =
    KitAvatar(agentSeed(r.face, r.id), size, agentKitFace(r.face, photo(agentPhotoId(r.face))))

/**
 * 输入框上方的工作中胶囊 (切点 ui.chat.work.pill 的入口, 同 Web ChatAgentRail): 头像各自套光环, 点开是 WorkPillView 弹层。
 * label (#1835, 云 Agent 消息版式 原位定位): 给了就写它 ("名字 工作中 · 跳到它的消息 ↓"), 点了由调用方直接跳到它最近那张卡, 不弹层。
 */
@Composable
fun WorkPill(rows: List<WorkPillRow>, onClick: () -> Unit, photo: @Composable (String?) -> ImageBitmap? = { null }, label: String? = null) {
    val faces = rows.map { r -> ChatPillFace(agentSeed(r.face, r.id), agentKitFace(r.face, photo(agentPhotoId(r.face))), r.running) }
    ChatWorkPill(faces, label ?: workPillLabel(rows), onClick)
}

private fun toneOf(t: FaceTag): KitTone = KitTone.entries.firstOrNull { it.key == t.tone } ?: KitTone.Default

/** 状态标签 (工作中 蓝且呼吸, 需要你看 黄)。 */
fun workTag(w: AgentWork, t: FaceTag = w.state): KitTag = KitTag(t.text, toneOf(t), live = AgentWorks.live(w))

/** 细进度条, 按正在做的第 n/m 步填 (与文字一致), 与状态同色, 各行同宽; offline 时行尾写离线, 条用中性色。 */
@Composable
fun AgentWorkBar(w: AgentWork, modifier: Modifier = Modifier, offline: Boolean = false) {
    val r = w.fill ?: return
    val tone = if (offline) KitTone.Muted else toneOf(w.state)
    Box(modifier.width(BAR_W)) { ProgressBar(r, tone.color(Aioa.colors.text)) }
}

/** 弹层一行的下半: #N 标题 (最多两行, 点了开 issue; 没 issue 且标题就是步骤名时不重复), 细进度条与 "第 n/m 步 · 步骤名" (#879), 有 PR 时行尾 #PR (点了开 PR); 有计划项时下面是 To Do 清单 (#827, 代替当前那步一行), 最下一行最近检查点或此刻动态。 */
@Composable
fun AgentWorkDetail(w: AgentWork) {
    val c = Aioa.colors
    val uri = LocalUriHandler.current
    Point(AgentWorks.POINT) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (AgentWorks.showTitle(w)) Text(w.title, c.text, 13, w.url?.let { u -> Modifier.pointerTap { uri.openUri(u) } } ?: Modifier, weight = FontWeight.Medium, maxLines = 2)
            // 第几步加步骤名整句写出, 窄弹层里换行不截断 (#879 验收, 同 Web)
            w.step?.let { Text(it, c.text, SUB_SP, maxLines = 2) }
            if (w.step != null || w.pr != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AgentWorkBar(w)
                Spacer(Modifier.weight(1f))
                w.pr?.let { p -> HxButton("#${p.number}", { uri.openUri(p.url) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "git-pull-request") }
            }
            if (w.todo.isNotEmpty()) AgentTodoList(w.todo)
            w.note?.let { Text(it, c.textSecondary, SUB_SP) }
        }
    }
}

/** To Do 清单: 已做打勾成功色, 字淡; 正在做转圈, 字加粗; 待做空心圈, 字淡; 项多时上下各一行 "已做 N 项" / "还有 N 项"。 */
@Composable
fun AgentTodoList(todo: List<AgentTodo>) {
    val c = Aioa.colors
    val win = AgentWorks.window(todo)
    val fold = Modifier.padding(start = TODO_ICON + TODO_GAP)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(TODO_ROW_GAP)) {
        if (win.before > 0) Text("已做 ${win.before} 项", c.textSecondary, SUB_SP, fold)
        win.items.forEach { t ->
            val now = t.state == AgentWorks.TODO_NOW
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(TODO_GAP)) {
                when (t.state) {
                    AgentWorks.TODO_DONE -> Icon(TODO_CHECK, c.success, TODO_ICON)
                    AgentWorks.TODO_NOW -> Spinner(TODO_ICON, c.info)
                    else -> Icon(TODO_OPEN, c.textSecondary, TODO_ICON)
                }
                Text(t.text, if (now) c.text else c.textSecondary, SUB_SP, weight = if (now) FontWeight.Medium else FontWeight.Normal)
            }
        }
        if (win.after > 0) Text("还有 ${win.after} 项", c.textSecondary, SUB_SP, fold)
    }
}

/**
 * 切点 ui.chat.work.pill 的弹层内容 (#773 #789, 同 Web ChatAgentRail): 每个在干活或卡在做 / 需要你看的 Agent 一行, 头像, 名字, 行尾状态标签;
 * 有活时下面是 AgentWorkDetail, 没有时次行写此刻动态; 行尾 ›, 点一行开和它的临时对话。App 用 KitOverlay 底部弹层包它。
 */
@Composable
fun WorkPillView(rows: List<WorkPillRow>, onOpen: ((WorkPillRow) -> Unit)?, onClose: () -> Unit, modifier: Modifier = Modifier, photo: @Composable (String?) -> ImageBitmap? = { null }) {
    Point(POINT_WORK_PILL) {
        Column(modifier.fillMaxWidth()) {
            SheetHeader(TITLE, action = { TopBarSquare("x", onClose, label = CLOSE) })
            KitRowGroup(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                rows.forEach { r ->
                    val w = r.work
                    val detail: (@Composable ColumnScope.() -> Unit)? = if (w == null) null else ({ AgentWorkDetail(w) })
                    val open: (() -> Unit)? = if (onOpen == null) null else ({ onOpen(r) })
                    KitRow(
                        r.name, if (w == null) AgentWorks.railSub(r.text.removePrefix(r.name).trimStart(':', '：', ' ')) else "",
                        subLines = 2, tags = listOfNotNull(w?.let(::workTag)),
                        lead = { KitOrbit(r.running) { WorkFace(r, FACE, photo) } },
                        end = if (open == null) null else ({ Icon(CHEVRON, Aioa.colors.textSecondary, CHEVRON_SIZE) }),
                        below = detail,
                        onClick = open,
                    )
                }
            }
        }
    }
}
