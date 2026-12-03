package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// 方案 B "频道": Discord 的分类折叠 + 子区弯线 + 未读左缘指示条, Slack 顶部 "需要我 / 提到我 / 运行中" 三行。
// 单行为主, 有未读才展开第二行; 读过的变灰, 一眼只看到要处理的

private val B_M = 16.dp
private val B_ICON_C = 26.dp      // 行图标中心 (16 + 20/2)
private val B_TEXT_X = 48.dp
private val B_KID_X = 52.dp

@Composable private fun bLine() = Aioa.colors.textSecondary.copy(alpha = 0.32f)
@Composable private fun bRail() = if (Aioa.tokens.dark) Graphite.g1 else Aioa.colors.sidebar

@Composable
private fun Pill(n: String, bg: androidx.compose.ui.graphics.Color, fg: androidx.compose.ui.graphics.Color) {
    Box(Modifier.height(18.dp).clip(RoundedCornerShape(9.dp)).background(bg).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
        Text(n, fg, 11, weight = FontWeight.SemiBold)
    }
}

@Composable
fun ProtoB_Bus() {
    val c = Aioa.colors
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 140.dp)) {
            // Slack 的工作区头: 名字 + ⌄, 下面连接状态; 右边两颗圆钮
            Row(Modifier.fillMaxWidth().padding(start = B_M, end = 12.dp, top = 12.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("HX 总线", c.text, 20, weight = FontWeight.SemiBold)
                        Spacer(Modifier.width(4.dp))
                        Icon("chevron-down", c.textSecondary, 16.dp)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Dot(c.success); Text("在线 · aioa.example.com", c.textSecondary, 12)
                    }
                }
                TopBarRound("search", false) {}
                Spacer(Modifier.width(8.dp))
                TopBarRound("square-pen", false) {}
            }
            // Slack 置顶三行: 取代原来的镜头条
            BQuick("inbox", "需要我", "DSH 请求部署到生产") { Pill("3", c.danger, contrastOn(c.danger)) }
            BQuick("at-sign", "提到我", "Alice 在 HX-AIOA 开发") { Pill("1", c.text, c.background) }
            BQuick("activity", "运行中", "Codex 审 PR #231") { Dot(c.success); Spacer(Modifier.width(5.dp)); Text("2", c.text, 13, weight = FontWeight.Medium) }
            Box(Modifier.fillMaxWidth().padding(horizontal = B_M, vertical = 6.dp).height(0.5.dp).background(c.border))
            P_BUS.forEach { g ->
                BCategory(g)
                val rows = if (g.open) g.items else g.items.filter { it.unread > 0 }
                rows.forEach { r -> BChannel(r) }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter)) { BDesk() }
    }
}

@Composable
private fun BQuick(icon: String, title: String, hint: String, end: @Composable () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(42.dp).padding(start = B_M, end = B_M), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, c.text, 20.dp)
        Spacer(Modifier.width(12.dp))
        Text(title, c.text, 15, weight = FontWeight.SemiBold)
        Spacer(Modifier.width(10.dp))
        Text(hint, c.textSecondary, 13, Modifier.weight(1f))
        end()
    }
}

@Composable
private fun BCategory(g: PGroup) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(38.dp).padding(start = 12.dp, end = B_M), verticalAlignment = Alignment.Bottom) {
        Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (g.open) "chevron-down" else "chevron-right", c.textSecondary, 13.dp)
            Spacer(Modifier.width(5.dp))
            Text(g.name, c.textSecondary, 13, weight = FontWeight.SemiBold)
            if (!g.open) { Spacer(Modifier.width(6.dp)); Text("· ${g.items.size} 个", c.textSecondary, 12) }
            Spacer(Modifier.weight(1f))
            if (g.unread > 0) { Text("${g.unread}", c.textSecondary, 12, weight = FontWeight.Medium); Spacer(Modifier.width(12.dp)) }
            Icon("plus", c.textSecondary, 15.dp)
        }
    }
}

