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
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Appearance
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.LocalTokens
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.tokensOf

/** 左栏的两页 (与 Web ui/term/SideSwitch.tsx 的 SidePane 同名同值)。 */
enum class SidePane(val id: String, val label: String, val icon: String) {
    FILES("files", "文件", "folder"),
    DOCKER("docker", "Docker", "container"),
}

private val PANES = SidePane.entries.map { TabItem(it.id, it.label, it.icon) }

/** 左栏顶部的分页 (#206): 文件 / Docker, 用组件库 Tabs (对齐 HX-UI Tabs)。 */
@Composable
fun SideSwitch(value: SidePane, onChange: (SidePane) -> Unit, modifier: Modifier = Modifier) {
    Tabs(PANES, value.id, { id -> onChange(SidePane.entries.first { it.id == id }) }, modifier)
}

/**
 * 终端窗口的左栏 (#206): 顶部 文件 / Docker 分页 (手机上带收起), 中间是当前页, 底部是主机占用。
 * 终端窗口固定深色 (xterm 底色), 左栏在亮色主题下也用组件库的深色令牌, 与终端和文件页连成一片。
 */
@Composable
fun TermSide(pane: SidePane, onPane: (SidePane) -> Unit, onClose: (() -> Unit)?, modifier: Modifier = Modifier, footer: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    TermDark {
        Column(modifier.background(Aioa.colors.sidebar)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                SideSwitch(pane, onPane, Modifier.weight(1f))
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
    CompositionLocalProvider(LocalTokens provides if (base.dark) base else tokensOf(Appearance(dark = true)), content = content)
}
