package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ConfirmDialogPreview
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text

private val PANES = listOf(TabItem("files", "文件", "folder"), TabItem("docker", "Docker", "container", badge = 3))

/** 终端侧栏用到的组件 (#206): Tabs (对齐 HX-UI Tabs), Docker 容器行的排法, ConfirmDialog (对齐 HX-UI ConfirmDialog)。 */
@Composable
fun TermSideDemo() {
    val c = Aioa.colors
    var pane by remember { mutableStateOf("docker") }
    var open by remember { mutableStateOf(true) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Tabs(PANES, pane, { pane = it }, Modifier.fillMaxWidth())
        HomeSection("site", count = 2) {
            HomeRow("web", "nginx:1.27", trail = ":8080", end = { SoftTag("运行中", c.success) }, onClick = { open = !open }, extra = if (!open) null else {
                {
                    Text("8080 → 80/tcp · /srv/www → /usr/share/nginx/html (只读)", c.textSecondary, 12)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        HxButton("日志", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "scroll-text")
                        HxButton("进入", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "square-terminal")
                        HxButton("重启", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "rotate-cw")
                        HxButton("停止", {}, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "square")
                    }
                }
            })
            HomeRow("db", "postgres:16", divider = true, end = { SoftTag("已停止", c.textSecondary) })
        }
        ConfirmDialogPreview("停止 site-web-1?", "容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。", "停止", ConfirmTone.Destructive)
    }
}
