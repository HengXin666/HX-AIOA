package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageBar
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.ProgressLine
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.StatTile
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.kit.page

// 页面布局样张 (#230 第三批) 之一: 数据源添加表单, Docker, 网盘列表与传输; 与 App 里的写法一一对应 (App 编不进画廊, 这里用 mock 数据复刻)

/** 我的 → 数据源 → 添加: 类型一行 (可换) + 说明, 下面一组 kit Field, 主按钮占满一行。 */
@Composable
fun PgSourceAdd() {
    val c = Aioa.colors
    PageFrame("添加数据源", {}, gap = 24.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ListGroup { HomeRow("GitHub", "github", lead = { Glyph("github") }, end = { Chip("换类型", false) {} }) }
            Box(Modifier.padding(horizontal = 16.dp)) { Paragraph("仓库的 Webhook 推到这里: push, PR, issue, CI 结果都会进群。", c.textSecondary, 12) }
        }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Field("GitHub", {}, Modifier.fillMaxWidth(), label = "名称")
            Field("", {}, Modifier.fillMaxWidth(), label = "仓库 owner/repo (可选)", placeholder = "例如 octocat/hello-world", hint = "填了 owner/repo, 下一步可以一键打开该仓库的 Webhook 设置页。")
            HxButton("创建", {}, Modifier.fillMaxWidth())
        }
    }
}

private class Ct(val name: String, val image: String, val ports: String, val up: Boolean)

/** Docker 列表: 三格概况, 按 compose 项目分组, 组内第一行是运行数与工作目录。 */
@Composable
fun PgDocker() {
    val c = Aioa.colors
    val groups = listOf(
        Triple("aioa", "/srv/aioa", listOf(Ct("server", "hx-aioa/server:0.9.2", ":8080", true), Ct("redis", "redis:7-alpine", "", true), Ct("worker", "hx-aioa/worker:0.9.2", "", false))),
        Triple("", null, listOf(Ct("portainer", "portainer/portainer-ce", ":9443", true))),
    )
    PageFrame("Docker", {}, sub = "3 / 4 运行中", action = PageAction("刷新", "refresh-cw") {}) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) { Chip("nas-01", true) {}; Chip("vps-hk", false) {} }
        Column {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatTile("play", "3 / 4", "运行中", Modifier.weight(1f), dot = c.success)
                StatTile("square", "1", "已停止", Modifier.weight(1f))
                StatTile("layers", "1", "Compose 项目", Modifier.weight(1f))
            }
            groups.forEach { (project, dir, list) ->
                val up = list.count { it.up }
                SectionTitle(project.ifEmpty { "独立容器" }, count = list.size)
                ListGroup {
                    HomeRow("$up / ${list.size} 运行中", dir.orEmpty(), end = { SoftTag(if (up == list.size) "全部运行" else "部分运行", c.success) })
                    list.forEach { ct -> HomeRow(ct.name, ct.image, trail = ct.ports, divider = true, end = { SoftTag(if (ct.up) "运行中" else "已停止", if (ct.up) c.success else c.textSecondary) }) }
                }
            }
        }
    }
}

/** 网盘: 面包屑 + 工具钮, 上传 / 新建, 整列一张分组卡片, 底部一句用量; 左缘都在页边距 16。 */
@Composable
fun PgDrive() {
    val c = Aioa.colors
    val pal = chartPalette()
    Column(Modifier.fillMaxSize().background(c.page)) {
        PageBar("网盘", {})
        Row(Modifier.fillMaxWidth().padding(start = PAGE_MARGIN - 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Text("网盘", c.textSecondary, 14, Modifier.padding(horizontal = 4.dp, vertical = 6.dp))
                Icon("chevron-right", c.textSecondary, 14.dp)
                Text("照片", c.text, 14, Modifier.padding(horizontal = 4.dp, vertical = 6.dp), weight = FontWeight.SemiBold)
            }
            listOf("search", "layout-dashboard", "chevrons-up-down", "ellipsis").forEach { Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Icon(it, c.textSecondary, 20.dp) } }
        }
        Column(Modifier.padding(horizontal = PAGE_MARGIN), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ListGroup { HomeRow("正在传输 2 项", "3.4 MB/s · 点开看详情", lead = { Glyph("download") }) }
            Row(Modifier.padding(top = 8.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("上传", {}, icon = "arrow-up", size = HxButtonSize.Sm)
                HxButton("新建文件夹", {}, icon = "plus", size = HxButtonSize.Sm, variant = HxButtonVariant.Secondary)
            }
        }
        Column(Modifier.padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            ListGroup {
                HomeRow("2026 春节", "2026-02-18 20:31", lead = { Glyph("folder", pal.primary) }, end = { More() })
                HomeRow("截图", "2026-11-30 09:12", divider = true, lead = { Glyph("folder", pal.primary) }, end = { More() })
                HomeRow("IMG_4021.HEIC", "3.2 MB · 2026-12-01 18:44", divider = true, lead = { Glyph("image") }, end = { More() })
                HomeRow("合同扫描.pdf", "820 KB · 2026-11-28 10:02", divider = true, lead = { Glyph("file-text") }, end = { More() })
                HomeRow("vlog-0412.mp4", "1.4 GB · 2026-04-12 22:10", divider = true, lead = { Glyph("play") }, end = { More() })
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon("hard-drive", c.textSecondary, 15.dp)
                Text("共 5 项 · 网盘共 412 GB, 18,204 个文件", c.textSecondary, 12)
            }
        }
    }
}

