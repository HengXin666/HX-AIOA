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

// 方案 A "清单": Things 3 的大标题与区域树 + Linear 的安静元信息与属性片。无卡片, 层次靠字号字重与缩进连线

private val A_M = 16.dp          // 页边
private val A_HEAD_ICON_X = 24.dp // 组头图标中心 = 第 1 层连线
private val A_KID_X = 40.dp       // 子项头像左缘
private val A_FACE = 32.dp
private val A_SUB_X = A_KID_X + A_FACE / 2 // 第 2 层连线
private val A_SUB_LEFT = A_SUB_X + 16.dp

@Composable
private fun aLine() = Aioa.colors.textSecondary.copy(alpha = 0.32f)

@Composable
private fun AHair(start: Dp = A_M) = Box(Modifier.fillMaxWidth().padding(start = start).height(0.5.dp).background(aLine()))

@Composable
fun ProtoA_Bus() {
    val c = Aioa.colors
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 150.dp)) {
            // 大标题 + 元信息 (Things 的 "Today" 标题; Linear 的灰色计数)
            Row(Modifier.fillMaxWidth().padding(start = A_M, end = 6.dp, top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("总线", c.text, 30, Modifier.weight(1f), weight = FontWeight.SemiBold)
                Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("search", c.text, 21.dp) }
                Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("square-pen", c.text, 21.dp) }
            }
            Row(Modifier.padding(start = A_M, top = 2.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Dot(c.success)
                Text("在线 · 5 条未读 · 1 个运行中", c.textSecondary, 13)
            }
            // 系统提示: 下沉的井, 一行说完
            Row(
                Modifier.fillMaxWidth().padding(horizontal = A_M).height(40.dp).clip(RoundedCornerShape(10.dp)).background(if (Aioa.tokens.dark) Graphite.g1 else c.surface).padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon("alert-triangle", c.warning, 15.dp)
                Text("系统: 电池优化没关, 后台推送可能延迟", c.text, 13, Modifier.weight(1f))
                Text("处理", c.textSecondary, 13, weight = FontWeight.Medium)
            }
            Spacer(Modifier.height(6.dp))
            P_BUS.map { if (it.name == "人") it.copy(open = false) else it }.forEachIndexed { gi, g ->
                if (gi > 0) AHair()
                AGroupHead(g)
                if (g.open) g.items.forEachIndexed { i, r -> AConvRow(r, last = i == g.items.lastIndex) }
                else ACollapsed(g)
            }
        }
        Column(Modifier.align(Alignment.BottomCenter)) { ADesk() }
    }
}

@Composable
private fun AGroupHead(g: PGroup) {
    val c = Aioa.colors
    val down = if (g.open) Guide(downX = A_HEAD_ICON_X, downFrom = 34.dp) else Guide()
    Row(
        Modifier.fillMaxWidth().height(48.dp).guide(down, aLine()).padding(start = A_M, end = A_M),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) { Icon(g.icon, c.textSecondary, 16.dp) }
        Spacer(Modifier.width(10.dp))
        Text(g.name, c.text, 15, weight = FontWeight.SemiBold)
        Spacer(Modifier.width(8.dp))
        Text("${g.items.size}", c.textSecondary, 13)
        Spacer(Modifier.weight(1f))
        if (g.running > 0) { Dot(c.success, 6.dp); Spacer(Modifier.width(4.dp)); Text("${g.running} 运行", c.textSecondary, 12); Spacer(Modifier.width(10.dp)) }
        if (g.unread > 0) { Text("${g.unread} 未读", c.text, 12, weight = FontWeight.Medium); Spacer(Modifier.width(8.dp)) }
        else if (g.mutedUnread > 0) { Text("${g.mutedUnread} 未读", c.textSecondary, 12); Spacer(Modifier.width(8.dp)) }
        Icon(if (g.open) "chevron-down" else "chevron-right", c.textSecondary, 15.dp)
    }
}

