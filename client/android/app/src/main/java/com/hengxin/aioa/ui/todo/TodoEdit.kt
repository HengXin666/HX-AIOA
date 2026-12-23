@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.HxButtonSize
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.DatePickerDefaults
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.HxButton
import androidx.compose.foundation.shape.CircleShape
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Sheet
import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import com.hengxin.aioa.kit.AlertDialog
import androidx.compose.material3.DatePicker
import com.hengxin.aioa.kit.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.proto.afterError
import java.util.Calendar
import java.util.TimeZone
import androidx.compose.material3.Text as M3Text

private val PRIO_CHOICES = listOf(1 to "P1 紧急", 2 to "P2 普通", 3 to "P3 以后")
private val CHIP = CircleShape
private const val CUSTOM_AREA = "\u0000custom"
private val REMINDS = listOf(null to "不提醒", 0 to "到点", 5 to "5 分钟", 15 to "15 分钟", 30 to "30 分钟", 60 to "1 小时", 1440 to "1 天")
private const val DEFAULT_REMIND = 15
private const val MAX_EVERY = 365
private const val EVENING = 18
private const val MORNING = 9

/**
 * 新建或编辑待办: 标题, 说明, 分区, 优先级, 星标, 前置 (#1100, 从 pool 里同群没结束的选), 截止 (快捷 + 日期时间), 提醒, 闹钟响铃, 周期。
 * 开提醒时顺带检查通知 / 精确闹钟 / 全屏提醒权限, 缺哪个给一个去开的入口。save 拿到 (改后的待办, 是否新建)。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TodoEdit(start: TodoRow, areas: List<String>, fresh: Boolean, pool: List<TodoRow> = emptyList(), close: () -> Unit, save: (Pair<TodoRow, Boolean>) -> Unit) {
    val c = Aioa.colors
    var r by remember(start.id) { mutableStateOf(start) }
    var customArea by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }
    var afterOpen by remember { mutableStateOf(false) }
    val group = remember(pool, start.channel) { pool.filter { it.channel == start.channel } }
    val afterErr = afterError(group, r.id, r.after)
    Sheet(close) {
        Column(Modifier.imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                KText(if (fresh) "新建待办" else "编辑待办", c.text, 17, Modifier.weight(1f), weight = FontWeight.SemiBold)
                Chip(if (r.star) "已标重点" else "标为重点", r.star, "star") { r = r.copy(star = !r.star) }
            }
            Field(r.title, { r = r.copy(title = it.take(TITLE_MAX)) }, Modifier.fillMaxWidth(), label = "要做什么")
            Field(r.note.orEmpty(), { r = r.copy(note = it.take(NOTE_MAX).ifEmpty { null }) }, Modifier.fillMaxWidth(), label = "说明 (可选)", singleLine = false, minLines = 2, maxLines = 5)
            Label("分区")
            // 分区后面跟一个 "自定义" 开关; 再点已选的分区取消
            KitChips(
                (areas + listOfNotNull(r.area)).distinct() + CUSTOM_AREA,
                { if (it == CUSTOM_AREA) customArea != null else r.area == it },
                { if (it == CUSTOM_AREA) "自定义" else it },
                { a -> if (a == CUSTOM_AREA) customArea = customArea?.let { null } ?: "" else r = r.copy(area = if (r.area == a) null else a) },
                icon = { if (it == CUSTOM_AREA) "plus" else null },
                wrap = true,
            )
            customArea?.let { text ->
                Field(text, { customArea = it.take(AREA_MAX); r = r.copy(area = it.trim().take(AREA_MAX).ifEmpty { null }) }, Modifier.fillMaxWidth(), placeholder = "分区名, 如 家里 / 健身")
            }
            Label("优先级")
            KitSegment(PRIO_CHOICES.map { it.first }, r.prio, { p -> PRIO_CHOICES.first { it.first == p }.second }, { r = r.copy(prio = it) })
            Label("前置")
            AfterRow(group, r, afterOpen, { afterOpen = !afterOpen }) { t -> r = r.copy(after = if (t.id in r.after) r.after - t.id else r.after + t.id) }
            afterErr?.let { Paragraph(it, c.danger, 12) }
            Label("截止")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val evening = at(0, EVENING)
                // 过了 18 点就是明天 18:00, 文案跟着变
                Chip(if (dayOf(evening) == dayOf(System.currentTimeMillis())) "今天 18:00" else "明天 18:00", false) { r = withDue(r, evening) }
                Chip("明天 9:00", false) { r = withDue(r, at(1, MORNING)) }
                Chip("下周一 9:00", false) { r = withDue(r, nextMonday()) }
                Chip(r.due?.let { dueText(it) } ?: "选日期时间", r.due != null, "calendar-days") { picking = true }
                if (r.due != null) Chip("清除", false, "x") { r = r.copy(due = null, remind = null, alarm = false, everyUnit = null) }
            }
            r.due?.let { due -> Paragraph(countdown(due).first, c.textSecondary, 12) }
            if (r.due != null) {
                Label("提醒")
                KitChips(REMINDS, { r.remind == it.first }, { it.second }, { (m, _) -> r = r.copy(remind = m, alarm = r.alarm && m != null) }, wrap = true)
                if (r.remind != null) {
                    Toggle("闹钟响铃", "到点像闹钟一样持续响, 直到点停止; 关掉则是普通通知", r.alarm) { r = r.copy(alarm = it) }
                    Permissions(r.alarm)
                }
                Label("重复")
                KitSegment(listOf<String?>(null) + EVERY_UNITS.map { it.first }, r.everyUnit, { u -> EVERY_UNITS.firstOrNull { it.first == u }?.let { "按${it.second.removePrefix("个")}" } ?: "不重复" }, { r = r.copy(everyUnit = it) })
                r.everyUnit?.let {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Paragraph(everyText(it, r.everyN).orEmpty(), c.text, 14, modifier = Modifier.weight(1f))
                        Chip("-", false) { r = r.copy(everyN = (r.everyN - 1).coerceAtLeast(1)) }
                        Chip("+", false, modifier = Modifier.padding(start = 8.dp)) { r = r.copy(everyN = (r.everyN + 1).coerceAtMost(MAX_EVERY)) }
                    }
                    Paragraph("勾完成后自动排到下一期 (如每月交电费), 不用每次新建。", c.textSecondary, 12)
                }
            }
            val ok = r.title.isNotBlank() && afterErr == null
            HxButton(if (fresh) "新建" else "保存", { save(r.copy(title = r.title.trim()) to fresh); close() }, Modifier.fillMaxWidth().padding(top = 8.dp), enabled = ok)
        }
    }
    if (picking) DueDialog(r.due, { picking = false }) { r = withDue(r, it) }
}

/**
 * 前置一行: 次行写选了哪些, 点开就地列出同群没结束的待办勾选; 会成环的 (等着它的后续) 不列, 已选的总在列表里好取消。
 */