@Composable
private fun More() {
    Box(Modifier.size(32.dp).clip(CircleShape), contentAlignment = Alignment.Center) { Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }
}

/** 网盘 → 传输: 两组分组卡片 (保存到手机, 上传到网盘), 小标题与行首图标左缘对齐, 进度条在文字下面。 */
@Composable
fun PgDriveTransfers() {
    val c = Aioa.colors
    PageFrame("传输", {}, sub = "上传到网盘, 保存到手机 (下载/AIOA)", gap = 0.dp) {
        SectionTitle("保存到手机", 2)
        ListGroup {
            HomeRow("vlog-0412.mp4", "612 MB / 1.4 GB · 3.1 MB/s · 4 分钟", lead = { Glyph("download") }, end = { Acts("circle-pause", "x") }) { ProgressLine(0.43f) }
            HomeRow("合同扫描.pdf", "已保存 · 820 KB", divider = true, lead = { Glyph("download") }, end = { Acts("external-link", "folder", "x") })
        }
        SectionTitle("上传到网盘", 2)
        ListGroup {
            HomeRow("IMG_4022.HEIC", "64% · 1.2 MB/s · 2 秒", lead = { Glyph("arrow-up") }) { ProgressLine(0.64f) }
            HomeRow("notes.md", "网络中断, 点重试", divider = true, lead = { Glyph("arrow-up", c.danger) }, end = { Acts("refresh-cw", "x") })
        }
    }
}

@Composable
private fun Acts(vararg icons: String) {
    Row { icons.forEach { Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon(it, Aioa.colors.textSecondary, 18.dp) } } }
}

/** 待办详情抽屉的内容: 四态 / 优先级是分段, 属性一张分组卡片, 底部三颗次按钮 (删除是红色)。 */
@Composable
fun PgTodoSheet() {
    val c = Aioa.colors
    val facts = listOf("分区" to "开发", "截止" to "12-05 18:00 · 还有 2 天", "提醒" to "提前 15 分钟 · 通知", "创建" to "12-01 09:20 · 来源消息", "issue" to "HengXin666/HX-AIOA#230 · 打开 · 3 评论")
    Column(Modifier.fillMaxSize().background(c.page)) {
        PageBar("待办", {})
        Column(Modifier.padding(horizontal = PAGE_MARGIN), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon("star", c.warning, 16.dp, Modifier.padding(end = 6.dp))
                Text("安卓剩余页面换新设计语言", c.text, 17, Modifier.weight(1f), FontWeight.SemiBold)
            }
            Tabs(listOf(TabItem("open", "待办"), TabItem("doing", "进行中"), TabItem("hold", "搁置"), TabItem("done", "完成")), "doing", {}, Modifier.fillMaxWidth())
            Tabs(listOf(TabItem("1", "P1 紧急"), TabItem("2", "P2 普通"), TabItem("3", "P3 以后")), "1", {}, Modifier.fillMaxWidth())
            ListGroup {
                facts.forEachIndexed { i, (k, v) ->
                    if (i > 0) Box(Modifier.padding(start = 16.dp).fillMaxWidth().height(0.5.dp).background(c.border))
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(k, c.textSecondary, 12, Modifier.padding(end = 8.dp).width(56.dp))
                        Text(v, if (k == "截止") c.danger else c.text, 14, Modifier.weight(1f), maxLines = 2)
                        if (k == "issue") Icon("external-link", c.textSecondary, 16.dp)
                    }
                }
            }
            Paragraph("issue 关闭后自动完成, 有评论自动变进行中; 这里手动改不会动 GitHub。", c.textSecondary, 12)
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("编辑", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "pencil")
                HxButton("系统闹钟", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "alarm-clock")
                HxButton("删除", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "trash-2")
            }
            ListGroup { HomeRow("闹钟响铃", "到点像闹钟一样持续响, 直到点停止; 关掉则是普通通知", subLines = 2, end = { FlatSwitch(true) }) }
        }
    }
}
