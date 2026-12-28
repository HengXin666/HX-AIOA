package com.hengxin.aioa.proto

import com.hengxin.hxui.LucidePaths
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue

// 插件清单的 icon 安卓都要画得出 (#2274): 组件库图标表没有的名字会静默回退成 activity, 番剧记录的 tv 就这样画错过
class PluginIconTest {
    @Test
    fun 每个插件清单的图标本端都画得出() {
        val manifests = File("../../../plugins").listFiles().orEmpty().map { File(it, "plugin.json") }.filter { it.isFile }
        assertTrue(manifests.isNotEmpty(), "没找到 plugins/*/plugin.json")
        val missing = manifests.mapNotNull { f ->
            val icon = JSONObject(f.readText()).optString("icon")
            if (icon.isNotEmpty() && icon !in LucidePaths.all) "${f.parentFile.name}: $icon" else null
        }
        assertTrue(missing.isEmpty(), "HX-UI-KT LucideIcons.kt 缺这些插件图标, 先在组件库补上并发版: $missing")
    }
}
