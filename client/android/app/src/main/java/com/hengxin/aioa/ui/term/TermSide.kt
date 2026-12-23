package com.hengxin.aioa.ui.term

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Appearance
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.LocalSkin
import com.hengxin.hxui.LocalTokens
import com.hengxin.hxui.Icon
import com.hengxin.hxui.Text
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.hxui.tokensOf

/**
 * 终端窗口的左栏 (#206): 顶部标题 "文件" (手机上带收起), 中间是文件树, 底部是主机占用; Docker 已是资源页里的独立页面。
 * 终端窗口固定深色 (xterm 底色), 左栏在亮色主题下也用组件库的深色令牌, 与终端和文件页连成一片。
 */
@Composable
fun TermSide(onClose: (() -> Unit)?, modifier: Modifier = Modifier, footer: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    TermDark {
        Column(modifier.background(Aioa.colors.sidebar)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon("folder", Aioa.colors.textSecondary, 16.dp)
                Text("文件", Aioa.colors.text, 13, Modifier.weight(1f).padding(start = 8.dp), weight = FontWeight.Medium)
                onClose?.let { HxButton(icon = "x", onClick = it, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm) }
            }
            content()
            footer()
        }
    }
}

/** 终端窗口里的组件用组件库的深色令牌 (亮色主题下也是), 与 xterm 的深色底连成一片。 */
@Composable
fun TermDark(content: @Composable () -> Unit) {
    val base = Aioa.tokens
    CompositionLocalProvider(LocalTokens provides if (base.dark) base else tokensOf(Appearance(dark = true), LocalSkin.current), content = content)
}
