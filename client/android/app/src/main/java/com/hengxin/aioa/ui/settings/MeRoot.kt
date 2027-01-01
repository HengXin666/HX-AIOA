package com.hengxin.aioa.ui.settings

import com.hengxin.hxui.ListGroup
import android.content.Context
import android.net.Uri
import android.os.PowerManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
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
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.TopBarRound
import com.hengxin.hxui.KitRow
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.chat.SelfAvatar
import com.hengxin.aioa.ui.people.roleName

private const val DOT = " · "
private val AVATAR = 48.dp

/** 根页摘要只读本机状态, 不碰 SettingsModel, 免得一进 "我的" 就拉起代理内核。 */
class MeSummary(
    val online: Boolean,
    val sources: Int?,
    val spaces: Int,
    // 我管理的工作区数与其中待审批的项目数 (服务端 manage / status, #310)
    val manages: Int = 0,
    val toApprove: Int = 0,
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

/**
 * S14 "我" 根页: 账号卡 (右侧 ⇄ 打开身份 sheet, S18) + 分组 (总线 / 插件 / 设备与服务器 / 管理 / 维护 / 外观与关于), 每组不超过 5 行 (settings-map.md);
 * 行是 40 玻璃图标块 + 标题 + 右侧当前值, 行间不画线。selected 用于平板两栏时高亮右侧正在看的项。
 */
@Composable
fun MeRoot(summary: MeSummary, selected: SettingsPage?, open: (SettingsPage) -> Unit, openWorkspace: () -> Unit, onBack: (() -> Unit)? = null, onIdentity: () -> Unit = {}) {
    val context = LocalContext.current
    val tick = rememberResumeTick()
    val config = remember(tick, summary.online) { ConfigStore.load(context) }
    val notify = remember(tick) { notificationsOn(context) }
    val account = remember(tick, summary.online) { Auth.load(context) }
    val battery = remember(tick) { batteryWhitelisted(context) }
    val version = remember { appVersion(context) }
    val host = serverHost(config?.server.orEmpty())
    val admin = account?.role == ROLE_OWNER || account?.role == ROLE_ADMIN
    // 新外壳里 "我" 没有顶栏与标签, 根页自己带返回钮 (#139)
    SettingsPageFrame(SettingsPage.ROOT.title, onBack) {
        val who = account?.let { it.display.ifEmpty { it.name } }
        AccountCard(who, roleName(account?.role), host, summary.online, selected == SettingsPage.ACCOUNT, { open(SettingsPage.ACCOUNT) }, onIdentity)
        SettingsGroup("总线") {
            PageRow(SettingsPage.NOTIFY, if (notify) TEXT_ON else TEXT_OFF, selected, open)
            PageRow(SettingsPage.SOURCES, summary.sources?.let { "$it 个" }.orEmpty(), selected, open)
            PageRow(SettingsPage.INTEGRATIONS, "", selected, open)
            // 待处理的共享邀请数 (#204)
            androidx.compose.runtime.LaunchedEffect(summary.online) { if (summary.online) com.hengxin.aioa.ui.ctx.CtxGrants.ensure(context) }
            PageRow(SettingsPage.CTX, com.hengxin.aioa.ui.ctx.CtxGrants.mine?.size?.takeIf { it > 0 }?.let { "$it 个" }.orEmpty(), selected, open)
            PageRow(SettingsPage.SHARES, com.hengxin.aioa.ui.share.ShareState.inbox.takeIf { it > 0 }?.let { "$it 条邀请" }.orEmpty(), selected, open)
        }
        SettingsGroup("插件") {
            PageRow(SettingsPage.PLUGINS, "已装 · 市场", selected, open)
            NavRow(WORKSPACE_ICON, WORKSPACE_TITLE, if (summary.spaces > 0) "${summary.spaces} 个" else "未下发", onClick = openWorkspace)
        }
        SettingsGroup("设备与服务器") {
            PageRow(SettingsPage.SERVER, host.ifEmpty { "未配置" }, selected, open)
            PageRow(SettingsPage.PROXY, if (config?.proxyEnabled == true) "订阅" else TEXT_DIRECT, selected, open)
            NavRow("key-round", SITES_TITLE, "内置浏览器") { BrowserSites.open(context) }
            PageRow(SettingsPage.STORAGE, if (account?.role == ROLE_OWNER) "用量与路由" else "本机缓存", selected, open)
            PageRow(SettingsPage.SYSTEM, if (battery) "已加白名单" else "待设置", selected, open)
        }
        if (admin || summary.manages > 0) {
            SettingsGroup("管理") {
                if (admin) PageRow(SettingsPage.MEMBERS, "", selected, open)
                if (summary.manages > 0) PageRow(SettingsPage.WORKSPACES, summary.toApprove.takeIf { it > 0 }?.let { "$it 个待审批" }.orEmpty(), selected, open)
                if (admin) PageRow(SettingsPage.CF_USAGE, "", selected, open)
                if (account?.role == ROLE_OWNER) PageRow(SettingsPage.SENDERS, "", selected, open)
                if (account?.role == ROLE_OWNER) PageRow(SettingsPage.PROMPTS, "只读", selected, open)
            }
        }
        // 维护 (#2601): 低频的诊断与一次性操作, 管理与设备两组各回到 5 行以内; 同 Web 我的 → 维护
        SettingsGroup(MAINTAIN_GROUP) {
            PageRow(SettingsPage.LINK_LOG, "", selected, open)
            // 域迁成项目 (#2541): 看计划, 执行, 结果, 回滚
            if (account?.role == ROLE_OWNER) PageRow(SettingsPage.CONVERGE, "", selected, open)
        }
        SettingsGroup("外观与关于") {
            PageRow(SettingsPage.APPEARANCE, "壁纸与样式", selected, open)
            // 头像 (#2123, 同 Web 设置 → 头像): 头像包, 没设头像时, 谁在用; 放在外观旁
            PageRow(SettingsPage.AVATARS, avatarsSummary(AvatarStore.state.collectAsState().value), selected, open)
            PageRow(SettingsPage.UPDATE, version, selected, open)
            PageRow(SettingsPage.ABOUT, "", selected, open)
        }
    }
}

@Composable
private fun PageRow(page: SettingsPage, value: String, selected: SettingsPage?, open: (SettingsPage) -> Unit) {
    NavRow(page.icon, page.title, value, selected == page) { open(page) }
}

/** 账号卡: kit KitRow (选中底由 kit 给) + 头像 + 名 · 角色 / 服务器, 右侧在线状态; ⇄ (44) 是身份 sheet, 卡身点进账号页。 */
@Composable
private fun AccountCard(who: String?, role: String, host: String, online: Boolean, selected: Boolean, onClick: () -> Unit, onIdentity: () -> Unit) {
    val c = Aioa.colors
    val state = stringResource(if (online) R.string.status_online else R.string.status_offline)
    ListGroup {
        KitRow(
            "${who ?: Me.name ?: stringResource(R.string.app_name)}$DOT$role",
            host,
            status = state,
            statusColor = if (online) c.success else c.warning,
            selected = selected,
            lead = { SelfAvatar(AVATAR) },
            end = { TopBarRound("chevrons-up-down", false, "切换身份", onIdentity) },
            onClick = onClick,
        )
    }
}
