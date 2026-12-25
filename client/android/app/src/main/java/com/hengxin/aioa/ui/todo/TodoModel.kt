package com.hengxin.aioa.ui.todo
// 待办的文案与小工具: 详情, 编辑, 精选与提醒用; 看板的看法与筛选在协议 todo-board-model.ts (#1309)

import com.hengxin.aioa.kit.TodoRow
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val DAY_FMT = "yyyy-MM-dd"
private const val TIME_FMT = "HH:mm"
internal const val DAY_MS = 86_400_000L
/** 新建时可选的分区; 用过的自定义分区也会出现在选项里。 */
val PRESET_AREAS = listOf("生活", "开发", "工作", "学习")

/** 界面显示的四态, dropped 是旧数据按已完成算。 */
val STATES = listOf(TodoRow.STATE_OPEN, TodoRow.STATE_DOING, TodoRow.STATE_HOLD, TodoRow.STATE_DONE)
fun stateLabel(s: String) = when (s) {
    TodoRow.STATE_DOING -> "进行中"
    TodoRow.STATE_HOLD -> "挂起"
    TodoRow.STATE_DONE -> "已完成"
    TodoRow.STATE_DROPPED -> "已放弃"
    else -> "待进行"
}

fun dayOf(ts: Long): String = SimpleDateFormat(DAY_FMT, Locale.ROOT).format(Date(ts))
fun clock(ts: Long): String = SimpleDateFormat(TIME_FMT, Locale.ROOT).format(Date(ts))

/** 倒计时, 见组件库 todoCountdown; 第二项为 true 表示逾期或 24 小时内 (标红)。 */
fun countdown(due: Long, now: Long = System.currentTimeMillis()): Pair<String, Boolean> = com.hengxin.aioa.kit.todoCountdown(due, now)

/** 截止时间: 今年的省略年份。 */
fun dueText(due: Long): String {
    val sameYear = SimpleDateFormat("yyyy", Locale.ROOT).let { it.format(Date(due)) == it.format(Date()) }
    return SimpleDateFormat(if (sameYear) "MM-dd HH:mm" else "yyyy-MM-dd HH:mm", Locale.ROOT).format(Date(due))
}

val EVERY_UNITS = listOf("day" to "天", "week" to "周", "month" to "个月", "year" to "年")
fun everyText(unit: String?, n: Int): String? {
    val u = EVERY_UNITS.firstOrNull { it.first == unit }?.second ?: return null
    return if (n == 1) "每${u.removePrefix("个")}" else "每 $n $u"
}

/** 提前量: 0 到点, 15 分钟, 2 小时, 1 天。 */
fun remindText(min: Int): String = when {
    min == 0 -> "到点提醒"
    min % (24 * 60) == 0 -> "提前 ${min / (24 * 60)} 天"
    min % 60 == 0 -> "提前 ${min / 60} 小时"
    else -> "提前 $min 分钟"
}

/** 本地闹钟计划; 键与服务端提醒消息的去重键一致。 */
fun alarmPlan(r: TodoRow): com.hengxin.aioa.link.TodoAlarmPlan? {
    val at = r.fireAt ?: return null
    val due = r.due ?: return null
    val lead = if (r.remind == 0) "现在到点 (${dueText(due)})" else "还有 ${remindText(r.remind ?: 0).removePrefix("提前 ")} 截止 (${dueText(due)})"
    return com.hengxin.aioa.link.TodoAlarmPlan(com.hengxin.aioa.link.TodoAlarms.key(r.channel, r.id, at), at, r.channel, "⏰ ${r.title}", lead, r.alarm)
}

/** 总览的重点待办: 星标或 P1 的未完成, 加上 24 小时内到期和已逾期的; 逾期和快到期的排前面。 */
fun focusRows(rows: List<TodoRow>, now: Long = System.currentTimeMillis()): List<TodoRow> =
    rows.filter { !it.finished && (it.star || it.prio == 1 || (it.due?.let { d -> d - now < DAY_MS } == true)) }
        .sortedWith(compareBy<TodoRow> { it.due ?: Long.MAX_VALUE }.thenBy { !it.star }.thenBy { it.prio })

const val MINUTE_MS = 60_000L
// 没有任何待办时, 新建的放进待办插件自己的群
const val DEFAULT_TODO_GROUP = "plugin-todo"

/** 分区选项: 预设 + 已用过的, 未分区不算。 */
fun areasOf(rows: List<TodoRow>): List<String> = (PRESET_AREAS + rows.mapNotNull { it.area }).distinct()

/** 在 "全部" 里新建时放哪个群: 待办插件的群优先, 否则待办最多的群。 */
fun homeGroup(rows: List<TodoRow>): String =
    rows.firstOrNull { it.channel == DEFAULT_TODO_GROUP }?.channel ?: rows.groupingBy { it.channel }.eachCount().maxByOrNull { it.value }?.key ?: DEFAULT_TODO_GROUP

/** App 里新建的待办 id: m- 加时间 (36 进制), 与 Agent 的 t-<seq> 区分。 */
fun newTodoId(now: Long = System.currentTimeMillis()): String = "m-${now.toString(36)}"