@Composable
private fun BLead(r: PConv) {
    val c = Aioa.colors
    val tone = if (r.unread > 0) c.text else c.textSecondary
    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
        when {
            r.icon != null -> Icon(r.icon, tone, 19.dp)
            r.title in setOf("Alice", "老周") -> Box(Modifier.size(22.dp).clip(CircleShape).background(if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt), contentAlignment = Alignment.Center) {
                Text(r.title.take(1), tone, 11, weight = FontWeight.Medium)
            }
            else -> Icon("message-square", tone, 19.dp)
        }
    }
}

@Composable
private fun BChannel(r: PConv) {
    val c = Aioa.colors
    val hot = r.unread > 0 && !r.muted
    val open = r.kids.isNotEmpty()
    Box(Modifier.fillMaxWidth().height(if (hot) 54.dp else 40.dp).guide(Guide(downX = if (open) B_ICON_C else null, downFrom = if (hot) 38.dp else 30.dp), bLine())) {
        // Discord 未读指示: 左缘白色小条
        if (hot) Box(Modifier.align(Alignment.CenterStart).offset(x = (-2).dp).size(6.dp, 10.dp).clip(RoundedCornerShape(3.dp)).background(c.text))
        Row(Modifier.fillMaxSize().padding(start = B_M, end = B_M), verticalAlignment = Alignment.CenterVertically) {
            BLead(r)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(r.title, if (hot) c.text else c.textSecondary, 15, weight = if (hot) FontWeight.SemiBold else FontWeight.Normal)
                    if (r.pinned) { Spacer(Modifier.width(5.dp)); Icon("pin", c.textSecondary, 12.dp) }
                    if (r.muted) { Spacer(Modifier.width(5.dp)); Icon("bell-off", c.textSecondary, 12.dp) }
                }
                if (hot) Text(r.preview, c.textSecondary, 13)
            }
            when {
                r.mention || r.title == "Alice" -> Pill("${r.unread}", c.danger, contrastOn(c.danger))
                r.muted && r.unread > 0 -> Pill("${r.unread}", if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt, c.textSecondary)
                hot -> Text(r.time, c.textSecondary, 12)
            }
        }
    }
    r.kids.forEachIndexed { i, k ->
        val last = i == r.kids.lastIndex
        Row(
            Modifier.fillMaxWidth().height(34.dp).guide(Guide(elbowX = B_ICON_C, elbowTo = B_KID_X - 4.dp, more = !last), bLine(), radius = 9.dp).padding(start = B_KID_X, end = B_M),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(k.title, if (k.running) c.text else c.textSecondary, 14, weight = FontWeight.Medium)
            Spacer(Modifier.width(8.dp))
            Text(k.preview, c.textSecondary, 13, Modifier.weight(1f))
            if (k.running) { Dot(c.success); Spacer(Modifier.width(5.dp)); Text(k.state, c.success, 12, weight = FontWeight.Medium) }
            else Text(k.state, c.textSecondary, 12)
        }
    }
}

@Composable
private fun BDesk() {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().background(bRail())) {
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(c.border))
        Row(Modifier.fillMaxWidth().height(64.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            BTab("users", "参与者", false)
            BTab("server", "资源", false)
            // 我: Discord 式头像 + 在线点
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Box(Modifier.size(24.dp)) {
                    Box(Modifier.size(24.dp).clip(CircleShape).background(if (Aioa.tokens.dark) Graphite.g4 else c.surfaceAlt), contentAlignment = Alignment.Center) { Text("恒", c.text, 11, weight = FontWeight.Medium) }
                    Box(Modifier.align(Alignment.BottomEnd).offset(2.dp, 2.dp).size(11.dp).clip(CircleShape).background(bRail()).padding(2.dp)) { Dot(c.success, 7.dp) }
                }
                Text("我", c.textSecondary, 11)
            }
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.BTab(icon: String, label: String, on: Boolean, badge: String = "") {
    val c = Aioa.colors
    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Box {
            Icon(icon, if (on) c.text else c.textSecondary, 22.dp)
            if (badge.isNotEmpty()) Box(Modifier.align(Alignment.TopEnd).offset(10.dp, (-5).dp)) { Pill(badge, c.danger, contrastOn(c.danger)) }
        }
        Text(label, if (on) c.text else c.textSecondary, 11, weight = if (on) FontWeight.SemiBold else FontWeight.Normal)
    }
}

