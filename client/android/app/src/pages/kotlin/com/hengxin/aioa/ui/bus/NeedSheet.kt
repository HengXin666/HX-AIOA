// HX-UI: 无对应件。铃铛 "需要你" 弹层 (新稿 v5, #2559): 实底升起弹层 (KitOverlay Rise, 顶边在状态栏下 SheetMetrics.NEED_TOP), 静皮, 一件一张决策卡
package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.StillChatSkin
import com.hengxin.aioa.kit.TaskCardData
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.Tone
import com.hengxin.aioa.proto.NeedMeItem
import com.hengxin.aioa.proto.NeedMeView
import com.hengxin.hxui.HxAction
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.HxDecisionCard
import com.hengxin.hxui.HxMiniTabs
import com.hengxin.hxui.HxSheetHeader
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitOverlayKind
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.SheetMetrics
import com.hengxin.hxui.liuliCascade

const val BELL_TITLE = "需要你"
const val NEED_LOOK = "看会话"
const val NEED_IGNORE = "忽略"
const val NEED_ALL = "全部逐条"
const val NEED_EMPTY = "都处理了, 没有等你的事"
// "仅本机": 处理状态只在本机 (G5 前)
const val TRAY_LOCAL_NOTE = "仅本机"
private const val SEP = " · "
private const val TOPIC_MARK = "#"

// 红字标签只写数据里真有的: 任务的 prompt.danger, 服务端 /need-me 的类 (关卡, 要人), 事件的严重度, @你
const val TAG_RISKY = "高风险"
const val TAG_GATE = "关卡"
const val TAG_ASK = "要人"
const val TAG_CRITICAL = "严重"
const val TAG_WARNING = "警告"
const val TAG_MENTION = "@你"

/** 需要你的一件是哪类, 同协议 NeedMeKind 五类 (protocol/src/v1/need-me.ts) */
enum class NeedKind(val wire: String) {
    Gate("gate"), Task("task"), Ask("ask"), Event("event"), Mention("mention");

    companion object {
        fun of(wire: String): NeedKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** 一张决策卡要画的: 来源小灰字, 右上红字标签, 粗标题, 一句说明, 按钮 (第一个是主按钮) */
@Immutable
data class NeedFace(val id: String, val source: String, val title: String, val body: String? = null, val tag: String? = null, val actions: List<HxAction> = emptyList())

/** 右上红字: 任务只有高风险才标; 关卡, 要人, @你按类标; 事件按严重度 (严重 / 警告), 普通的不标 */
fun needTag(kind: NeedKind, danger: Boolean = false, tone: Tone = Tone.Normal): String? = when (kind) {
    NeedKind.Task -> TAG_RISKY.takeIf { danger }
    NeedKind.Gate -> TAG_GATE
    NeedKind.Ask -> TAG_ASK
    NeedKind.Mention -> TAG_MENTION
    NeedKind.Event -> when (tone) {
        Tone.Critical -> TAG_CRITICAL
        Tone.Warning -> TAG_WARNING
        else -> null
    }
}

/** 来源一行: 有议题号时 "#n" 打头, 再接各段, 空的跳过 */
fun needSource(topic: Int?, vararg parts: String?): String =
    (listOf(topic?.let { "$TOPIC_MARK$it" }) + parts).filterNot { it.isNullOrBlank() }.joinToString(SEP)

/** 等我回答的任务: 选项就是按钮; 标题取提问, 说明取摘要 (与标题一样不重复) */
fun taskFace(id: String, card: TaskCardData, onOption: (TaskOption) -> Unit): NeedFace {
    val title = card.question?.takeIf { it.isNotBlank() } ?: card.title
    return NeedFace(
        id, needSource(null, card.agent, card.updated), title, body = card.summary?.takeIf { it.isNotBlank() && it != title },
        tag = needTag(NeedKind.Task, card.danger), actions = card.options.map { o -> HxAction(o.label) { onOption(o) } },
    )
}

/**
 * 服务端列了, 本机快照还没到的一件 (#2502): 只有标题, 类, 时间, 群, 议题号; 标题与按钮照 NeedMeView.remote (#2590, 同 Web):
 * 关卡 "待评审: " 打头, 看议题; 提问 / 事件有群时看会话; 忽略只给事件 (本机只能把事件记成处理掉)。
 */
fun remoteFace(item: NeedMeItem, at: String, open: () -> Unit, ignore: () -> Unit): NeedFace {
    val v = NeedMeView.remote(item)
    return NeedFace(
        item.id, needSource(item.topic, at), v.title, tag = NeedKind.of(item.kind)?.let { needTag(it) },
        actions = listOfNotNull(v.look?.let { HxAction(it, open) }, HxAction(NEED_IGNORE, ignore).takeIf { v.ignore }),
    )
}

/** 一张决策卡 (库的 HxDecisionCard, 下面隔 10) */
@Composable
fun NeedFaceCard(face: NeedFace, modifier: Modifier = Modifier) =
    HxDecisionCard(face.source, face.title, modifier, body = face.body, tag = face.tag, actions = face.actions)

/**
 * 铃铛弹层: 新稿的实底升起弹层 (KitOverlay Rise), 贴满到底, 顶边在状态栏下 top (默认 NEED_TOP 44), 面, 遮罩, 内容都是静皮;
 * 头 "需要你" + 右侧小分段 (协作 n | 数据 n), 下面内容多了在里面滚。返回键, 点遮罩, 下拉都关, 退场放完再调 onClose。
 */
@Composable
fun NeedSheet(onClose: () -> Unit, tabs: List<String>, tab: Int, onTab: (Int) -> Unit, top: Dp = SheetMetrics.NEED_TOP, content: @Composable ColumnScope.() -> Unit) =
    KitOverlay(onClose, KitOverlayKind.Rise, skin = StillChatSkin, top = top) {
        HxSheetHeader(BELL_TITLE, trailing = { HxMiniTabs(tabs, tab, onTab) })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), content = content)
    }

/** 协作道: 没有时一句 "都处理了"; 有时一件一张卡错峰浮入, 末尾 "仅本机" 与 "全部逐条" (去托盘逐条处理) */
@Composable
fun NeedLane(count: Int, onAll: () -> Unit, item: @Composable (Int) -> Unit) {
    if (count == 0) KitQuiet(NEED_EMPTY, Modifier.padding(16.dp), icon = "circle-check", tone = KitTone.Success)
    repeat(count) { i -> Box(Modifier.liuliCascade(i)) { item(i) } }
    if (count > 0) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        SheetLabel(TRAY_LOCAL_NOTE, Modifier.weight(1f))
        HxButton(NEED_ALL, onAll, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
    }
}
