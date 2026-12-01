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
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.ConfirmDialogPreview
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text

const val DEMO_COMPOSE = """services:
  web:
    image: nginx:1.27  # 前端
    ports:
      - "8080:80"
    restart: unless-stopped
  db:
    image: postgres:16
    environment:
      POSTGRES_DB: site
      PGPORT: 5432
volumes:
  site_pg: {}
"""
private val PANES = listOf(TabItem("files", "文件", "folder"), TabItem("docker", "Docker", "container", badge = 3))

/** Docker 页用到的组件 (#206): 分组列表 (项目组头 + HomeRow), 详情分页 KitTabs, CodeBlock (对齐 HX-UI CodeBlock), 读不到的文件, 确认框。 */
@Composable
fun DockerDemo() {
    val c = Aioa.colors
    var tab by remember { mutableStateOf("compose") }
    var pane by remember { mutableStateOf("docker") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionTitle("site", count = 2)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SoftTag("1 / 2 运行中", c.success)
            Text("/srv/site", c.textSecondary, 12)
        }
        ListGroup {
            HomeRow("web", "nginx:1.27", trail = ":8080", end = { SoftTag("运行中", c.success) })
            HomeRow("db", "postgres:16", divider = true, end = { SoftTag("已停止", c.textSecondary) })
        }
        KitTabs(listOf(KitTab("info", "概览"), KitTab("logs", "日志"), KitTab("compose", "Compose")), tab, { tab = it }) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                CodeBlock(DEMO_COMPOSE, title = "compose.yaml", language = "yaml")
                KitNotice("没有权限读取: 探针以安装用户的权限运行", KitTone.Warning, title = "/srv/site/secret.yml")
            }
        }
        Tabs(PANES, pane, { pane = it }, Modifier.fillMaxWidth())
        ConfirmDialogPreview("停止 site-web-1?", "容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。", "停止", ConfirmTone.Destructive)
    }
}