@Composable
private fun AConvRow(r: PConv, last: Boolean) {
    val c = Aioa.colors
    val open = r.kids.isNotEmpty()
    val g = Guide(elbowX = A_HEAD_ICON_X, elbowTo = A_KID_X - 4.dp, more = !last, downX = if (open) A_SUB_X else null, downFrom = 45.dp)
    Row(Modifier.fillMaxWidth().height(58.dp).guide(g, aLine()).padding(start = A_KID_X, end = A_M), verticalAlignment = Alignment.CenterVertically) {
        PFace(r, A_FACE, RoundedCornerShape(9.dp), if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt, c.text, 16.dp, 14)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Text(r.title, c.text, 15, weight = if (r.unread > 0) FontWeight.SemiBold else FontWeight.Medium)
                    if (r.pinned) { Spacer(Modifier.width(5.dp)); Icon("pin", c.textSecondary, 12.dp) }
                }
                Text(r.time, c.textSecondary, 12)
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.preview, c.textSecondary, 13, Modifier.weight(1f))
                if (r.unread > 0) {
                    Spacer(Modifier.width(8.dp))
                    if (r.mention) Text("@", c.accentInk(), 12, weight = FontWeight.SemiBold)
                    Spacer(Modifier.width(3.dp))
                    Box(Modifier.height(18.dp).clip(RoundedCornerShape(9.dp)).background(c.text).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                        Text("${r.unread}", c.background, 11, weight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
    r.kids.forEachIndexed { i, k ->
        val kl = i == r.kids.lastIndex
        val kg = Guide(rails = if (!last) listOf(A_HEAD_ICON_X) else emptyList(), elbowX = A_SUB_X, elbowTo = A_SUB_LEFT - 3.dp, more = !kl)
        Row(Modifier.fillMaxWidth().height(36.dp).guide(kg, aLine()).padding(start = A_SUB_LEFT, end = A_M), verticalAlignment = Alignment.CenterVertically) {
            Icon(k.icon ?: "bot", c.textSecondary, 15.dp)
            Spacer(Modifier.width(8.dp))
            Text(k.title, c.text, 14, weight = FontWeight.Medium)
            Spacer(Modifier.width(8.dp))
            Text(k.preview, c.textSecondary, 13, Modifier.weight(1f))
            if (k.running) { Dot(c.success); Spacer(Modifier.width(5.dp)); Text(k.state, c.success, 12, weight = FontWeight.Medium) }
            else Text(k.state, c.textSecondary, 12)
        }
    }
}

@Composable
private fun ACollapsed(g: PGroup) {
    val c = Aioa.colors
    // 收起的组只留一行摘要 (Things 收起的区域 + Linear 的灰色计数)
    Row(Modifier.fillMaxWidth().padding(start = A_KID_X, end = A_M, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(g.items.joinToString(" · ") { if (it.unread > 0) "${it.title} ${it.unread}" else it.title }, c.textSecondary, 13, Modifier.weight(1f))
        Icon("bell-off", c.textSecondary, 13.dp)
    }
}

@Composable
private fun ADesk() {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().background(c.background)) {
        AHair(0.dp)
        // 托盘一行: 需要我 3 (危险色方块) + 第一件
        Row(Modifier.fillMaxWidth().height(50.dp).padding(start = A_M, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(22.dp).clip(RoundedCornerShape(6.dp)).background(c.danger), contentAlignment = Alignment.Center) { Text("3", contrastOn(c.danger), 12, weight = FontWeight.SemiBold) }
            Spacer(Modifier.width(10.dp))
            Text("DSH 请求部署到生产", c.text, 14, weight = FontWeight.Medium)
            Spacer(Modifier.width(8.dp))
            Text("高风险 · 1 分钟前", c.textSecondary, 12, Modifier.weight(1f))
            Icon("chevron-up", c.textSecondary, 16.dp)
        }
        AHair(A_M)
        Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf("users" to "参与者", "server" to "资源", "user" to "我").forEach { (i, t) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Icon(i, c.text, 21.dp)
                    Text(t, c.textSecondary, 11)
                }
            }
        }
    }
}

/** 暗色下强调色是橙红, 亮色是近黑: 小字直接用它。 */
@Composable
internal fun AioaColors.accentInk() = if (Aioa.tokens.dark) MatColor.accentText else accent

@Composable
private fun ATopBar(title: String, right: String? = null) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
        Spacer(Modifier.weight(1f))
        if (right != null) Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon(right, c.text, 20.dp) }
    }
    Text(title, c.text, 28, Modifier.padding(start = A_M, bottom = 10.dp), weight = FontWeight.SemiBold)
}

