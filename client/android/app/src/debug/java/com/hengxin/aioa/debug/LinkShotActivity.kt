package com.hengxin.aioa.debug

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.browser.BrowserUriHandler
import com.hengxin.aioa.config.AppearanceStore
import com.hengxin.aioa.config.systemDark
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.page
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.hxui.KitRepoChip
import com.hengxin.aioa.ui.AioaMaterial
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors

/**
 * 链接实测演示页 (#1211, 只在 debug 包): 用 App 里真的件画一条聊天消息 (MarkdownText) 和群顶栏的仓库胶囊 (KitRepoChip),
 * 根上同 MainActivity 挂 BrowserUriHandler。tools/link-shot.sh 在模拟器上点它们, 看前台是不是内置浏览器。
 */
class LinkShotActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val appearance = AppearanceStore.load(this).resolve(systemDark())
        setContent {
            AioaTheme(appearance) {
                AioaMaterial(appearance.dark) {
                    CompositionLocalProvider(LocalUriHandler provides BrowserUriHandler(this)) {
                        val c = Aioa.colors
                        Column(Modifier.fillMaxSize().background(c.page).statusBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                            Text("链接实测 #1211", color = c.text)
                            val md = MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt)
                            MESSAGES.forEach { MarkdownText(it, md) }
                            KitRepoChip("HengXin666/HX-AIOA", { openRepo(this@LinkShotActivity, REPO) })
                            // @ 只亮名字那段 (#1781): 这条消息 @ 到 Heng_Xin, 紧跟中文, 同名序号, 全角, 紧跟标点各一条
                            Text("@ 实测 #1781", color = c.text)
                            val at = md.copy(at = listOf("Heng_Xin"))
                            MENTIONS.forEach { MarkdownText(it, at) }
                        }
                    }
                }
            }
        }
    }

    private companion object {
        const val REPO = "https://github.com/HengXin666/HX-AIOA"
        // 各占一行不折行, 脚本按节点位置点; 一条中文紧跟, 一条没写协议
        val MESSAGES = listOf("https://github.com/HengXin666/HX-AIOA，看一下", "仓库 github.com/HengXin666/HX-AIOA 也能点")
        val MENTIONS = listOf("@Heng_Xin做完了 (回合卡正文)", "@Heng_Xin#2验收 (同名序号)", "＠Heng_Xin看下 (全角)", "@Heng_Xin，改好了 (紧跟标点)")
    }
}

/**
 * 仓库胶囊点了走的路: 与群顶栏, 群资料头, 项目设置同一个调用。改前那几处的 openUrl 被重载挑到 LongMenu 的 ACTION_VIEW 版,
 * 这里照原样反射调它, 好让同一个演示页在改前的包里也能复现; 改后它已删掉, 落到 Browser.open。
 */
private fun openRepo(context: Context, url: String) {
    val legacy = runCatching { Class.forName("com.hengxin.aioa.ui.LongMenuKt").getMethod("openUrl", Context::class.java, String::class.java) }.getOrNull()
    if (legacy != null) legacy.invoke(null, context, url) else Browser.open(context, url)
}
