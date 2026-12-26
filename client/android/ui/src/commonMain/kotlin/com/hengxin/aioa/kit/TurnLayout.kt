// HX-UI: 无对应件。云 Agent 群消息的两种版式 (#1835, 图例 #1777, 同协议 protocol/src/v1/turn-layout.ts 与 Web ui/chat/TurnLayout.tsx, me/TurnLayoutPreview.tsx):
// A 顶到最新 (默认, 推荐) 有新内容整条画到最下面, 原位置留一行淡提示; B 原位定位 卡留在这一回合开始的位置, 它之后的短回复带定位键, 输入框上方胶囊一点就跳过去。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

/** 两种版式 (同协议 TURN_LAYOUTS / TURN_LAYOUT_TEXT / TURN_LAYOUT_NOTE, 外观 → 云 Agent 消息, 默认 latest)。 */
enum class TurnLayout(val key: String, val label: String, val note: String) {
    Latest("latest", "顶到最新", "有新内容时整条移到最下面, 原位置留一行淡提示"),
    Locate("locate", "原位定位", "消息留在原位, 它的短回复和输入框上方的胶囊一点就跳过去");

    companion object {
        val DEFAULT = Latest
        fun of(key: String?): TurnLayout = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

/** 生效的版式, App 根上按外观设置给 (切点 ui.settings.turn-layout 的读)。 */
val LocalTurnLayout = staticCompositionLocalOf { TurnLayout.DEFAULT }

object TurnLayouts {
    // 切点 (#578, 同协议): 群流里回合卡放哪 (core 是 turnLayout), 设置值的读写 (core 是本机外观的 turn 字段)
    const val POINT = "ui.chat.turn.layout"
    const val PREF_POINT = "ui.settings.turn-layout"
    const val TITLE = "云 Agent 消息"
    const val RECOMMENDED = "推荐"
    const val LOCATE = "定位"
    const val REPLIED = "已回复"

    /** A 版式原位置那一行淡提示 (同协议 turnMovedLine)。 */
    fun movedLine(name: String, time: String) = "$name 的消息已移到最新 ↓ ($time 更新)"

    /** B 版式输入框上方的胶囊 (同协议 turnPillLine, 替掉 "N 个 Agent 工作中")。 */
    fun pillLine(name: String) = "$name 工作中 · 跳到它的消息 ↓"
}

/** 一行群消息 (同协议 TurnRowIn): 回合卡带 turn (开始时间, 最近一次变的时间, 起这回合那条 @ 的 seq)。 */
@Immutable
data class TurnRowIn(val seq: Long, val ts: Long, val from: String, val turn: TurnSpan? = null)

@Immutable
data class TurnSpan(val start: Long, val upd: Long, val src: Long? = null)

/** 排好的一项 (同协议 TurnSlot): 画这条消息, 或 (A 版式) 原位置的淡提示 (指向移走的那张卡)。 */
sealed interface TurnSlot {
    data class Msg(val seq: Long) : TurnSlot
    data class Moved(val card: Long, val from: String, val upd: Long) : TurnSlot
}

/** locate: B 版式带定位键的短消息 seq -> 卡的 seq; latest: 每个发送者最近那张卡 (胶囊跳到它)。 */
@Immutable
data class TurnLayoutOut(val slots: List<TurnSlot>, val locate: Map<Long, Long>, val latest: Map<String, Long>)

private data class Extra(val gap: Int, val key: Long, val slot: TurnSlot)

/** 卡该插在第几行普通消息之后: src 在列表里时紧跟 src, 否则跟在最后一条不晚于 at 的消息之后 (同协议 gapOf)。 */
private fun gapOf(plain: List<TurnRowIn>, at: Long, src: Long? = null): Int {
    if (src != null) {
        val i = plain.indexOfFirst { it.seq == src }
        if (i >= 0) return i + 1
    }
    var g = 0
    plain.forEachIndexed { i, r -> if (r.ts <= at) g = i + 1 }
    return g
}

/**
 * 两种版式排群流 (切点 ui.chat.turn.layout 的 core, 照协议 turnLayout 移植, 样例 protocol/fixtures/turn-layout/cases.json 两端同一份):
 * 普通消息按 seq 不动; Latest 时每张回合卡放到它最近一次变的时间位置, 不在开始位置时原位留一行淡提示;
 * Locate 时卡放回这一回合开始的位置 (紧跟起它的那条 @), 它之后同一发送者的普通消息带定位键指向它最近那张卡。
 */
fun turnLayout(rows: List<TurnRowIn>, layout: TurnLayout): TurnLayoutOut {
    val plain = rows.filter { it.turn == null }
    val cards = rows.filter { it.turn != null }
    val latest = LinkedHashMap<String, Long>()
    val newest = HashMap<String, Long>()
    for (c in cards) {
        val t = c.turn!!
        if ((newest[c.from] ?: -1L) > t.upd) continue
        newest[c.from] = t.upd
        latest[c.from] = c.seq
    }
    val extra = mutableListOf<Extra>()
    val hints = mutableListOf<Extra>()
    for (c in cards) {
        val t = c.turn!!
        val origin = gapOf(plain, t.start, t.src)
        if (layout == TurnLayout.Locate) {
            extra.add(Extra(origin, t.start, TurnSlot.Msg(c.seq)))
            continue
        }
        val gap = maxOf(origin, gapOf(plain, t.upd))
        extra.add(Extra(gap, t.upd, TurnSlot.Msg(c.seq)))
        if (gap != origin) hints.add(Extra(origin, t.start, TurnSlot.Moved(c.seq, c.from, t.upd)))
    }
    // 稳定排序, 同协议 Array.sort (先卡后提示, 同 gap 同 key 保持这个先后)
    val sorted = (extra + hints).sortedWith(compareBy<Extra> { it.gap }.thenBy { it.key })
    val slots = mutableListOf<TurnSlot>()
    var k = 0
    for (g in 0..plain.size) {
        while (k < sorted.size && sorted[k].gap == g) slots.add(sorted[k++].slot)
        if (g < plain.size) slots.add(TurnSlot.Msg(plain[g].seq))
    }
    val locate = LinkedHashMap<Long, Long>()
    if (layout == TurnLayout.Locate) {
        val at = HashMap<Long, Int>()
        slots.forEachIndexed { i, s -> at[if (s is TurnSlot.Msg) s.seq else -1L] = i }
        for (r in plain) {
            val card = latest[r.from] ?: continue
            if ((at[r.seq] ?: 0) > (at[card] ?: Int.MAX_VALUE)) locate[r.seq] = card
        }
    }
    return TurnLayoutOut(slots, locate, latest)
}

/** B 版式胶囊的跳转目标: 正在工作的 Agent 里最近变过的那张卡 (同 Web railJump); 没有为 null。first 是名字, second 是卡的 seq。 */
fun turnRailJump(out: TurnLayoutOut, working: List<Pair<String, String>>, updOf: (Long) -> Long): Pair<String, Long>? {
    var best: Triple<String, Long, Long>? = null
    for ((id, name) in working) {
        val card = out.latest[id] ?: continue
        val u = updOf(card)
        if (best == null || u > best.third) best = Triple(name, card, u)
    }
    return best?.let { it.first to it.second }
}

/** A 版式原位那一行: "Hark 的消息已移到最新 ↓ (14:52 更新)", 点了跳过去亮一下。 */
@Composable
fun KitTurnMovedHint(name: String, time: String, onClick: () -> Unit, modifier: Modifier = Modifier) = Point(TurnLayouts.POINT) {
    Row(modifier.fillMaxWidth().padding(vertical = 2.dp).testTag(TURN_MOVED_TAG), horizontalArrangement = Arrangement.Center) {
        HxButton(TurnLayouts.movedLine(name, time), onClick, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
    }
}

/** B 版式它的短回复上的定位键: 跳到它最近那张卡并亮一下。 */
@Composable
fun KitTurnLocateKey(mine: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) = Point(TurnLayouts.POINT) {
    Row(modifier.fillMaxWidth().padding(horizontal = 48.dp).testTag(TURN_LOCATE_TAG), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
        HxButton(TurnLayouts.LOCATE, onClick, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "target")
    }
}

// ---- 外观 → 云 Agent 消息 的预览 (同 Web me/TurnLayoutPreview): 两种版式各画一小段示意群聊, 选中的描边; 只看, 不跳转 ----
private const val AGENT = "Hark"
private const val PREVIEW_SP = 12
private val PREVIEW_MAX = 300.dp

@Composable
private fun ColumnScope.PreviewOther(who: String, body: @Composable () -> Unit) {
    val c = Aioa.colors
    val m = liuliBubbleMaterial(false)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(who, c.textSecondary, 11)
        Box(Modifier.widthIn(max = PREVIEW_MAX).background(m.bg, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) { body() }
    }
}

@Composable
private fun ColumnScope.PreviewMine(text: String) {
    val m = liuliBubbleMaterial(true)
    Box(Modifier.align(Alignment.End).widthIn(max = PREVIEW_MAX).background(m.bg, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) { Text(text, m.fg, PREVIEW_SP, maxLines = Int.MAX_VALUE) }
}

@Composable
private fun ColumnScope.PreviewQuiet(text: String) {
    Text(text, Aioa.colors.textSecondary, 11, Modifier.align(Alignment.CenterHorizontally))
}

@Composable
private fun ColumnScope.PreviewCard(flash: Boolean) = PreviewOther(AGENT) {
    val c = Aioa.colors
    val fg = liuliBubbleMaterial(false).fg
    val ring = if (flash) Modifier.border(2.dp, c.accent, RoundedCornerShape(6.dp)).padding(4.dp) else Modifier
    Column(ring, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("收到, 开始做。三家各配一张图", fg, PREVIEW_SP, maxLines = Int.MAX_VALUE)
        Column(Modifier.border(1.dp, fg.copy(alpha = 0.22f), RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 4.dp)) {
            Text("工作中 · 正在执行 generate_image · 刚刚", fg.copy(alpha = 0.62f), 11, maxLines = Int.MAX_VALUE)
            Text("14:40 ${TurnLayouts.REPLIED} \"首页调研\"", fg.copy(alpha = 0.62f), 11, maxLines = Int.MAX_VALUE)
        }
    }
}

@Composable
private fun ColumnScope.PreviewScene(l: TurnLayout) {
    val c = Aioa.colors
    when (l) {
        TurnLayout.Latest -> {
            PreviewOther("林") { Text("首页先调研一下再定稿", liuliBubbleMaterial(false).fg, PREVIEW_SP) }
            PreviewQuiet(TurnLayouts.movedLine(AGENT, "14:52"))
            PreviewMine("@Hark 再补一张 Unraid 的")
            PreviewCard(false)
        }
        TurnLayout.Locate -> {
            PreviewCard(true)
            PreviewOther("林") { Text("好, 晚点一起看", liuliBubbleMaterial(false).fg, PREVIEW_SP) }
            PreviewOther(AGENT) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("还在画, 快好了", liuliBubbleMaterial(false).fg, PREVIEW_SP)
                    Row(Modifier.border(1.dp, c.border, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon("target", c.textSecondary, 12.dp)
                        Text(TurnLayouts.LOCATE, c.textSecondary, 11)
                    }
                }
            }
            Box(Modifier.align(Alignment.CenterHorizontally).border(1.dp, c.border, RoundedCornerShape(percent = 50)).padding(horizontal = 12.dp, vertical = 4.dp)) {
                Text(TurnLayouts.pillLine(AGENT), c.text, 11)
            }
        }
    }
}

/**
 * 外观 → 云 Agent 消息 的预览 (#1835): 一种版式一张示意 (标题, 推荐标记, 说明, 一小段群聊); on 为选中的那张 (描边强调色)。
 * 设置页两张都画, 点哪张就选哪张 (onPick), 选中的描边。
 */
@Composable
fun KitTurnLayoutPreview(layout: TurnLayout, on: Boolean, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Column(
        modifier.testTag(TURN_PREVIEW_TAG).border(if (on) 2.dp else 1.dp, if (on) c.accent else c.border, RoundedCornerShape(8.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(layout.label, c.text, 14)
            if (layout == TurnLayout.DEFAULT) KitTagChip(KitTag(TurnLayouts.RECOMMENDED, KitTone.Primary), c.accent)
        }
        Text(layout.note, c.textSecondary, 12, maxLines = Int.MAX_VALUE)
        Column(Modifier.fillMaxWidth().background(c.background, RoundedCornerShape(6.dp)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { PreviewScene(layout) }
    }
}

const val TURN_PREVIEW_TAG = "turn-layout-preview"
const val TURN_MOVED_TAG = "turn-moved"
const val TURN_LOCATE_TAG = "turn-locate"
