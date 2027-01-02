package com.hengxin.aioa.ui

import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.ui.pview.BgmOAuthLink
import com.hengxin.hxui.kitToast
import com.hengxin.aioa.ui.settings.rememberWallpaper
import com.hengxin.hxui.page
import com.hengxin.hxui.WallpaperHost
import androidx.compose.runtime.CompositionLocalProvider
import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.activity.SystemBarStyle
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import com.hengxin.aioa.ui.settings.PluginEvents
import com.hengxin.aioa.ui.settings.PluginContrib
import com.hengxin.aioa.ui.settings.PluginTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import com.hengxin.aioa.browser.BrowserUriHandler
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.config.AppearanceStore
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.hxui.LocalReduceMotion
import com.hengxin.aioa.kit.PushGuideState
import com.hengxin.aioa.update.AutoUpdate
import com.hengxin.aioa.update.ReleaseNote
import com.hengxin.aioa.update.ReleaseNotes
import com.hengxin.aioa.update.Updater
import com.hengxin.aioa.link.LinkService
import com.hengxin.aioa.link.NavRouter

class MainActivity : ComponentActivity() {

    private val chat: ChatModel by viewModels()
    private val settings: SettingsModel by viewModels()
    private val usage by lazy { com.hengxin.aioa.data.UsageLog(applicationContext) }

    // 非空时显示更新公告抽屉
    private var notes by mutableStateOf<List<ReleaseNote>?>(null)

    // 还没配置时从邀请链接带来的邀请码, 预填进注册页
    private var joinCode by mutableStateOf("")

    // 推送引导 (#322): 首次连上服务端时弹一次, 完成 / 跳过后只从 我 → 系统 打开
    private var guide by mutableStateOf(PushGuideState(seen = true))

