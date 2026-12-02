package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.Sheet
import android.content.Context
import android.content.Intent
import android.provider.AlarmClock
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.util.Calendar
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.kit.Text as KText

private const val GITHUB = "https://github.com/"
// 抽屉内容左右 16 (与页边距同), 字号走 kit 档位
private val SHEET_PAD = 16.dp
private const val TITLE_SP = 17
private const val NOTE_SP = 13
private const val HINT_SP = 12
private const val VALUE_SP = 14
private val KEY_W = 56.dp
private val HAIRLINE = 0.5.dp
private val PRIOS = listOf(1 to "P1 紧急", 2 to "P2 普通", 3 to "P3 以后")

/**
 * 待办详情: 四态切换, 优先级, 分区, 截止倒计时, 提醒, 周期, 创建时间与来源消息, 关联的 issue (内置浏览器打开);
 * 底部 编辑 / 加系统闹钟 / 删除。
 */
@Composable
fun TodoSheet(r: TodoRow, all: List<TodoRow>, close: () -> Unit, setState: (String) -> Unit, setPrio: (Int) -> Unit, edit: () -> Unit, remove: () -> Unit, undoRoll: () -> Unit, jump: (Long) -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    var confirm by remember { mutableStateOf(false) }
    Sheet(close) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = SHEET_PAD).padding(bottom = SHEET_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (r.star) Icon("star", c.warning, 16.dp, Modifier.padding(end = 6.dp))
                KText(r.title, c.text, TITLE_SP, Modifier.weight(1f), weight = FontWeight.SemiBold, maxLines = 3)
            }
            Segments(STATES.map { it to stateLabel(it) }, if (r.state == TodoRow.STATE_DROPPED) TodoRow.STATE_DONE else r.state, setState)
            Segments(PRIOS, r.prio, setPrio)
            // 属性一张分组卡片 (#230): 左说明右值, 行间细线从文字处起
            val facts = buildList<Fact> {
                add(Fact("分区", r.areaKey))
                r.due?.let { due ->
                    val (left, hot) = countdown(due)
                    add(Fact("截止", "${dueText(due)} · ${if (r.finished) "已完成" else left}", valueColor = if (hot && !r.finished) c.danger else null))
                }
                r.remind?.takeIf { r.due != null }?.let { add(Fact("提醒", remindText(it) + if (r.alarm) " · 闹钟响铃" else " · 通知")) }
                everyText(r.everyUnit, r.everyN)?.let { add(Fact("周期", it + if (r.runs > 0) " · 已完成 ${r.runs} 期" else "")) }
                val created = if (r.created > 0) "${dayOf(r.created)} ${clock(r.created)}" else "未知"
                add(Fact("创建", created + if (r.src != null) " · 来源消息" else "", if (r.src != null) "chevron-right" else null, onClick = r.src?.let { s -> { jump(s) } }))
                r.doneAt?.takeIf { r.finished }?.let { add(Fact("完成", "${dayOf(it)} ${clock(it)}")) }
                if (r.repo != null && r.issue != null) {
                    val st = when (r.ghOpen) {
                        null -> "未同步"
                        false -> "已关闭"
                        else -> if (r.ghComments > 0) "打开 · ${r.ghComments} 评论" else "打开"
                    }
                    add(Fact("issue", "${r.repo}#${r.issue} · $st", "external-link") { Browser.open(context, "$GITHUB${r.repo}/issues/${r.issue}") })
                } else r.repo?.let { add(Fact("仓库", it)) }
                val parent = r.parent?.let { p -> all.find { it.id == p && it.channel == r.channel } } ?: r.ghParent?.let { n -> all.find { it.repo == r.repo && it.issue == n } }
                parent?.let { add(Fact("父任务", it.title)) }
            }
            ListGroup { facts.forEachIndexed { i, f -> FactRow(f, i > 0) } }
            r.note?.let { Paragraph(it, c.textSecondary, NOTE_SP) }
            if (r.issue != null) Paragraph("issue 关闭后自动完成, 有评论自动变进行中; 这里手动改不会动 GitHub。", c.textSecondary, HINT_SP)
            if (r.everyUnit != null) Paragraph("周期待办: 勾完成后自动排到下一期, 截止时间往后推。", c.textSecondary, HINT_SP)
            // 周期待办勾错了: 退回上一期 (截止改回去, 已完成期数减一)
            r.prevDue?.let { prev -> HxButton("撤销上次完成, 截止退回 ${dueText(prev)}", { undoRoll(); close() }, Modifier.fillMaxWidth(), HxButtonVariant.Secondary, icon = "corner-up-left") }
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("编辑", edit, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "pencil")
                // 系统闹钟只能按 "时:分" 设下一次, 所以只给 24 小时内的提醒用
                r.fireAt?.takeIf { it - System.currentTimeMillis() in 0 until DAY_MS }?.let { at ->
                    HxButton("系统闹钟", { setSystemAlarm(context, at, r.title) }, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "alarm-clock")
                }
                HxButton(if (confirm) "确认删除" else "删除", { if (confirm) remove() else confirm = true }, Modifier.weight(1f), if (confirm) HxButtonVariant.Destructive else HxButtonVariant.Secondary, icon = "trash-2")
            }
        }
    }
}


