package com.hengxin.aioa.ui.settings

import android.content.Context
import android.content.Intent
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.hengxin.aioa.R
import com.hengxin.aioa.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * 插件命令的桌面快捷方式 (#223): 清单里 commands 写了 shortcut: true 的, 放进长按 App 图标弹出的菜单;
 * 点了打开 App 并直接执行这条命令 (结果用提示显示)。命令列表刷新或退出登录时整体重设。
 */
object PluginShortcuts {
    const val EXTRA = "pluginShortcut"
    // 系统一般最多显示 4 到 5 个, 留一个给以后的内置快捷方式
    private const val MAX = 4
    private const val SHORT_LABEL = 10
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private fun key(cmd: PluginCommand) = "${cmd.plugin}/${cmd.id}"

    fun publish(context: Context, all: List<PluginCommand>) {
        val limit = minOf(MAX, ShortcutManagerCompat.getMaxShortcutCountPerActivity(context))
        val list = all.filter { it.shortcut }.take(limit).map { cmd ->
            val intent = Intent(Intent.ACTION_VIEW).setClass(context, MainActivity::class.java).putExtra(EXTRA, key(cmd))
            ShortcutInfoCompat.Builder(context, key(cmd))
                .setShortLabel(cmd.title.take(SHORT_LABEL))
                .setLongLabel(cmd.title)
                .setIcon(IconCompat.createWithResource(context, R.mipmap.ic_launcher))
                .setIntent(intent)
                .build()
        }
        runCatching { ShortcutManagerCompat.setDynamicShortcuts(context, list) }
    }

    /** 点了快捷方式: 按 插件/命令 找到这条命令执行; 命令已经不在了 (插件停用) 就提示一下。 */
    fun run(context: Context, key: String, send: (String, String) -> Boolean) {
        PluginCommands.cache.load(context)
        val cmd = PluginCommands.cache.flow.value.firstOrNull { key(it) == key }
            ?: return pluginToast(context, "这条快捷方式对应的插件命令已经没有了")
        scope.launch { pluginToast(context, PluginCommands.run(context, cmd, pluginChannel(cmd.plugin), send)) }
    }
}