// 托盘: 总线根上 "需要我" 在顶部第一行, 底栏就只剩站键; 资源站等推入页没有底栏

@Composable
private fun BHeader(title: String, sub: String, icon: String?, right: List<String>) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(60.dp).padding(start = 4.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (icon != null) { Icon(icon, c.textSecondary, 17.dp); Spacer(Modifier.width(6.dp)) }
                Text(title, c.text, 17, weight = FontWeight.SemiBold)
                Spacer(Modifier.width(2.dp))
                Icon("chevron-right", c.textSecondary, 14.dp)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) { Dot(c.success, 6.dp); Text(sub, c.textSecondary, 12) }
        }
        right.forEachIndexed { i, r -> if (i > 0) Spacer(Modifier.width(8.dp)); TopBarRound(r, false) {} }
    }
}

@Composable
private fun BRow(icon: String, title: String, end: String, endColor: androidx.compose.ui.graphics.Color? = null, dim: Boolean = false, hot: Boolean = false, down: Boolean = false, extra: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().height(44.dp).guide(Guide(downX = if (down) B_ICON_C else null, downFrom = 32.dp), bLine())) {
        if (hot) Box(Modifier.align(Alignment.CenterStart).offset(x = (-2).dp).size(6.dp, 10.dp).clip(RoundedCornerShape(3.dp)).background(c.text))
        Row(Modifier.fillMaxSize().padding(horizontal = B_M), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, if (dim) c.textSecondary else c.text, 19.dp)
            Spacer(Modifier.width(12.dp))
            Text(title, if (dim) c.textSecondary else c.text, 15, Modifier.weight(1f), weight = if (hot) FontWeight.SemiBold else FontWeight.Normal)
            extra?.invoke()
            Text(end, endColor ?: c.textSecondary, 13)
        }
    }
}

@Composable
private fun BKid(title: String, meta: String, last: Boolean) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().height(34.dp).guide(Guide(elbowX = B_ICON_C, elbowTo = B_KID_X - 4.dp, more = !last), bLine(), radius = 9.dp).padding(start = B_KID_X, end = B_M),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, c.text, 14, weight = FontWeight.Medium)
        Spacer(Modifier.width(8.dp))
        Text(meta, c.textSecondary, 13, Modifier.weight(1f))
    }
}

@Composable
private fun BCatRow(name: String, open: Boolean, note: String = "", plus: Boolean = true) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(38.dp).padding(start = 12.dp, end = B_M), verticalAlignment = Alignment.Bottom) {
        Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (open) "chevron-down" else "chevron-right", c.textSecondary, 13.dp)
            Spacer(Modifier.width(5.dp))
            Text(name, c.textSecondary, 13, weight = FontWeight.SemiBold)
            if (note.isNotEmpty()) { Spacer(Modifier.width(6.dp)); Text(note, c.textSecondary, 12) }
            Spacer(Modifier.weight(1f))
            if (plus) Icon("plus", c.textSecondary, 15.dp)
        }
    }
}

@Composable
fun ProtoB_Resources() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        BHeader("资源", "2 台在线 · 1 台离线", "server", listOf("plus"))
        BCatRow("钉住", true)
        BRow("square-terminal", "nas-01 · 终端", "zsh")
        BRow("container", "Docker", "12 个容器")
        BRow("square-terminal", "vps · 终端", "tmux")
        BCatRow("主机", true, "· 3 台")
        BRow("server", "nas-01", "", down = true, extra = { BMeters(36, 62, 82) })
        BKid("终端", "zsh · 2 个会话", false)
        BKid("Docker", "12 个容器 · 1 个重启中", false)
        BKid("文件", "/srv · 3.3 TB", true)
        BRow("server", "vps", "", hot = true, extra = { BMeters(8, 41, 93) })
        BRow("server", "gpu-01", "离线 · 3 小时前", dim = true)
        BCatRow("存储", true)
        BRow("hard-drive", "网盘", "1.2 TB / 4 TB")
        BRow("gauge", "CF 额度", "", extra = {
            MiniBar(41, 56.dp, ghost = 78); Spacer(Modifier.width(8.dp))
            Text("41%", c.text, 13, weight = FontWeight.Medium); Text(" · 预计 78%", c.textSecondary, 13)
        })
        BCatRow("代码", false, "· 3 个仓库")
        BRow("git-pull-request", "PR #231 待你审", "", hot = true, extra = { Pill("2", c.danger, contrastOn(c.danger)) })
        BCatRow("空间", false, "· 4 个")
    }
}

