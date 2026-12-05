package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.NotificationManagerCompat
import com.hengxin.aioa.kit.PushGuideSheet
import com.hengxin.aioa.kit.PushGuideState
import com.hengxin.aioa.ui.settings.batteryWhitelisted
import com.hengxin.aioa.ui.settings.rememberResumeTick

/** 推送引导 (#322) 是否看过: 本机一个标记, 完成 / 跳过后写上, 之后只从 我 → 系统 打开。 */
object PushGuideStore {
    private const val PREFS = "push_guide"
    private const val KEY_SEEN = "seen"

    fun load(context: Context) = PushGuideState(seen = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_SEEN, false))

    fun markSeen(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_SEEN, true).apply()
    }
}

fun notificationsOn(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

/** 推送引导弹层: 两项状态在回到前台时重读 (系统权限框, 设置页回来都会走 ON_RESUME)。 */
@Composable
fun PushGuideHost(actions: SystemActions, onClose: () -> Unit) {
    val context = LocalContext.current
    val tick = rememberResumeTick()
    val notify = remember(tick) { notificationsOn(context) }
    val battery = remember(tick) { batteryWhitelisted(context) }
    PushGuideSheet(notify, battery, actions.notifyPermission, actions.battery, onClose)
}
