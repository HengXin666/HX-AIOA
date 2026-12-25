package com.hengxin.aioa.ui.todo

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.kit.TodoRow
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.kitToast
import java.util.Calendar

private const val ALARM_LABEL_MAX = 40

/**
 * 待办详情下面的本机事 (#1310, 原来在手写的详情与编辑里): 设了提醒时缺哪个手机权限给一个去开的入口,
 * 24 小时内要提醒的给 "系统闹钟" (交给手机自带的时钟 App); 详情本身是插件界面, 这些服务端做不了。
 */
@Composable
fun TodoDeviceBar(r: TodoRow) {
    if (r.remind == null || r.due == null || r.finished) return
    Permissions(r.alarm)
    val context = LocalContext.current
    r.fireAt?.takeIf { it - System.currentTimeMillis() in 0 until DAY_MS }?.let { at ->
        HxButton("系统闹钟", { setSystemAlarm(context, at, r.title) }, Modifier.fillMaxWidth(), HxButtonVariant.Secondary, icon = "alarm-clock")
    }
}

/** 交给手机自带的时钟 App 定一个闹钟 (不弹它的界面); 没有时钟 App 时提示。系统闹钟只能按 "时:分" 设下一次, 所以只给 24 小时内的提醒用。 */
private fun setSystemAlarm(context: Context, at: Long, title: String) {
    val cal = Calendar.getInstance().apply { timeInMillis = at }
    val intent = Intent(AlarmClock.ACTION_SET_ALARM)
        .putExtra(AlarmClock.EXTRA_HOUR, cal.get(Calendar.HOUR_OF_DAY))
        .putExtra(AlarmClock.EXTRA_MINUTES, cal.get(Calendar.MINUTE))
        .putExtra(AlarmClock.EXTRA_MESSAGE, title.take(ALARM_LABEL_MAX))
        .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val ok = runCatching { context.startActivity(intent) }.isSuccess
    kitToast(if (ok) "已在系统时钟设 ${clock(at)} 的闹钟" else "没找到系统时钟 App")
}

/** 提醒要用到的权限: 通知 (13 起), 精确闹钟 (12 上要手动开), 闹钟全屏 (14 起要手动开)。缺的给入口, 齐了不显示。 */
@Composable
private fun Permissions(alarm: Boolean) {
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
        KitNotice(text, KitTone.Warning, Modifier.kitClickable(onClick = fix), action = { HxButton("去开启", fix, variant = HxButtonVariant.Link, size = HxButtonSize.Sm) })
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