@Composable
private fun AfterRow(group: List<TodoRow>, r: TodoRow, open: Boolean, toggle: () -> Unit, pick: (TodoRow) -> Unit) {
    val choices = remember(group, r.id, r.after) {
        group.filter { t -> t.id != r.id && (t.id in r.after || (!t.finished && afterError(group, r.id, listOf(t.id)) == null)) }
    }
    val names = group.filter { it.id in r.after }.map { it.title }
    KitRowGroup {
        KitRow(
            if (r.after.isEmpty()) "不等别的待办" else "等 ${r.after.size} 条做完",
            names.joinToString("、").ifEmpty { "做完这些才排进接下来" },
            lead = { GlassGlyph("link") }, open = open, onClick = toggle,
        )
        if (open) TodoAfterPick(choices, r.after, pick)
    }
}

/** 设截止: 第一次设时默认提前 15 分钟提醒, 改时间不动已选的提醒。 */
private fun withDue(r: TodoRow, due: Long) = r.copy(due = due, remind = if (r.due == null) r.remind ?: DEFAULT_REMIND else r.remind)

private const val TITLE_MAX = 200
private const val NOTE_MAX = 2000
private const val AREA_MAX = 20

/** 先选日期再选时间; 日期选择器给的是 UTC 零点, 换成本地日期。 */
@Composable
private fun DueDialog(current: Long?, close: () -> Unit, pick: (Long) -> Unit) {
    val cal = Calendar.getInstance().apply { timeInMillis = current ?: at(0, EVENING) }
    val utcDay = cal.timeInMillis + TimeZone.getDefault().getOffset(cal.timeInMillis)
    val date = rememberDatePickerState(initialSelectedDateMillis = utcDay)
    var day by remember { mutableStateOf<Long?>(null) }
    val d = day
    if (d == null) {
        // 日期选择器本身还是 material3 件, 外面的对话框是琉璃卡 (#281), 选择器不铺底
        AlertDialog(
            onDismissRequest = close,
            confirmButton = { TextButton({ day = date.selectedDateMillis ?: utcDay }) { M3Text("下一步") } },
            dismissButton = { TextButton(close) { M3Text("取消") } },
            text = { DatePicker(date, title = null, headline = null, showModeToggle = false, colors = DatePickerDefaults.colors(containerColor = Color.Transparent)) },
        )
        return
    }
    val time = rememberTimePickerState(cal.get(Calendar.HOUR_OF_DAY), cal.get(Calendar.MINUTE), is24Hour = true)
    AlertDialog(
        onDismissRequest = close,
        confirmButton = {
            TextButton({
                val utc = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = d }
                val local = Calendar.getInstance().apply {
                    clear()
                    set(utc.get(Calendar.YEAR), utc.get(Calendar.MONTH), utc.get(Calendar.DAY_OF_MONTH), time.hour, time.minute)
                }
                pick(local.timeInMillis)
                close()
            }) { M3Text("确定") }
        },
        dismissButton = { TextButton({ day = null }) { M3Text("上一步") } },
        text = { TimePicker(time) },
    )
}

