package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BusEmpty
import com.hengxin.aioa.kit.BusSize
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.ChatApprovalCard
import com.hengxin.aioa.kit.DropMenu
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.MenuEntry
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TrayHead
import com.hengxin.aioa.kit.TrayProgress
import com.hengxin.aioa.kit.TrayStrip
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.approval
import com.hengxin.aioa.ui.chat.pick
import com.hengxin.aioa.ui.rememberAnswer
import com.hengxin.aioa.ui.toCard

// 展开态最高占屏高 55% (layouts-v2.md §3.2)
private const val EXPANDED_FRACTION = 0.55f
private const val HOUR_MS = 3_600_000L
private const val LATER_SHORT = 1
private const val LATER_LONG = 3
private const val LATER_DAY = 24
// "仅本机": 处理状态只在本机 (G5 前)
const val TRAY_LOCAL_NOTE = "仅本机"
private const val IGNORE = "忽略"
private const val CLOCK = "clock"

private val LATER = listOf(
    MenuEntry("$LATER_SHORT", "1 小时后", CLOCK),
    MenuEntry("$LATER_LONG", "3 小时后", CLOCK),
    MenuEntry("$LATER_DAY", "明天这时", "alarm-clock"),
)

/** 一件需要我的完整卡: 任务是审批卡 (S04, 与会话页同一张 ChatApprovalCard; 不在等批准时退回任务卡); 事件与 @我 是说明 + [看会话] [忽略]。 */
@Composable
fun NeedCard(chat: ChatModel, need: Need, answer: (TaskSnapshot, com.hengxin.aioa.kit.TaskOption) -> Unit, after: () -> Unit) {
    val c = Aioa.colors
    when (need) {
        is Need.Task -> {
            val a = need.task.approval(chat.feed.pending[need.task.id])
            if (a != null) ChatApprovalCard(a, { chat.pick(need.task, it); after() })
            else TaskCard(need.task.toCard(chat.feed.pending[need.task.id]), onOption = { answer(need.task, it); after() })
        }
        is Need.Event -> Card {
            CardHeader(need.icon, need.feed.source.orEmpty(), need.feed.time)
            Text(need.title, c.text, 16, weight = FontWeight.SemiBold, maxLines = 2)
            need.feed.summary?.let { Paragraph(it, c.textSecondary, 13, maxLines = 4) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton(IGNORE, { dismissNeed(chat, need); after() }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm)
                HxButton("看会话", { openNeed(chat, need); after() }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            }
        }
        is Need.AtMe -> Card {
            CardHeader(need.icon, need.name, needTime(need))
            Text(need.title, c.text, 16, weight = FontWeight.SemiBold)
            if (need.meta.isNotEmpty()) Paragraph(need.meta, c.textSecondary, 13, maxLines = 3)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("看会话", { openNeed(chat, need); after() }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            }
        }
    }
}

/** 托盘 (收起 / 展开一张), 放在总线台的上层; 0 件时调用方不画它。 */
@Composable
fun Tray(chat: ChatModel, needs: List<Need>, expanded: Boolean, setExpanded: (Boolean) -> Unit, openAll: () -> Unit) {
    val first = needs.firstOrNull() ?: return
    val answer = rememberAnswer(chat)
    var menu by remember { mutableStateOf(false) }
    // 展开且首张是任务 (要拍板) 时, 亮起件让给卡里的主键, 计数降档 (§3.3)
    val lit = !(expanded && first is Need.Task)
    if (!expanded) {
        Box {
            TrayStrip(needs.size, first.icon, first.title, first.meta, { setExpanded(true) }, { menu = true }, lit)
            DropMenu(
                menu,
                LATER + MenuEntry(KEY_IGNORE, IGNORE, "eye-off", divider = true) + MenuEntry(KEY_ALL, "全部逐条", "list-checks"),
                { e ->
                    menu = false
                    when (e.key) {
                        KEY_IGNORE -> dismissNeed(chat, first)
                        KEY_ALL -> openAll()
                        else -> TraySnooze.snooze(first.id, e.key.toLong() * HOUR_MS)
                    }
                },
                { menu = false },
                alignment = Alignment.BottomStart,
                offset = IntOffset(0, -with(LocalDensity.current) { BusSize.tray.roundToPx() }),
            )
        }
        return
    }
    val maxH = LocalConfiguration.current.screenHeightDp.dp * EXPANDED_FRACTION
    Column(Modifier.fillMaxWidth().heightIn(max = maxH)) {
        TrayHead(needs.size, "1 / ${needs.size}", openAll, { setExpanded(false) }, TRAY_LOCAL_NOTE, lit)
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp)) {
            NeedCard(chat, first, answer) { if (needs.size <= 1) setExpanded(false) }
        }
        if (needs.size > 1) {
            Text("下一件 · ${needs[1].title} ›", Aioa.colors.textSecondary, 12, Modifier.fillMaxWidth().pointerTap { TraySnooze.snooze(first.id, HOUR_MS) }.padding(horizontal = 16.dp, vertical = 10.dp))
        }
    }
}

private const val KEY_IGNORE = "ignore"
private const val KEY_ALL = "all"

/** 托盘全屏态 S02: 一次一张, 处理完自动下一张; 键行贴底 (拒绝 / 稍后 / 主动作在卡里)。返回回展开态由外层处理。 */
@Composable
fun TrayPage(chat: ChatModel, onBack: () -> Unit) {
    val c = Aioa.colors
    val needs = rememberNeeds(chat)
    val answer = rememberAnswer(chat)
    // 开始时的总数, 用来画进度; 处理掉的件从列表里消失, 当前永远是第一件
    val seen = remember { IntArray(1) }
    seen[0] = maxOf(seen[0], needs.size)
    val total = seen[0]
    val index = (total - needs.size).coerceAtLeast(0)
    var later by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        PageBar("需要我", onBack, sub = if (needs.isEmpty()) "" else "${index + 1} / $total · $TRAY_LOCAL_NOTE")
        val first = needs.firstOrNull()
        if (first == null) {
            BusEmpty("0", "都处理了") { HxButton("回总线", onBack, variant = HxButtonVariant.Secondary) }
            return@Column
        }
        TrayProgress(total, index, Modifier.padding(horizontal = PAGE_MARGIN))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(PAGE_MARGIN), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            NeedCard(chat, first, answer) {}
        }
        Row(Modifier.fillMaxWidth().padding(start = PAGE_MARGIN, end = PAGE_MARGIN, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box {
                HxButton("稍后", { later = true }, variant = HxButtonVariant.Secondary, icon = CLOCK)
                DropMenu(later, LATER, { e -> later = false; TraySnooze.snooze(first.id, e.key.toLong() * HOUR_MS) }, { later = false }, alignment = Alignment.BottomStart)
            }
            if (first !is Need.Task) HxButton(IGNORE, { dismissNeed(chat, first) }, variant = HxButtonVariant.Ghost)
            Spacer(Modifier.weight(1f))
            if (first !is Need.Task) HxButton("在会话里看", { openNeed(chat, first) }, variant = HxButtonVariant.Outline)
        }
        if (TraySnooze.count > 0) Text("稍后的 ${TraySnooze.count} 件到时会回来", c.textSecondary, 12, Modifier.padding(start = PAGE_MARGIN, bottom = 8.dp))
    }
}
