package com.hengxin.aioa.ui.settings

import android.content.Context
import android.net.Uri
import android.os.PowerManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hengxin.aioa.R
import com.hengxin.aioa.browser.BrowserSites
import com.hengxin.aioa.browser.SITES_TITLE
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.pointerTap
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.chat.ChatAvatar

private const val NAME_SP = 17
private const val SUB_SP = 13
private val AVATAR = 56.dp

/** 根页摘要只读本机状态, 不碰 SettingsModel, 免得一进 "我的" 就拉起代理内核。 */
class MeSummary(
    val online: Boolean,
    val sources: Int?,
    val spaces: Int,
)

/** 每次回到前台加一, 用来重读系统权限等外部状态 (用户可能刚从系统设置页回来)。 */
@Composable
fun rememberResumeTick(): Int {
    var tick by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) tick++ }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return tick
}

fun appVersion(context: Context): String =
    runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull().orEmpty()

fun serverHost(raw: String): String = raw.trim().takeIf { it.isNotEmpty() }?.let { Uri.parse(it).host ?: it }.orEmpty()

fun notificationsOn(context: Context) = NotificationManagerCompat.from(context).areNotificationsEnabled()

fun batteryWhitelisted(context: Context) =
    context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

/** "我的" 根页: 顶部账号卡 + 分组列表; selected 用于平板两栏时高亮右侧正在看的项。 */
@Composable
fun MeRoot(summary: MeSummary, selected: SettingsPage?, open: (SettingsPage) -> Unit, openWorkspace: () -> Unit, onBack: (() -> Unit)? = null) {
    val context = LocalContext.current
    val tick = rememberResumeTick()
    val config = remember(tick, summary.online) { ConfigStore.load(context) }
    val notify = remember(tick) { notificationsOn(context) }
    val account = remember(tick, summary.online) { Auth.load(context) }
    val battery = remember(tick) { batteryWhitelisted(context) }
    val version = remember { appVersion(context) }
    val host = serverHost(config?.server.orEmpty())
    // 新外壳里 "我的" 没有顶栏与标签, 根页自己带返回钮 (#139)
    SettingsPageFrame(SettingsPage.ROOT.title, onBack) {
        val who = account?.let { it.display.ifEmpty { it.name } }
        AccountCard(who, host, summary.online, selected == SettingsPage.ACCOUNT) { open(SettingsPage.ACCOUNT) }
        // 分组按 "多常用" 排: 常用 → 数据 → 存储 → 连接 → 管理 (只有主人 / 管理员) → 系统; 账号由顶部卡片进入
        SettingsGroup("常用") {
            PageRow(SettingsPage.NOTIFY, if (notify) TEXT_ON else TEXT_OFF, selected, open)
            RowDivider()
            PageRow(SettingsPage.APPEARANCE, "壁纸与样式", selected, open)
        }
        SettingsGroup("数据") {
            PageRow(SettingsPage.SOURCES, summary.sources?.let { "$it 个" }.orEmpty(), selected, open)
            RowDivider()
            PageRow(SettingsPage.INTEGRATIONS, "", selected, open)
            RowDivider()
            PageRow(SettingsPage.PLUGINS, "", selected, open)
            RowDivider()
            // 待处理的共享邀请数 (#204)
            PageRow(SettingsPage.SHARES, com.hengxin.aioa.ui.share.ShareState.inbox.takeIf { it > 0 }?.let { "$it 条邀请" }.orEmpty(), selected, open)
            RowDivider()
            NavRow(WORKSPACE_ICON, WORKSPACE_TITLE, if (summary.spaces > 0) "${summary.spaces} 个" else "未下发", onClick = openWorkspace)
            RowDivider()
            PageRow(SettingsPage.STORAGE, if (account?.role == ROLE_OWNER) "用量与路由" else "本机缓存", selected, open)
        }
        SettingsGroup("连接") {
            PageRow(SettingsPage.SERVER, host.ifEmpty { "未配置" }, selected, open)
            RowDivider()
            PageRow(SettingsPage.PROXY, if (config?.proxyEnabled == true) "订阅" else TEXT_DIRECT, selected, open)
            RowDivider()
            NavRow("key-round", SITES_TITLE, "内置浏览器") { BrowserSites.open(context) }
            RowDivider()
            PageRow(SettingsPage.LINK_LOG, "", selected, open)
        }
        if (account?.role == ROLE_OWNER || account?.role == ROLE_ADMIN) {
            SettingsGroup("管理") {
                PageRow(SettingsPage.MEMBERS, "", selected, open)
                RowDivider()
                PageRow(SettingsPage.CF_USAGE, "", selected, open)
                if (account.role == ROLE_OWNER) {
                    RowDivider()
                    PageRow(SettingsPage.SENDERS, "", selected, open)
                }
            }
        }
        SettingsGroup("系统") {
            PageRow(SettingsPage.SYSTEM, if (battery) "已加白名单" else "待设置", selected, open)
            RowDivider()
            PageRow(SettingsPage.UPDATE, version, selected, open)
            RowDivider()
            PageRow(SettingsPage.ABOUT, "", selected, open)
        }
    }
}

@Composable
private fun PageRow(page: SettingsPage, value: String, selected: SettingsPage?, open: (SettingsPage) -> Unit) {
    NavRow(page.icon, page.title, value, selected == page) { open(page) }
}

@Composable
private fun AccountCard(who: String?, host: String, online: Boolean, selected: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    // 与下面的分组同一种卡 (石墨表面 / 浅色细边), 只是行更高; 选中 (平板右栏正在看) 时铺一层浅底
    ListGroup { Row(
        Modifier.fillMaxWidth().background(if (selected) c.surfaceAlt else Color.Transparent).pointerTap(onClick).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // 账号头像 (#144): 与侧栏同一来源 (Me.face: 账号上的 user.avatar, 没有用旧设置里的), 没有或加载失败用昵称首字, 不再用 App 图片
        val face by Me.face.collectAsState()
        ChatAvatar(who ?: Me.label, face, AVATAR)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(who ?: Me.name ?: stringResource(R.string.app_name), c.text, NAME_SP, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                StatusDot(online)
                val state = stringResource(if (online) R.string.status_online else R.string.status_offline)
                Text(if (host.isEmpty()) state else "$state · $host", c.textSecondary, SUB_SP)
            }
        }
        Icon("chevron-right", c.textSecondary, 16.dp)
    } }
}
