package com.hengxin.aioa.ui.settings

import com.hengxin.hxui.kitToast
import android.annotation.SuppressLint
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.link.LinkService
import com.hengxin.aioa.link.NotifyKit
import com.hengxin.aioa.link.PowerMode
import com.hengxin.hxui.CheckItem
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.Point
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.PUSH_GUIDE_TITLE
import com.hengxin.aioa.ui.notificationsOn
import com.hengxin.aioa.ui.NotifyState
import com.hengxin.aioa.ui.SettingsModel
import com.hengxin.aioa.ui.SystemActions
import com.hengxin.aioa.ui.updates.UPDATES_TITLE
import com.hengxin.aioa.update.AutoDownload
import com.hengxin.aioa.update.InstallPermission

// 与 Notifier 的通知 id 错开, 测试通知不覆盖真实未读汇总
private const val NOTIFY_ID_TEST = 99
private val AUTO_DOWNLOAD_ICONS = mapOf(AutoDownload.WIFI to "download", AutoDownload.ANY to "globe", AutoDownload.OFF to "ban")
private const val TEST_TEXT = "这是一条测试通知。能在顶部弹出, 锁屏可见, 有声音振动, 就说明设置好了。"
// 省电模式这一行的皮 (#578), 行为在 :link 的切点 link.power.policy
private const val POWER_POINT = "ui.settings.power"
private val POWER_HINTS = mapOf(
    PowerMode.AUTO to "熄屏且手机进入深睡, 或系统省电模式开着时少唤醒; 亮屏与充电照常",
    PowerMode.ALWAYS to "一直按省电档, 不在前台时新消息最晚约 10 分钟到",
    PowerMode.OFF to "一直照常保活",
)

/** 通知设置: 权限状态, 进入 "新消息" 渠道设置 (MIUI 悬浮与锁屏通知引导), 测试通知。 */
@Composable
fun NotifyPage(actions: SystemActions, notify: NotifyState, onBack: (() -> Unit)?) {
    val c = Aioa.colors
    val context = LocalContext.current
    val tick = rememberResumeTick()
    val on = remember(tick) { notificationsOn(context) }
    val owner = remember { com.hengxin.aioa.config.Auth.load(context)?.role == ROLE_OWNER }
    SettingsPageFrame(SettingsPage.NOTIFY.title, onBack) {
        SettingsGroup(TEXT_STATUS) { InfoRow("通知权限", if (on) TEXT_ON else TEXT_OFF, if (on) c.success else c.danger) }
        // 全局一层 (#259): notifyAll 是个人设置, /settings 现在只有母号能读写, 子号不显示
        if (owner) SettingsGroup("提醒", "默认只提醒 @我 与自己的 Agent, 单聊每条都提醒。群和域自己设的盖住这里, 长按群或域改。") {
            SwitchRow("所有消息都提醒", notify.all, "群里每条消息都响铃") { notify.saveAll(it) }
        }
        SettingsGroup("渠道", stringResource(R.string.notify_hint)) {
            ActionRow(stringResource(R.string.action_notify_settings), "bell", onClick = actions.notificationSettings)
        }
        SettingsGroup("测试", "发送前请确认上面的通知权限已开启。") {
            ActionRow("发送测试通知", "send") { postTest(context) }
        }
    }
}

@SuppressLint("MissingPermission")
private fun postTest(context: Context) {
    if (!notificationsOn(context)) {
        kitToast("通知权限未开启, 请先进入渠道设置打开。", long = true)
        return
    }
    val notification = NotifyKit.builder(context, Constants.CHANNEL_MESSAGE, R.drawable.ic_stat_message)
        .setContentTitle(context.getString(R.string.app_name))
        .setContentText(TEST_TEXT)
        .setStyle(NotificationCompat.BigTextStyle().bigText(TEST_TEXT))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .build()
    runCatching { NotificationManagerCompat.from(context).notify(NOTIFY_ID_TEST, notification) }
}

