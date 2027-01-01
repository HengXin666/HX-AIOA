package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.chat.approval
import com.hengxin.aioa.ui.toCard
import com.hengxin.hxui.HxAction
import com.hengxin.hxui.HxDecisionCard
import com.hengxin.hxui.Point

// 需要你 · 协作 (#2559, 新稿 v5): 一件一张决策卡 (来源小灰字, 粗标题, 一句说明, 两三个按钮, 第一个是主按钮), 点完就回去干活
const val POINT_NEED_DECISION = "ui.bell.need.decision"
private const val IGNORE = "忽略"
private const val LOOK = "看会话"
private const val RISKY = "高风险"
private const val SEP = " · "

/**
 * 一件需要我的决策卡; 审批 (命令, 范围, 风险, 更大范围二次确认) 与过期 / 已提交的任务不在这里拍板, 仍画原来的 NeedCard。
 * 任务: 选项就是按钮; 事件: 看会话 / 忽略; @我: 看会话; 服务端列了本机还没到的: 事件 看会话 / 忽略, 提问 看会话, 议题关卡 看议题 (NeedMeView.remote)。
 */
@Composable
fun NeedDecision(chat: ChatModel, need: Need, answer: (TaskSnapshot, TaskOption) -> Unit, after: () -> Unit) = Point(POINT_NEED_DECISION) {
    when (need) {
        is Need.Task -> {
            val pending = chat.feed.pending[need.task.id]
            val card = need.task.toCard(pending)
            if (need.task.approval(pending) != null || card.expired || card.pending != null || card.options.isEmpty()) Spaced { NeedCard(chat, need, answer, after) }
            else HxDecisionCard(
                listOf(card.agent, card.updated).filter { it.isNotEmpty() }.joinToString(SEP), need.title,
                body = card.summary?.takeIf { it != need.title }, tag = RISKY.takeIf { card.danger },
                actions = card.options.map { o -> HxAction(o.label) { answer(need.task, o); after() } },
            )
        }
        is Need.Event -> if (need.feed.code != null) Spaced { NeedCard(chat, need, answer, after) } else HxDecisionCard(
            need.meta, need.title, body = need.feed.summary,
            actions = listOf(HxAction(LOOK) { openNeed(chat, need); after() }, HxAction(IGNORE) { dismissNeed(chat, need); after() }),
        )
        is Need.AtMe -> HxDecisionCard(need.name, need.title, body = need.meta.ifEmpty { null }, actions = listOf(HxAction(LOOK) { openNeed(chat, need); after() }))
        is Need.Remote -> need.view.let { v ->
            HxDecisionCard(
                ago(need.item.at), need.title,
                actions = listOfNotNull(
                    v.look?.let { HxAction(it) { openNeed(chat, need); after() } },
                    HxAction(IGNORE) { dismissNeed(chat, need); after() }.takeIf { v.ignore },
                ),
            )
        }
    }
}

// 原样画的卡与决策卡一样, 下面隔 10
@Composable
private fun Spaced(content: @Composable () -> Unit) = Box(Modifier.padding(bottom = 10.dp)) { content() }