@Composable
private fun BMeters(cpu: Int, mem: Int, disk: Int) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("CPU $cpu%", c.textSecondary, 13)
        Text("  ·  ", c.textSecondary, 13)
        Text("磁盘 $disk%", if (disk >= 90) c.warning else c.textSecondary, 13, weight = if (disk >= 90) FontWeight.Medium else FontWeight.Normal)
    }
}

@Composable
fun ProtoB_Me() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
            Spacer(Modifier.weight(1f))
            Text("切换账号", c.textSecondary, 14, Modifier.padding(end = 12.dp), weight = FontWeight.Medium)
        }
        // Slack "你" 页: 方圆头像 + 在线点, 大字名, 状态框
        Row(Modifier.padding(horizontal = B_M), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(64.dp)) {
                Box(Modifier.size(64.dp).clip(RoundedCornerShape(18.dp)).background(if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt), contentAlignment = Alignment.Center) { Text("恒", c.text, 26, weight = FontWeight.Medium) }
                Box(Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).size(20.dp).clip(CircleShape).background(c.background).padding(3.dp)) { Dot(c.success, 14.dp) }
            }
            Spacer(Modifier.width(14.dp))
            Column {
                Text("恒心", c.text, 22, weight = FontWeight.SemiBold)
                Text("主人 · aioa.example.com", c.textSecondary, 13)
            }
        }
        Spacer(Modifier.height(14.dp))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = B_M).height(44.dp).clip(RoundedCornerShape(12.dp)).border(0.5.dp, c.border, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Dot(c.success, 8.dp)
            Text("在线", c.text, 15, weight = FontWeight.Medium)
            Text("连着 aioa.example.com · 直连", c.textSecondary, 13, Modifier.weight(1f))
            Icon("chevron-right", c.textSecondary, 15.dp)
        }
        Spacer(Modifier.height(6.dp))
        BRow("bell", "通知", "已开")
        BRow("bell-off", "免打扰", "22:00 – 08:00")
        BCatRow("总线", true, plus = false)
        BRow("activity", "来源", "6 个")
        BRow("plug", "集成", "")
        BRow("link", "共享", "1 条邀请")
        BCatRow("插件", true, plus = false)
        BRow("puzzle", "插件", "已装 · 市场")
        BRow("layout-dashboard", "工作区", "4 个")
        BCatRow("设备与服务器", true, plus = false)
        BRow("server", "服务器", "aioa.example.com")
        BRow("hard-drive", "存储", "用量与路由")
        BRow("monitor", "系统", "待设置", endColor = c.warning)
        BCatRow("外观与关于", false, "· 外观, 更新 0.1.512, 关于", plus = false)
    }
}

@Composable
fun ProtoB_Chat() {
    ProtoChat {
        val c = Aioa.colors
        BHeader("HX-AIOA 开发", "3 在线 · 5 人 · 开发", "message-square", listOf("users", "search"))
        // Discord 的活动条: 群里此刻在跑的 Agent, 点开是子区 (运行详情)
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 8.dp).height(40.dp).clip(RoundedCornerShape(12.dp)).background(bRail()).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon("bot", c.text, 16.dp)
            Text("Codex", c.text, 14, weight = FontWeight.SemiBold)
            Text("审 PR #231 · 第 3 / 5 步", c.textSecondary, 13, Modifier.weight(1f))
            Dot(c.success); Text("运行中", c.success, 12, weight = FontWeight.Medium)
            Icon("chevron-right", c.textSecondary, 14.dp)
        }
    }
}