/** 交给手机自带的时钟 App 定一个闹钟 (不弹它的界面); 没有时钟 App 时提示。 */
private fun setSystemAlarm(context: Context, at: Long, title: String) {
    val cal = Calendar.getInstance().apply { timeInMillis = at }
    val intent = Intent(AlarmClock.ACTION_SET_ALARM)
        .putExtra(AlarmClock.EXTRA_HOUR, cal.get(Calendar.HOUR_OF_DAY))
        .putExtra(AlarmClock.EXTRA_MINUTES, cal.get(Calendar.MINUTE))
        .putExtra(AlarmClock.EXTRA_MESSAGE, title.take(ALARM_LABEL_MAX))
        .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val ok = runCatching { context.startActivity(intent) }.isSuccess
    Capsule.show(if (ok) "已在系统时钟设 ${clock(at)} 的闹钟" else "没找到系统时钟 App")
}

private const val ALARM_LABEL_MAX = 40

/** 详情里的一项: 说明, 值 (可带语义色), 右侧图标与点击。 */
private class Fact(val key: String, val value: String, val icon: String? = null, val valueColor: Color? = null, val onClick: (() -> Unit)? = null)

@Composable
private fun FactRow(f: Fact, divider: Boolean) {
    val c = Aioa.colors
    if (divider) Box(Modifier.padding(start = SHEET_PAD).fillMaxWidth().height(HAIRLINE).background(c.border))
    Row(Modifier.fillMaxWidth().clickable(enabled = f.onClick != null) { f.onClick?.invoke() }.padding(horizontal = SHEET_PAD, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        KText(f.key, c.textSecondary, HINT_SP, Modifier.padding(end = 8.dp).width(KEY_W))
        KText(f.value, f.valueColor ?: c.text, VALUE_SP, Modifier.weight(1f), maxLines = 2)
        f.icon?.let { Icon(it, c.textSecondary, 16.dp) }
    }
}

/** 四态 / 优先级切换: kit Tabs (分段), 每格等宽。 */
@Composable
private fun <T> Segments(options: List<Pair<T, String>>, current: T, pick: (T) -> Unit) {
    Tabs(options.map { (v, label) -> TabItem(v.toString(), label) }, current.toString(), { id -> options.firstOrNull { it.first.toString() == id }?.let { if (it.first != current) pick(it.first) } }, Modifier.fillMaxWidth())
}

/** 筛选: 仓库多选, 显示已完成, 只看有 issue, 优先级。改了立即生效并记住。 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun FilterSheet(f: TodoFilter, repos: List<String>, areas: List<String>, set: (TodoFilter) -> Unit, close: () -> Unit) {
    val c = Aioa.colors
    Sheet(close) {
        Column(Modifier.padding(horizontal = SHEET_PAD).padding(bottom = SHEET_PAD), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KText("筛选", c.text, TITLE_SP, weight = FontWeight.SemiBold)
            Label("分区 (不选为全部)")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                (areas + TodoRow.AREA_NONE).forEach { a ->
                    val on = a in f.areas
                    SheetChip(a, on, c.accent) { set(f.copy(areas = if (on) f.areas - a else f.areas + a)) }
                }
            }
            Label("仓库 (不选为全部)")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                repos.forEach { repo ->
                    val on = repo in f.repos
                    SheetChip(if (repo == NO_REPO) repo else repoName(repo), on, repoColor(repo)) { set(f.copy(repos = if (on) f.repos - repo else f.repos + repo)) }
                }
            }
            Label("显示")
            ListGroup {
                Toggle("显示已完成", "打开后划掉显示", false, f.showDone) { set(f.copy(showDone = it)) }
                Toggle("只看重点", "星标的待办", true, f.onlyStar) { set(f.copy(onlyStar = it)) }
                Toggle("只看关联了 issue 的", null, true, f.onlyIssue) { set(f.copy(onlyIssue = it)) }
            }
            Label("优先级")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PRIOS.forEach { (p, label) ->
                    val on = p in f.prios
                    SheetChip(label, on, c.accent) { if (!on || f.prios.size > 1) set(f.copy(prios = if (on) f.prios - p else f.prios + p)) }
                }
            }
        }
    }
}

@Composable
private fun Label(text: String) = KText(text, Aioa.colors.textSecondary, HINT_SP, Modifier.padding(start = SHEET_PAD, top = 8.dp), weight = FontWeight.Medium)

/** 筛选胶囊: 前面一个色点 (仓库色), 选中是强调色淡底加勾。 */
@Composable
private fun SheetChip(label: String, on: Boolean, dot: Color, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.clip(CircleShape).background(if (on) c.accent.copy(alpha = CHIP_ALPHA) else c.surfaceAlt).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.padding(end = 6.dp).size(8.dp).clip(RoundedCornerShape(AioaShape.tag / 3)).background(dot))
        KText(label, if (on) c.accent else c.text, 13, weight = if (on) FontWeight.SemiBold else FontWeight.Normal)
        if (on) Icon("check", c.accent, 14.dp, Modifier.padding(start = 4.dp))
    }
}

/** 开关行: kit HomeRow + FlatSwitch, 整行可点。 */
@Composable
private fun Toggle(title: String, hint: String?, divider: Boolean, on: Boolean, set: (Boolean) -> Unit) {
    HomeRow(title, hint.orEmpty(), divider = divider, end = { FlatSwitch(on, onChange = set) }, onClick = { set(!on) })
}