/** 系统权限: 电池优化白名单, 自启动, 安装未知应用, 插件定位; 每次回到前台重读状态。 */
@Composable
fun SystemPage(actions: SystemActions, onBack: (() -> Unit)?) {
    val c = Aioa.colors
    val context = LocalContext.current
    val tick = rememberResumeTick()
    val battery = remember(tick) { batteryWhitelisted(context) }
    val install = remember(tick) { context.packageManager.canRequestPackageInstalls() }
    val located = remember(tick) { com.hengxin.aioa.link.Sense.granted(context) }
    val notify = remember(tick) { notificationsOn(context) }
    SettingsPageFrame(SettingsPage.SYSTEM.title, onBack) {
        SettingsGroup("后台保活", "红米等系统会在后台限制应用。加入电池优化白名单 (省电策略选 \"无限制\") 并允许自启动, 消息才能及时到达。") {
            ActionRow(PUSH_GUIDE_TITLE, "bell", if (notify && battery) "已完成" else "待设置", onClick = actions.pushGuide)
            RowDivider()
            ActionRow(stringResource(R.string.action_battery), "shield-check", if (battery) "已加入" else "未加入", onClick = actions.battery)
            RowDivider()
            PowerModeRow()
            RowDivider()
            ActionRow(stringResource(R.string.action_app_settings), "settings", onClick = actions.appSettings)
        }
        SettingsGroup("安装", "自动更新需要 \"安装未知应用\" 授权, 允许后返回本应用即可。") {
            ActionRow("安装未知应用", "hard-drive", if (install) TEXT_ALLOWED else TEXT_NOT_ALLOWED) {
                runCatching { context.startActivity(InstallPermission.intent(context)) }
            }
        }
        // 手机感知 (#223): 插件要盯地点时在通知里单独问; 这里只看状态, 改在系统的应用设置里
        SettingsGroup("定位 (插件)", "插件 (如地铁通勤) 在你允许后, 进出它关心的地点时读一次定位上报; 后台要选 \"始终允许\"。") {
            ActionRow("定位", "globe", if (located) TEXT_ALLOWED else TEXT_NOT_ALLOWED, onClick = actions.appSettings)
        }
        if (!battery) SettingsGroup { NoteRow("未加入白名单时, 后台长连接可能被系统断开。", c.warning) }
    }
}

/** 省电模式: 自动 (默认) / 总是 / 关, 改了立刻交给 :link 按新档位排看门狗。 */
@Composable
private fun PowerModeRow() = Point(POWER_POINT) {
    val context = LocalContext.current
    var mode by remember { mutableStateOf(ConfigStore.powerMode(context)) }
    MenuRow("省电模式", mode.label, meta = POWER_HINTS.getValue(mode), lead = { GlassGlyph("gauge") }) { done ->
        PowerMode.entries.forEach { m ->
            CheckItem(m.label, m == mode, {
                mode = m
                ConfigStore.setPowerMode(context, m)
                LinkService.powerModeChanged(context)
                done()
            }, hint = POWER_HINTS.getValue(m))
        }
    }
}

/** 更新: 当前版本, 下载路由, 检查更新, 待安装版本说明, 更新动态 (全部版本, #1150)。 */
@Composable
fun UpdatePage(model: SettingsModel, onBack: (() -> Unit)?) {
    val c = Aioa.colors
    var all by rememberSaveable { mutableStateOf(false) }
    BackHandler(enabled = all) { all = false }
    if (all) return UpdatesPage("安卓 ${model.version}") { all = false }
    SettingsPageFrame(SettingsPage.UPDATE.title, onBack) {
        SettingsGroup("版本") {
            InfoRow("当前版本", model.version)
            RowDivider(false)
            InfoRow("更新下载", model.updateRoute())
        }
        SettingsGroup("自动更新", "距上次检查超过 6 小时, 打开 App 时直接查 GitHub; 下载好后提示安装。首次安装需在系统界面确认一次, 之后 Android 12+ 一般可免确认。") {
            SwitchRow("打开时自动检查更新", model.autoCheck) { model.changeAutoCheck(it) }
        }
        if (model.autoCheck) {
            SettingsGroup("自动下载") {
                AutoDownload.entries.forEachIndexed { i, m ->
                    if (i > 0) RowDivider()
                    ChoiceRow(AUTO_DOWNLOAD_ICONS.getValue(m), m.label, model.autoDownload == m) { model.changeAutoDownload(m) }
                }
            }
        }
        SettingsGroup {
            ActionRow(
                stringResource(R.string.action_check_update),
                ICON_REFRESH,
                if (model.updating) "检查中..." else "",
                enabled = !model.updating,
                onClick = model::checkUpdate,
            )
            if (model.updateText.isNotEmpty()) {
                RowDivider(false)
                NoteRow(model.updateText, c.textSecondary)
            }
        }
        model.pendingNotes?.let { note ->
            SettingsGroup(stringResource(R.string.pending_notes, note.versionName)) {
                note.lines.forEachIndexed { i, line ->
                    if (i > 0) RowDivider(false)
                    NoteRow(line.kind?.let { "${it.label} · ${line.text}" } ?: "· ${line.text}")
                }
            }
        }
        SettingsGroup { NavRow("megaphone", UPDATES_TITLE, "全部版本, 与 Web 同一份", onClick = { all = true }) }
    }
}
