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
import com.hengxin.hxui.Point

// 需要你 · 协作 (#2559, 新稿 v5): 一件一张决策卡 (来源小灰字, 右上红字标签, 粗标题, 一句说明, 两三个按钮, 第一个是主按钮), 点完就回去干活; 卡怎么拼见 NeedSheet.kt
const val POINT_NEED_DECISION = "ui.bell.need.decision"

/**
 * 一件需要我的决策卡; 审批 (命令, 范围, 风险, 更大范围二次确认), 验证码事件与过期 / 已提交的任务不在这里拍板, 仍画原来的 NeedCard。
 * 任务: 选项就是按钮, 高风险才标红; 事件: 看会话 / 忽略, 按严重度标; @我: 看会话, 标 @你; 服务端列了本机还没到的: 按类标, 标题与按钮取 NeedMeView.remote (关卡 看议题, 提问 / 事件 看会话, 事件另有忽略)。
 */
@Composable
fun NeedDecision(chat: ChatModel, need: Need, answer: (TaskSnapshot, TaskOption) -> Unit, after: () -> Unit) = Point(POINT_NEED_DECISION) {
    when (need) {
        is Need.Task -> {
            val pending = chat.feed.pending[need.task.id]
            val card = need.task.toCard(pending)
            if (need.task.approval(pending) != null || card.expired || card.pending != null || card.options.isEmpty()) Spaced { NeedCard(chat, need, answer, after) }
            else NeedFaceCard(taskFace(need.id, card.copy(question = need.title)) { o -> answer(need.task, o); after() })
        }
        is Need.Event -> if (need.feed.code != null) Spaced { NeedCard(chat, need, answer, after) } else NeedFaceCard(
            NeedFace(
                need.id, need.meta, need.title, body = need.feed.summary, tag = needTag(NeedKind.Event, tone = need.feed.tone),
                actions = listOf(HxAction(NEED_LOOK) { openNeed(chat, need); after() }, HxAction(NEED_IGNORE) { dismissNeed(chat, need); after() }),
            ),
        )
        is Need.AtMe -> NeedFaceCard(
            NeedFace(need.id, need.name, need.title, body = need.meta.ifEmpty { null }, tag = needTag(NeedKind.Mention), actions = listOf(HxAction(NEED_LOOK) { openNeed(chat, need); after() })),
        )
        is Need.Remote -> NeedFaceCard(remoteFace(need.item, ago(need.item.at), { openNeed(chat, need); after() }) { dismissNeed(chat, need); after() })
    }
}

// 原样画的卡与决策卡一样, 下面隔 10
@Composable
private fun Spaced(content: @Composable () -> Unit) = Box(Modifier.padding(bottom = 10.dp)) { content() }