    // 系统框不再弹 (拒绝过两次) 时结果直接是拒绝, 这时改进通知设置页
    private val notifyPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (!ok && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) openNotificationSettings()
    }

    // 手机感知 (#223): 通知里点了 "允许" 后先要前台定位, 再要后台定位 (安卓 11 起会转到系统设置页); 完了让 :link 进程重新注册围栏
    private val senseBackground = registerForActivityResult(ActivityResultContracts.RequestPermission()) { senseApplied() }
    private val senseLocation = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        val fine = r[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (fine && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) senseBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION) else senseApplied()
    }

    private fun senseApplied() = sendBroadcast(Intent(Constants.ACTION_SENSE_SYNC).setClass(this, com.hengxin.aioa.link.SenseReceiver::class.java))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        com.hengxin.aioa.data.StartTrace.mark("界面 onCreate")
        enableEdgeToEdge()
        guide = PushGuideStore.load(this)
        if (chat.configured) LinkService.start(this)
        handleLink(intent)
        announce()
        val actions = SystemActions(::requestBatteryWhitelist, ::openAppSettings, ::openNotificationSettings, ::requestNotifications) { guide = guide.reopen() }
        chat.setup = actions.pushGuide
        val uriHandler = BrowserUriHandler(this)
        // 外部链接胶囊的本机标题与群名 (#1852): 只读本机缓存, 不发请求
        val extLinks = com.hengxin.aioa.ui.chat.ExtLinkStore(this, lifecycleScope) { chat.groups.directory.title(it) }
        setContent {
            var prefs by remember { mutableStateOf(AppearanceStore.load(this)) }
            LaunchedEffect(Unit) { com.hengxin.aioa.data.StartTrace.mark("首次组合完成") }
            // 插件扩展点 (主题, 命令, 消息渲染): 本地缓存先用, 连上或插件变化时重拉
            PluginContrib.load(this)
            val themes by PluginTheme.flow.collectAsState()
            val pluginRev by PluginEvents.rev.collectAsState()
            LaunchedEffect(pluginRev, chat.online) { if (chat.configured && chat.online) PluginContrib.refresh(this@MainActivity) }
            val wall = rememberWallpaper(prefs)
            val appearance = prefs.resolve(isSystemInDarkTheme(), themes).copy(dynamic = rememberMonet(), liuli = rememberLiuli(wall))
            AioaTheme(appearance) { CompositionLocalProvider(LocalReduceMotion provides rememberReduceMotion(), com.hengxin.aioa.kit.LocalTopicRefLook provides com.hengxin.aioa.kit.TopicRefLook.of(prefs.topicRef), com.hengxin.aioa.kit.LocalTopicRefBody provides com.hengxin.aioa.kit.TopicRefBody.of(prefs.topicRefBody), com.hengxin.aioa.kit.LocalTurnLayout provides com.hengxin.aioa.kit.TurnLayout.of(prefs.turn), com.hengxin.aioa.ui.chat.LocalChatFlow provides com.hengxin.aioa.ui.chat.OneCards.flowOf(prefs.chatFlow, prefs.chatLook()), com.hengxin.aioa.kit.LocalExtLinkPrefs provides prefs.extLinkPrefs(), com.hengxin.aioa.kit.LocalExtLinks provides extLinks) { WallpaperHost(wall) {
                SystemBars(appearance.dark)
                AioaMaterial(appearance.dark) {
                    // 文本里的链接 (Markdown 等) 也进内置浏览器; 选图 (#535) 根上挂一次
                    ImagePickerRoot { com.hengxin.aioa.ui.settings.AvatarLocals { CompositionLocalProvider(LocalUriHandler provides uriHandler) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                        if (!chat.configured) {
                            // 首次配置保存后进入主界面; 之后的修改都在 "我的" 里
                            SettingsScreen(settings, joinCode) {
                                chat.onConfigSaved()
                                chat.resume()
                            }
                        } else {
                            Shell(chat, { settings }, actions, prefs, { next ->
                                prefs = next
                                AppearanceStore.save(this@MainActivity, next)
                            })
                        }
                        // 换头像弹层 (#2123): 设置 → 头像, 群资料长按, 接哪个账号, 云 Agent 账号资料都经 AvatarPick.open 开它
                        if (chat.configured) com.hengxin.aioa.ui.settings.AvatarPickHost()
                        LaunchedEffect(chat.configured, chat.online) { if (chat.configured && chat.online) guide = guide.onOnline() }
                        if (guide.open && chat.configured && notes == null) PushGuideHost(actions, ::closeGuide)
                        val ready by AutoUpdate.ready.collectAsState()
                        notes?.let { NotesSheet(it, ::closeNotes) } ?: ready?.let { r ->
                            ReadySheet(r, { AutoUpdate.install(this@MainActivity) }, AutoUpdate::dismiss)
                        }
                    } } } }
                }
            } } }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
    }

    // hxaioa://join?server=..&code=..: 已登录就弹加入框, 没配置就预填服务地址和邀请码
    private fun handleLink(intent: Intent?) {
        intent?.getStringExtra(Constants.EXTRA_OPEN_GROUP)?.let { key ->
            intent.removeExtra(Constants.EXTRA_OPEN_GROUP)
            if (chat.configured) chat.groups.openAt(key, 0)
        }
        intent?.getStringExtra(Constants.EXTRA_SENSE_ALLOW)?.let { plugin ->
            intent.removeExtra(Constants.EXTRA_SENSE_ALLOW)
            com.hengxin.aioa.link.Sense.decide(this, plugin, allow = true)
            senseLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
        // 插件命令的桌面快捷方式 (#223): 直接执行那条命令
        intent?.getStringExtra(com.hengxin.aioa.ui.settings.PluginShortcuts.EXTRA)?.let { key ->
            intent.removeExtra(com.hengxin.aioa.ui.settings.PluginShortcuts.EXTRA)
            if (chat.configured) com.hengxin.aioa.ui.settings.PluginShortcuts.run(this, key, chat::sendTo)
        }
        // 通知点开的跳转目标 (NavTarget JSON 或 Web 地址; 小米推送透传叫 open): 交给 NavRouter, 外壳组合好后接走;
        // 进群的目标在组合前就打开 (#1848): 冷启动第一帧只组合群页, 不先组合首页再切过去 (首页首次组合在慢机上要 4 到 8 秒)
        listOf(Constants.EXTRA_NAV, Constants.EXTRA_OPEN).forEach { k ->
            val raw = intent?.getStringExtra(k) ?: return@forEach
            intent.removeExtra(k)
            if (!chat.configured) return@forEach
            when (val t = NavRouter.parse(raw)) {
                is NavTarget.Chat -> chat.groups.openAt(t.channel, t.seq ?: 0)
                else -> NavRouter.open(t)
            }
        }
        val uri = intent?.data ?: return
        // hxaioa://bgm/callback?code=..&state=.. (#931): 用 App 的登录态完成 bgm 连接, 提示结果并打开番剧记录
        BgmOAuthLink.parse(uri.scheme, uri.host, uri.path, uri.getQueryParameter("code"), uri.getQueryParameter("state"))?.let { cb ->
            intent.data = null
            if (!chat.configured) { kitToast("先登录 AIOA, 再回番剧记录重新授权"); return }
            lifecycleScope.launch {
                kitToast(BgmOAuthLink.finish(this@MainActivity, cb))
                NavRouter.open(NavTarget.Plugin(Constants.BGM_PLUGIN))
            }
            return
        }
        if (uri.scheme != Constants.APP_SCHEME || uri.host != Constants.JOIN_HOST) return
        val code = uri.getQueryParameter(Constants.QUERY_CODE)?.ifEmpty { null } ?: return
        intent.data = null
        if (chat.configured) {
            chat.groups.pendingInvite = code
        } else {
            uri.getQueryParameter(Constants.QUERY_SERVER)?.ifEmpty { null }?.let { settings.server = it }
            joinCode = code
        }
    }

    override fun onStart() {
        super.onStart()
        usage.begin()
        chat.resume()
        AutoUpdate.onStart(this)
    }

    // 新版本首次启动弹一次更新公告; 本地没有说明时会拉一次 update.json, 放后台线程
    private fun announce() {
        val context = applicationContext
        Thread {
            val note = runCatching { Updater(context).announcement() }.getOrNull() ?: return@Thread
            runOnUiThread { notes = listOf(note) }
        }.start()
    }

    private fun closeGuide() {
        guide = guide.close()
        PushGuideStore.markSeen(this)
    }

    // 安卓 13 起要运行时权限; 更早的系统通知默认开, 被关了只能去设置页
    private fun requestNotifications() {
        if (notificationsOn(this)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) notifyPermission.launch(Manifest.permission.POST_NOTIFICATIONS) else openNotificationSettings()
    }

    private fun closeNotes() {
        notes = null
        val context = applicationContext
        Thread { runCatching { ReleaseNotes.markShown(context, Updater(context).currentVersion()) } }.start()
    }

    override fun onStop() {
        AutoUpdate.onStop()
        chat.pause()
        usage.end()
        com.hengxin.aioa.data.AppPower.sample(applicationContext, "ui")
        com.hengxin.aioa.data.LocalTally.flush(applicationContext, "ui")
        super.onStop()
    }

    // 已在白名单时系统请求弹窗不会再出现, 所以改为打开红米的省电策略页
    @SuppressLint("BatteryLife")
    private fun requestBatteryWhitelist() {
        val power = getSystemService(PowerManager::class.java)
        if (!power.isIgnoringBatteryOptimizations(packageName)) {
            val request = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                .setData(Uri.fromParts(SCHEME_PACKAGE, packageName, null))
            if (tryStart(request)) return
        }
        val miui = Intent().setClassName(MIUI_POWER_PKG, MIUI_POWER_ACTIVITY)
            .putExtra("package_name", packageName)
            .putExtra("package_label", getString(R.string.app_name))
        val opened = tryStart(miui) || tryStart(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) || tryStart(appDetails())
        val tip = if (opened) R.string.battery_already else R.string.battery_open_failed
        kitToast(getString(tip), long = true)
    }

    // 先试红米的自启动管理页, 不行再退回应用详情页
    private fun openAppSettings() {
        tryStart(Intent().setClassName(MIUI_SECURITY_PKG, MIUI_AUTOSTART_ACTIVITY)) || tryStart(appDetails())
    }

    private fun appDetails() = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        .setData(Uri.fromParts(SCHEME_PACKAGE, packageName, null))

    private fun tryStart(intent: Intent): Boolean = runCatching { startActivity(intent) }.isSuccess

    // MIUI 默认关闭 "悬浮通知" 和 "锁屏通知", 代码无法打开, 只能直达渠道设置页让用户手动开
    private fun openNotificationSettings() {
        val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            .putExtra(Settings.EXTRA_CHANNEL_ID, Constants.CHANNEL_MESSAGE)
        runCatching { startActivity(intent) }.onFailure {
            startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
        }
    }

    private companion object {
        const val SCHEME_PACKAGE = "package"
        const val MIUI_POWER_PKG = "com.miui.powerkeeper"
        const val MIUI_POWER_ACTIVITY = "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"
        const val MIUI_SECURITY_PKG = "com.miui.securitycenter"
        const val MIUI_AUTOSTART_ACTIVITY = "com.miui.permcenter.autostart.AutoStartManagementActivity"
    }
}

/** 系统栏全透明, 图标随主题; 关掉三键导航的半透明遮罩, 让壁纸铺到底。 */
@Composable
private fun ComponentActivity.SystemBars(dark: Boolean) {
    SideEffect {
        val style = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark }
        enableEdgeToEdge(style, style)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
    }
}