/** 提醒要用到的权限: 通知 (13 起), 精确闹钟 (12 上要手动开), 闹钟全屏 (14 起要手动开)。缺的给入口, 齐了不显示。 */
@Composable
private fun Permissions(alarm: Boolean) {
    val c = Aioa.colors
    val context = LocalContext.current
    var bump by remember { mutableStateOf(0) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { bump++ }
    // 从系统设置开完权限回来时重查
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) bump++ }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val missing = remember(alarm, bump) { missingPermissions(context, alarm) }
    missing.forEach { (text, open) ->
        val fix = {
            if (open == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
            else open?.let { runCatching { context.startActivity(it) } }
            Unit
        }
        KitNotice(text, KitTone.Warning, Modifier.clickable(onClick = fix), action = { HxButton("去开启", fix, variant = HxButtonVariant.Link, size = HxButtonSize.Sm) })
    }
}

// (说明, 去设置的 Intent); Intent 为 null 表示用运行时权限弹窗
private fun missingPermissions(context: Context, alarm: Boolean): List<Pair<String, Intent?>> {
    val out = ArrayList<Pair<String, Intent?>>()
    val pkg = Uri.parse("package:${context.packageName}")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        out += "没有通知权限, 到点提醒弹不出来" to null
    }
    val am = context.getSystemService(AlarmManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && am?.canScheduleExactAlarms() == false) {
        out += "没有精确闹钟权限, 提醒可能晚几分钟" to Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg)
    }
    val nm = context.getSystemService(NotificationManager::class.java)
    if (alarm && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && nm?.canUseFullScreenIntent() == false) {
        out += "锁屏时闹钟不能全屏弹出, 只会响铃和横幅" to Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg)
    }
    return out
}

/** 今天起第 days 天的 hour 点; 今天已过就顺延一天。 */
private fun at(days: Int, hour: Int): Long {
    val cal = Calendar.getInstance().apply {
        add(Calendar.DAY_OF_YEAR, days)
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    if (cal.timeInMillis <= System.currentTimeMillis()) cal.add(Calendar.DAY_OF_YEAR, 1)
    return cal.timeInMillis
}

private fun nextMonday(): Long {
    val cal = Calendar.getInstance()
    val ahead = (Calendar.MONDAY - cal.get(Calendar.DAY_OF_WEEK) + 7) % 7
    return at(if (ahead == 0) 7 else ahead, MORNING)
}

@Composable
private fun Label(text: String) = Paragraph(text, Aioa.colors.textSecondary, 12, modifier = Modifier.padding(top = 6.dp))

@Composable
private fun Chip(label: String, on: Boolean, icon: String? = null, modifier: Modifier = Modifier, onClick: () -> Unit) =
    com.hengxin.aioa.kit.Chip(label, on, icon, modifier, onClick = onClick)

@Composable
private fun Toggle(title: String, hint: String, on: Boolean, set: (Boolean) -> Unit) {
    val c = Aioa.colors
    KitRowGroup { KitRow(title, hint, subLines = 2, end = { FlatSwitch(on, onChange = set) }, onClick = { set(!on) }) }
}
