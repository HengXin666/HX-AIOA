package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.link.NavTarget
import com.hengxin.aioa.ui.pview.PluginMounts
import com.hengxin.aioa.ui.pview.PluginPageNav
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.mountsIn
import com.hengxin.aioa.ui.pview.pickPluginPage
import com.hengxin.aioa.ui.settings.SettingsPage
import kotlinx.coroutines.delay

// 插件空间的 id 前缀, 与服务端 RESERVED_SPACE_PREFIX 一致
private const val PLUGIN_SPACE_PREFIX = "widgets:"
// 冷启动时空间与挂载清单还没到, 插件目标最多等这么久再按 "只开总览" 处理
private const val PLUGIN_WAIT_MS = 5_000L

/** 插件自己的空间: 没隐藏的优先。 */
internal fun pluginSpace(spaces: List<Space>, plugin: String): Space? =
    spaces.filter { it.id == PLUGIN_SPACE_PREFIX + plugin }.minByOrNull { if (it.layout.hidden) 1 else 0 }

/**
 * 接走 [NavRouter] 的跳转目标并切页 (提醒直达; 冷启动与前台都走这里): 群 -> 进群定位; Agent GUI -> 安卓没有这页, 内置浏览器开 Web 的同一地址;
 * 网页 -> 内置浏览器; 资源页 -> 资源站子页 (主机详情, hosts/<探针名>/disk 定位磁盘走势); 插件 -> app.page 挂载优先 (子路径交给插件界面), 否则插件空间, 否则总览, 再把 path 交给插件注册的处理器。
 */
@Composable
internal fun NavDispatch(chat: ChatModel, go: (Tab) -> Unit, openMe: (SettingsPage) -> Unit) {
    val context = LocalContext.current
    val want by NavRouter.pending.collectAsState()
    val mounts by PluginMounts.cache.flow.collectAsState()
    val spaces = chat.spaces.spaces
    LaunchedEffect(want, spaces, mounts) {
        val t = want ?: return@LaunchedEffect
        if (t is NavTarget.Plugin && pluginSpace(spaces, t.plugin) == null && mountsIn(mounts, SLOT_APP_PAGE).none { it.plugin == t.plugin }) {
            // 清单还没到就等一会儿 (数据一变本 effect 会重来)
            delay(PLUGIN_WAIT_MS)
        }
        if (NavRouter.take() == null) return@LaunchedEffect
        when (t) {
            is NavTarget.Chat -> chat.groups.openAt(t.channel, t.seq ?: 0) // focusTick 会把外壳切到消息栏
            is NavTarget.Url -> Browser.open(context, t.url)
            // 资源页 (铃铛的主机离线 / 磁盘提醒): 交给资源站按路径切子页 (主机详情, 定位那张走势), 再切到资源
            is NavTarget.Res -> { com.hengxin.aioa.ui.res.ResJump.open(t.path); go(Tab.RESOURCES) }
            is NavTarget.AgentGui -> ConfigStore.load(context)?.server?.trimEnd('/')?.let { Browser.open(context, it + NavCodec.toHref(t)) }
            is NavTarget.Plugin -> {
                val page = pickPluginPage(mountsIn(mounts, SLOT_APP_PAGE).filter { it.plugin == t.plugin }, { it.id }, t.path)
                val space = pluginSpace(spaces, t.plugin)
                when {
                    page != null -> { PluginPageNav.open(page.first.id, page.second.joinToString("/"), t.plugin); openMe(SettingsPage.PLUGINS) }
                    space != null -> { chat.spaces.board = space.id; go(Tab.OVERVIEW); NavRouter.deliver(t.plugin, t.path) }
                    else -> { go(Tab.OVERVIEW); NavRouter.deliver(t.plugin, t.path) }
                }
            }
        }
    }
}
