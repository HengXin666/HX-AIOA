// HX-UI: 无对应件。聊天的静皮: 库的 HxStillSkin 上把标记色换成朱色, 填充换成 fill (同 HX-UI-KT 预览的 ChatBoardSkin), 不写色值
package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Appearance
import com.hengxin.hxui.HxSkin
import com.hengxin.hxui.HxStillSkin
import com.hengxin.hxui.HxTheme
import com.hengxin.hxui.LocalChatLook
import com.hengxin.hxui.LocalHxLook
import com.hengxin.hxui.StillTone

/** 静聊天皮: 灰阶, 主按钮主字色, 朱色只给正在做, 需要你, 缺环与当前条。 */
val StillChatSkin = HxSkin(
    light = HxStillSkin.light.copy(border = StillTone.Light.fill, accent = StillTone.Light.crit, onAccent = StillTone.Light.surf),
    dark = HxStillSkin.dark.copy(border = StillTone.Dark.fill, accent = StillTone.Dark.crit, onAccent = StillTone.Dark.bg),
)

/** 把里面的聊天面换成静皮, 明暗, 字体与消息排法跟外层走; room 为真时消息行也换成静排法 (群聊整页, #2559); on 为假时原样画 (群里换成邮件, 信息流, 待办看法时)。 */
@Composable
fun StillChat(room: Boolean = false, on: Boolean = true, content: @Composable () -> Unit) =
    if (!on) content() else HxTheme(Appearance(dark = Aioa.tokens.dark, chat = LocalChatLook.current, hxLook = LocalHxLook.current), overrides = StillChatSkin) {
        if (room) CompositionLocalProvider(LocalStillRoom provides true, content = content) else content()
    }