@Composable
fun ProtoA_Resources() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ATopBar("资源", "plus")
        // 钉住: Linear 的属性片
        Row(Modifier.padding(horizontal = A_M), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(Triple("square-terminal", "nas-01", "终端"), Triple("container", "Docker", "12"), Triple("square-terminal", "vps", "终端")).forEach { (i, t, s) ->
                Row(
                    Modifier.height(32.dp).clip(RoundedCornerShape(8.dp)).border(0.5.dp, c.border, RoundedCornerShape(8.dp)).background(if (Aioa.tokens.dark) Graphite.g1 else c.background).padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(i, c.textSecondary, 14.dp)
                    Text(t, c.text, 13, weight = FontWeight.Medium)
                    Text(s, c.textSecondary, 12)
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        AHair()
        AGroupHead(PGroup("主机", "server", true, List(3) { PConv("", "", "") }))
        P_HOSTS.forEachIndexed { i, h -> AHostRow(h, i == P_HOSTS.lastIndex) }
        AHair()
        AGroupHead(PGroup("存储", "hard-drive", true, List(2) { PConv("", "", "") }))
        ALeaf("hard-drive", "网盘", "文件, 传输与预览", false) { Text("1.2 TB", c.textSecondary, 12) }
        ALeaf("gauge", "CF 额度", "DO 请求 · 08:00 重置", true) {
            Column(horizontalAlignment = Alignment.End) {
                Row(verticalAlignment = Alignment.Bottom) { Text("41", c.text, 17, weight = FontWeight.Medium); Text(" %", c.textSecondary, 11) }
                Spacer(Modifier.height(4.dp))
                MiniBar(41, 72.dp, ghost = 78)
                Spacer(Modifier.height(3.dp))
                Text("预计 78%", c.textSecondary, 11)
            }
        }
        AHair()
        AGroupHead(PGroup("代码", "git-branch", false, List(3) { PConv("", "", "") }))
        Text("GitHub · 3 个仓库 · 2 个 PR 待审", c.textSecondary, 13, Modifier.padding(start = A_KID_X, bottom = 12.dp))
        AHair()
        AGroupHead(PGroup("空间", "layout-dashboard", false, List(4) { PConv("", "", "") }))
        Text("比价看板 · 待办 · 日报 · 价格监控", c.textSecondary, 13, Modifier.padding(start = A_KID_X, bottom = 12.dp))
    }
}

@Composable
private fun AHostRow(h: PHost, last: Boolean) {
    val c = Aioa.colors
    val g = Guide(elbowX = A_HEAD_ICON_X, elbowTo = A_KID_X - 4.dp, more = !last, downX = if (h.open) A_SUB_X else null, downFrom = 46.dp)
    Row(Modifier.fillMaxWidth().height(62.dp).guide(g, aLine()).padding(start = A_KID_X, end = A_M), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(A_FACE).clip(RoundedCornerShape(9.dp)).background(if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt), contentAlignment = Alignment.Center) {
            Icon("server", if (h.online) c.text else c.textSecondary, 16.dp)
            Dot(if (h.online) c.success else c.textSecondary, 8.dp, Modifier.align(Alignment.BottomEnd).padding(1.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(h.name, if (h.online) c.text else c.textSecondary, 15, weight = FontWeight.Medium)
            Spacer(Modifier.height(2.dp))
            Text(h.meta, c.textSecondary, 12)
        }
        if (h.online) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("CPU" to h.cpu, "内存" to h.mem, "磁盘" to h.disk).forEach { (k, v) ->
                Column(horizontalAlignment = Alignment.Start) {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text("$v", if (v >= 90) c.warning else c.text, 13, weight = FontWeight.Medium)
                        Text("%", c.textSecondary, 10)
                    }
                    Spacer(Modifier.height(3.dp))
                    MiniBar(v, 34.dp)
                    Spacer(Modifier.height(2.dp))
                    Text(k, c.textSecondary, 10)
                }
            }
        } else Text("唤醒", c.textSecondary, 13, weight = FontWeight.Medium)
    }
    if (h.open) listOf(Triple("square-terminal", "终端", "zsh · 2 个会话"), Triple("container", "Docker", "12 个容器 · 1 个重启中"), Triple("folder", "文件", "/srv · 3.3 TB")).forEachIndexed { i, (ic, t, s) ->
        val kg = Guide(rails = if (!last) listOf(A_HEAD_ICON_X) else emptyList(), elbowX = A_SUB_X, elbowTo = A_SUB_LEFT - 3.dp, more = i < 2)
        Row(Modifier.fillMaxWidth().height(36.dp).guide(kg, aLine()).padding(start = A_SUB_LEFT, end = A_M), verticalAlignment = Alignment.CenterVertically) {
            Icon(ic, c.textSecondary, 15.dp)
            Spacer(Modifier.width(8.dp))
            Text(t, c.text, 14, weight = FontWeight.Medium)
            Spacer(Modifier.width(8.dp))
            Text(s, c.textSecondary, 13, Modifier.weight(1f))
            Icon("chevron-right", c.textSecondary, 14.dp)
        }
    }
}

