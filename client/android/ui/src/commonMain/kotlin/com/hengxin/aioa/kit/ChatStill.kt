// HX-UI: 无对应件。聊天的静皮: 库的 HxStillSkin 上把标记色换成朱色, 填充换成 fill (同 HX-UI-KT 预览的 ChatBoardSkin), 不写色值
package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxSkin
import com.hengxin.hxui.HxSkinScope
import com.hengxin.hxui.HxStillSkin
import com.hengxin.hxui.LocalTokens
import com.hengxin.hxui.StillTone
import com.hengxin.hxui.page

/** 静聊天皮: 灰阶, 主按钮主字色, 朱色只给正在做, 需要你, 缺环与当前条。 */
val StillChatSkin = HxSkin(
    light = HxStillSkin.light.copy(border = StillTone.Light.fill, accent = StillTone.Light.crit, onAccent = StillTone.Light.surf),
    dark = HxStillSkin.dark.copy(border = StillTone.Dark.fill, accent = StillTone.Dark.crit, onAccent = StillTone.Dark.bg),
)

/** 静的页底 (#2578): 全 App 只有这一个页底, 首页, 数据页, 群聊, 议题页同读 Aioa.colors.page; 弹层用 Rise 面。 */
fun stillPage(dark: Boolean): Color = (if (dark) StillChatSkin.dark else StillChatSkin.light).page

/** 聊天样式为静时 App 根 (AioaTheme) 套它: 只把页底 (canvas) 换成 [stillPage], 主题其余令牌不动; 有壁纸时 WallpaperHost 照旧换成透明。 */
@Composable
fun StillPage(content: @Composable () -> Unit) {
    val t = Aioa.tokens
    val tokens = remember(t) { t.copy(colors = t.colors.copy(canvas = stillPage(t.dark))) }
    CompositionLocalProvider(LocalTokens provides tokens, content = content)
}

/** 把里面的聊天面换成静皮, 只换颜色, 圆角, 字号, 字体与消息排法跟外层走 (#2578); room 为真时消息行也换成静排法 (群聊整页, #2559); on 为假时原样画 (群里换成邮件, 信息流, 待办看法时)。 */
@Composable
fun StillChat(room: Boolean = false, on: Boolean = true, content: @Composable () -> Unit) =
    if (!on) content() else HxSkinScope(StillChatSkin) {
        if (room) CompositionLocalProvider(LocalStillRoom provides true, content = content) else content()
    }
