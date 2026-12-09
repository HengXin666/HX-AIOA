package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.KitQuiet
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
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
import com.hengxin.aioa.kit.TrayProgress
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.proto.landing
import com.hengxin.aioa.proto.ownsActivity
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.approval
import com.hengxin.aioa.ui.chat.pick
import com.hengxin.aioa.ui.rememberAnswer
import com.hengxin.aioa.ui.toCard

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

/** 托盘全屏态 S02: 一次一张, 处理完自动下一张; 键行贴底 (拒绝 / 稍后 / 主动作在卡里)。返回回展开态由外层处理。 */
@Composable
fun TrayPage(chat: ChatModel, onBack: () -> Unit) {
    val c = Aioa.colors
    // 只逐条处理当前项目的 (#334), 同首页铃铛
    val view by chat.projects.view.collectAsState()
    val last by chat.projects.entered.collectAsState()
    val needs = rememberNeeds(chat).filter { view.ownsActivity(view.landing(last), it.channel) }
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
            KitQuiet("都处理了, 没有等你的事", Modifier.padding(16.dp), icon = "circle-check", tone = KitTone.Success) { HxButton("回首页", onBack, variant = HxButtonVariant.Secondary) }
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