@Composable
private fun ALeaf(icon: String, title: String, sub: String, last: Boolean, end: @Composable () -> Unit) {
    val c = Aioa.colors
    val g = Guide(elbowX = A_HEAD_ICON_X, elbowTo = A_KID_X - 4.dp, more = !last)
    Row(Modifier.fillMaxWidth().height(64.dp).guide(g, aLine()).padding(start = A_KID_X, end = A_M), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(A_FACE).clip(RoundedCornerShape(9.dp)).background(if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt), contentAlignment = Alignment.Center) { Icon(icon, c.text, 16.dp) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, c.text, 15, weight = FontWeight.Medium)
            Spacer(Modifier.height(2.dp))
            Text(sub, c.textSecondary, 12)
        }
        end()
    }
}

@Composable
fun ProtoA_Me() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
        }
        // 账号头: 大字名字, 下面一行 Linear 式元信息
        Row(Modifier.fillMaxWidth().padding(start = A_M, end = A_M, bottom = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("恒心", c.text, 28, weight = FontWeight.SemiBold)
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Dot(c.success)
                    Text("主人 · aioa.example.com", c.textSecondary, 13)
                }
            }
            Box(Modifier.size(56.dp).clip(CircleShape).background(if (Aioa.tokens.dark) Graphite.g3 else c.surfaceAlt), contentAlignment = Alignment.Center) { Text("恒", c.text, 22, weight = FontWeight.Medium) }
        }
        AMeSection("总线", listOf(Triple("bell", "通知", "已开"), Triple("activity", "来源", "6 个"), Triple("plug", "集成", ""), Triple("link", "共享", "1 条邀请")))
        AMeSection("插件", listOf(Triple("puzzle", "插件", "已装 · 市场"), Triple("layout-dashboard", "工作区", "4 个")))
        AMeSection("设备与服务器", listOf(Triple("server", "服务器", "aioa.example.com"), Triple("globe", "代理", "直连"), Triple("hard-drive", "存储", "用量与路由"), Triple("monitor", "系统", "!待设置")))
        AMeSection("外观与关于", listOf(Triple("palette", "外观", "壁纸与样式"), Triple("download", "更新", "0.1.512")))
    }
}

@Composable
private fun AMeSection(title: String, rows: List<Triple<String, String, String>>) {
    val c = Aioa.colors
    AHair()
    Text(title, c.textSecondary, 12, Modifier.padding(start = A_M, top = 14.dp, bottom = 4.dp), weight = FontWeight.Medium)
    rows.forEach { (i, t, v) ->
        Row(Modifier.fillMaxWidth().height(46.dp).padding(horizontal = A_M), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, c.text, 19.dp)
            Spacer(Modifier.width(14.dp))
            Text(t, c.text, 15, Modifier.weight(1f))
            if (v.startsWith("!")) { Dot(c.warning); Spacer(Modifier.width(6.dp)); Text(v.drop(1), c.text, 13) }
            else Text(v, c.textSecondary, 13)
            Spacer(Modifier.width(6.dp))
            Icon("chevron-right", c.textSecondary, 15.dp)
        }
    }
    Spacer(Modifier.height(6.dp))
}

@Composable
fun ProtoA_Chat() {
    ProtoChat {
        val c = Aioa.colors
        Row(Modifier.fillMaxWidth().height(58.dp).padding(start = 4.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
                Text("3", c.textSecondary, 13, weight = FontWeight.Medium)
            }
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text("HX-AIOA 开发", c.text, 17, weight = FontWeight.SemiBold)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("开发", c.textSecondary, 12)
                    Icon("chevron-right", c.textSecondary, 11.dp)
                    Text("5 人 · 3 在线", c.textSecondary, 12)
                }
            }
            FaceStack(listOf(P_ALICE, P_ZHOU, P_CODEX), 26.dp, c.background)
            Spacer(Modifier.width(4.dp))
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Icon("ellipsis", c.text, 20.dp) }
        }
        // Linear 的属性片: 这个群此刻的状态
        Row(Modifier.fillMaxWidth().padding(start = A_M, end = A_M, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            AChip { Dot(c.success); Text("Codex 运行中", c.text, 12, weight = FontWeight.Medium) }
            AChip { Icon("pin", c.textSecondary, 12.dp); Text("PR #240 截图", c.text, 12) }
            AChip { Icon("at-sign", c.textSecondary, 12.dp); Text("1 条提到我", c.text, 12) }
        }
        AHair(0.dp)
    }
}

@Composable
private fun AChip(content: @Composable () -> Unit) {
    val c = Aioa.colors
    Row(
        Modifier.height(26.dp).clip(RoundedCornerShape(7.dp)).border(0.5.dp, c.border, RoundedCornerShape(7.dp)).background(if (Aioa.tokens.dark) Graphite.g1 else c.background).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) { content() }
}
