package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// 方案 C "分区卡": Telegram 的富会话行 (48 圆头像, 实心计数, @ 圆点) 与顶部文件夹标签, 收起的组像 "归档" 一行;
// GitHub Mobile 的分区标题 + 一组一张卡 (只有组是卡, 行不是卡); 底部浮起的托盘与站键胶囊

private val C_CARD = 12.dp      // 卡的左右外边距
private val C_FACE = 46.dp
private val C_ROW_PAD = 12.dp
private val C_TEXT_X = C_ROW_PAD + C_FACE + 12.dp
private val C_FACE_C = C_ROW_PAD + C_FACE / 2
private val C_KID_X = C_TEXT_X

@Composable private fun cPage() = if (Aioa.tokens.dark) Graphite.g0 else Aioa.colors.surface
@Composable private fun cCard() = if (Aioa.tokens.dark) Graphite.g2 else Aioa.colors.background
@Composable private fun cTile() = if (Aioa.tokens.dark) Graphite.g3 else Aioa.colors.surfaceAlt
@Composable private fun cLine() = Aioa.colors.textSecondary.copy(alpha = 0.3f)

@Composable
private fun CCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Column(modifier.fillMaxWidth().padding(horizontal = C_CARD).clip(shape).background(cCard()), content = content)
}

@Composable
private fun CSep(start: Dp = C_TEXT_X) = Box(Modifier.fillMaxWidth().padding(start = start).height(0.5.dp).background(Aioa.colors.border))

@Composable
private fun CBadge(n: Int, muted: Boolean = false) {
    val c = Aioa.colors
    val bg = if (muted) c.textSecondary.copy(alpha = 0.55f) else c.accent
    Box(Modifier.height(20.dp).clip(RoundedCornerShape(10.dp)).background(bg).padding(horizontal = 7.dp), contentAlignment = Alignment.Center) {
        Text("$n", if (muted) cCard() else c.onAccent, 12, weight = FontWeight.SemiBold)
    }
}

@Composable
fun ProtoC_Bus() {
    val c = Aioa.colors
    Box(Modifier.fillMaxSize().background(cPage())) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 170.dp)) {
            // Telegram 顶栏: 左头像 (我), 中间标题与连接, 右写新
            Row(Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(34.dp)) {
                    Box(Modifier.size(34.dp).clip(CircleShape).background(cTile()), contentAlignment = Alignment.Center) { Text("恒", c.text, 14, weight = FontWeight.Medium) }
                    Box(Modifier.align(Alignment.BottomEnd).offset(1.dp, 1.dp).size(12.dp).clip(CircleShape).background(cPage()).padding(2.dp)) { Dot(c.success, 8.dp) }
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("总线", c.text, 17, weight = FontWeight.SemiBold)
                    Text("在线 · aioa.example.com", c.textSecondary, 11)
                }
                Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) { Icon("square-pen", c.text, 21.dp) }
            }
            // Telegram 文件夹标签: 原来的镜头条挪到顶上, 带计数, 下划线指示
            Row(Modifier.fillMaxWidth().height(40.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                CTab("全部", 5, true); CTab("对话", 1, false); CTab("运行中", 2, false); CTab("来源", 0, false)
            }
            Spacer(Modifier.height(4.dp))
            val order = listOf("开发", "来源", "家里", "人")
            P_BUS.sortedBy { order.indexOf(it.name) }.map { if (it.name == "家里") it.copy(open = false) else it }.forEach { g ->
                CSection(g)
                if (g.open) CCard { g.items.forEachIndexed { i, r -> if (i > 0) CSep(); CConvRow(r) } }
                else CArchived(g)
            }
        }
        // 浮起的托盘与站键: 底下一层渐隐, 列表从下面滑过时不和字打架
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(170.dp).background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(cPage().copy(alpha = 0f), cPage(), cPage()))))
        Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp)) { CDesk() }
    }
}

@Composable
private fun RowScope.CTab(t: String, n: Int, on: Boolean) {
    val c = Aioa.colors
    Column(Modifier.padding(horizontal = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.height(34.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(t, if (on) c.text else c.textSecondary, 15, weight = if (on) FontWeight.SemiBold else FontWeight.Medium)
            if (n > 0) {
                Spacer(Modifier.width(5.dp))
                Box(Modifier.height(17.dp).clip(RoundedCornerShape(9.dp)).background(if (on) c.text else c.textSecondary.copy(alpha = 0.4f)).padding(horizontal = 5.dp), contentAlignment = Alignment.Center) {
                    Text("$n", cPage(), 11, weight = FontWeight.SemiBold)
                }
            }
        }
        Box(Modifier.width(if (on) 36.dp else 0.dp).height(3.dp).clip(RoundedCornerShape(2.dp)).background(c.text))
    }
}

@Composable
private fun CSection(g: PGroup) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = 22.dp, end = 18.dp, top = 16.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(g.name, c.text, 19, weight = FontWeight.SemiBold)
        Spacer(Modifier.width(8.dp))
        val note = buildList {
            add("${g.items.size} 个")
            if (g.unread > 0) add("${g.unread} 未读")
            if (g.running > 0) add("${g.running} 运行中")
        }.joinToString(" · ")
        Text(note, c.textSecondary, 13, Modifier.weight(1f))
        Box(Modifier.size(26.dp).clip(CircleShape).background(if (Aioa.tokens.dark) Graphite.g2 else c.surfaceAlt), contentAlignment = Alignment.Center) {
            Icon(if (g.open) "chevron-up" else "chevron-down", c.textSecondary, 15.dp)
        }
    }
}

@Composable
private fun CFace(r: PConv, size: Dp) {
    val c = Aioa.colors
    val tint = when (r.title) { "Alice" -> P_ALICE.tint; "老周" -> P_ZHOU.tint; else -> null }
    if (tint != null) Initial(r.title.take(1), size.value.toInt(), tint)
    else PFace(r, size, CircleShape, cTile(), c.text, size * 0.44f, (size.value * 0.4f).toInt())
}

@Composable
private fun CConvRow(r: PConv) {
    val c = Aioa.colors
    val open = r.kids.isNotEmpty()
    Row(
        Modifier.fillMaxWidth().height(70.dp).guide(Guide(downX = if (open) C_FACE_C else null, downFrom = 58.dp), cLine()).padding(start = C_ROW_PAD, end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CFace(r, C_FACE)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Text(r.title, c.text, 16, weight = FontWeight.SemiBold)
                    if (r.muted) { Spacer(Modifier.width(4.dp)); Icon("bell-off", c.textSecondary, 13.dp) }
                }
                Text(r.time, c.textSecondary, 13)
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.preview, c.textSecondary, 14, Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                if (r.mention) {
                    Box(Modifier.size(20.dp).clip(CircleShape).background(c.accent), contentAlignment = Alignment.Center) { Text("@", c.onAccent, 12, weight = FontWeight.SemiBold) }
                    Spacer(Modifier.width(4.dp))
                }
                when {
                    r.unread > 0 -> CBadge(r.unread, r.muted)
                    r.pinned -> Icon("pin", c.textSecondary, 14.dp)
                }
            }
        }
    }
    r.kids.forEachIndexed { i, k ->
        val last = i == r.kids.lastIndex
        Row(
            Modifier.fillMaxWidth().height(46.dp).guide(Guide(elbowX = C_FACE_C, elbowTo = C_KID_X - 4.dp, more = !last), cLine(), radius = 8.dp).padding(start = C_KID_X, end = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PFace(k, 28.dp, CircleShape, cTile(), c.text, 14.dp)
            Spacer(Modifier.width(10.dp))
            Text(k.title, c.text, 15, weight = FontWeight.Medium)
            Spacer(Modifier.width(8.dp))
            Text(k.preview, c.textSecondary, 13, Modifier.weight(1f))
            if (k.running) { Dot(c.success); Spacer(Modifier.width(4.dp)); Text(k.state, c.success, 12, weight = FontWeight.Medium) }
            else Text(k.state, c.textSecondary, 12)
        }
    }
}

@Composable
private fun CArchived(g: PGroup) {
    val c = Aioa.colors
    // 收起的组 = Telegram 的 "归档" 一行: 叠放头像 + 成员名 + 最新一条 + 合计
    CCard {
        Row(Modifier.fillMaxWidth().height(70.dp).padding(start = C_ROW_PAD, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(C_FACE)) {
                Box(Modifier.offset(x = 0.dp, y = 0.dp)) { PFace(g.items[1], 30.dp, CircleShape, cTile(), c.textSecondary, 15.dp) }
                Box(Modifier.offset(x = 16.dp, y = 16.dp).clip(CircleShape).background(cCard()).padding(2.dp)) { PFace(g.items[0], 28.dp, CircleShape, cTile(), c.text, 14.dp) }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(g.items.joinToString(", ") { it.title }, c.text, 16, Modifier.weight(1f), weight = FontWeight.SemiBold)
                    Text(g.items[0].time, c.textSecondary, 13)
                }
                Spacer(Modifier.height(3.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${g.items[0].title}: ${g.items[0].preview}", c.textSecondary, 14, Modifier.weight(1f))
                    Spacer(Modifier.width(8.dp))
                    val n = g.items.sumOf { it.unread }
                    if (n > 0) CBadge(n, muted = g.items.all { it.muted || it.unread == 0 }) else Icon("pin", c.textSecondary, 14.dp)
                }
            }
        }
    }
}

@Composable
private fun CDesk() {
    val c = Aioa.colors
    val shape = RoundedCornerShape(22.dp)
    val skin = Modifier.clip(shape).background(cCard()).border(0.5.dp, c.border, shape)
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().height(52.dp).then(skin).padding(start = 12.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(c.danger), contentAlignment = Alignment.Center) { Text("3", contrastOn(c.danger), 13, weight = FontWeight.SemiBold) }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("DSH 请求部署到生产", c.text, 14, weight = FontWeight.SemiBold)
                Text("需要我 · 高风险 · 1 分钟前", c.textSecondary, 12)
            }
            Icon("chevron-up", c.textSecondary, 17.dp)
        }
        Row(Modifier.fillMaxWidth().height(60.dp).then(skin).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf("users" to "参与者", "server" to "资源", "user" to "我").forEach { (i, t) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Icon(i, c.text, 21.dp)
                    Text(t, c.textSecondary, 11)
                }
            }
        }
    }
}

@Composable
private fun CTop(title: String, sub: String = "", left: String = "", right: @Composable () -> Unit = {}) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 8.dp)) {
        Row(Modifier.align(Alignment.CenterStart), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 22.dp) }
            if (left.isNotEmpty()) Box(Modifier.height(20.dp).clip(RoundedCornerShape(10.dp)).background(cTile()).padding(horizontal = 7.dp), contentAlignment = Alignment.Center) { Text(left, c.text, 12, weight = FontWeight.SemiBold) }
        }
        Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(title, c.text, 17, weight = FontWeight.SemiBold)
            if (sub.isNotEmpty()) Text(sub, c.textSecondary, 12)
        }
        Box(Modifier.align(Alignment.CenterEnd)) { right() }
    }
}

@Composable
private fun CHead(t: String, note: String = "") {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 18.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(t, c.text, 19, weight = FontWeight.SemiBold)
        Spacer(Modifier.width(8.dp))
        Text(note, c.textSecondary, 13, Modifier.weight(1f))
    }
}

@Composable
private fun Ring(pct: Int, size: Dp) {
    val c = Aioa.colors
    val tone = if (pct >= 90) c.warning else c.text
    val track = c.textSecondary.copy(alpha = 0.22f)
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(size)) {
            val sw = 3.dp.toPx()
            val inset = sw / 2
            val s = androidx.compose.ui.geometry.Size(this.size.width - sw, this.size.height - sw)
            drawArc(track, 0f, 360f, false, Offset(inset, inset), s, style = Stroke(sw))
            drawArc(tone, -90f, 360f * pct / 100f, false, Offset(inset, inset), s, style = Stroke(sw, cap = StrokeCap.Round))
        }
        Text("$pct", tone, 11, weight = FontWeight.SemiBold)
    }
}

@Composable
fun ProtoC_Resources() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().background(cPage()).verticalScroll(rememberScrollState())) {
        CTop("资源", "2 台在线") { Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon("plus", c.text, 21.dp) } }
        CHead("钉住", "3 个")
        // GitHub Mobile 的 "我的工作" 宫格: 一组两列小砖
        Column(Modifier.padding(horizontal = C_CARD), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CTile("square-terminal", "nas-01", "终端 · 在线", Modifier.weight(1f))
                CTile("container", "Docker", "12 个容器", Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CTile("square-terminal", "vps", "终端 · 在线", Modifier.weight(1f))
                CTile("plus", "钉一个", "主机, 容器, 页面", Modifier.weight(1f), ghost = true)
            }
        }
        CHead("主机", "3 台 · 1 台离线")
        CCard {
            P_HOSTS.forEachIndexed { i, h ->
                if (i > 0) CSep(C_ROW_PAD + 40.dp + 12.dp)
                Row(
                    Modifier.fillMaxWidth().height(66.dp).guide(Guide(downX = if (h.open) C_ROW_PAD + 20.dp else null, downFrom = 50.dp), cLine()).padding(start = C_ROW_PAD, end = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(40.dp)) {
                        Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(cTile()), contentAlignment = Alignment.Center) { Icon("server", if (h.online) c.text else c.textSecondary, 19.dp) }
                        Box(Modifier.align(Alignment.BottomEnd).offset(2.dp, 2.dp).size(13.dp).clip(CircleShape).background(cCard()).padding(2.dp)) { Dot(if (h.online) c.success else c.textSecondary, 9.dp) }
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(h.name, if (h.online) c.text else c.textSecondary, 16, weight = FontWeight.SemiBold)
                        Text(h.meta, c.textSecondary, 13)
                    }
                    if (h.online) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Ring(h.cpu, 30.dp); Ring(h.mem, 30.dp); Ring(h.disk, 30.dp) }
                    else Text("唤醒", c.text, 14, weight = FontWeight.Medium)
                }
                if (h.open) listOf(Triple("square-terminal", "终端", "zsh · 2 个会话"), Triple("container", "Docker", "12 个容器 · 1 个重启中")).forEachIndexed { k, (ic, t, s) ->
                    Row(
                        Modifier.fillMaxWidth().height(42.dp).guide(Guide(elbowX = C_ROW_PAD + 20.dp, elbowTo = C_ROW_PAD + 40.dp + 8.dp, more = k == 0), cLine(), radius = 8.dp).padding(start = C_ROW_PAD + 52.dp, end = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(ic, c.textSecondary, 16.dp); Spacer(Modifier.width(8.dp))
                        Text(t, c.text, 15, weight = FontWeight.Medium); Spacer(Modifier.width(8.dp))
                        Text(s, c.textSecondary, 13, Modifier.weight(1f))
                        Icon("chevron-right", c.textSecondary, 14.dp)
                    }
                }
            }
        }
        Text("圈: CPU / 内存 / 磁盘", c.textSecondary, 12, Modifier.padding(start = 24.dp, top = 6.dp))
        CHead("存储", "2 项")
        CCard {
            Row(Modifier.fillMaxWidth().height(60.dp).padding(start = C_ROW_PAD, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(cTile()), contentAlignment = Alignment.Center) { Icon("hard-drive", c.text, 19.dp) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) { Text("网盘", c.text, 16, weight = FontWeight.SemiBold); Text("文件, 传输与预览", c.textSecondary, 13) }
                Text("1.2 / 4 TB", c.textSecondary, 13)
            }
            CSep(C_ROW_PAD + 52.dp)
            Row(Modifier.fillMaxWidth().height(76.dp).padding(start = C_ROW_PAD, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(cTile()), contentAlignment = Alignment.Center) { Icon("gauge", c.text, 19.dp) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("CF 额度", c.text, 16, weight = FontWeight.SemiBold)
                    Text("DO 请求 · 预计 78%", c.textSecondary, 13)
                }
                Spark(Modifier.size(70.dp, 30.dp))
                Spacer(Modifier.width(10.dp))
                Row(verticalAlignment = Alignment.Bottom) { Text("41", c.text, 24, weight = FontWeight.Medium); Text("%", c.textSecondary, 12) }
            }
        }
        CHead("代码", "收起")
        CCard {
            Row(Modifier.fillMaxWidth().height(56.dp).padding(start = C_ROW_PAD, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(cTile()), contentAlignment = Alignment.Center) { Icon("github", c.text, 19.dp) }
                Spacer(Modifier.width(12.dp))
                Text("3 个仓库 · PR #231 待你审", c.text, 15, Modifier.weight(1f), weight = FontWeight.Medium)
                CBadge(2)
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun Spark(modifier: Modifier) {
    val c = Aioa.colors
    val pts = listOf(2f, 4f, 5f, 9f, 12f, 18f, 22f, 27f, 31f, 36f, 41f)
    Canvas(modifier) {
        val w = size.width; val h = size.height
        val p = Path()
        pts.forEachIndexed { i, v ->
            val x = w * 0.62f * i / (pts.size - 1); val y = h - h * v / 100f
            if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
        }
        drawPath(p, c.text, style = Stroke(1.6.dp.toPx(), cap = StrokeCap.Round))
        // 预计: 虚的一截
        val x0 = w * 0.62f; val y0 = h - h * 0.41f
        var t = 0f
        while (t < 1f) {
            val a = Offset(x0 + (w - x0) * t, y0 - (h * 0.37f) * t)
            val b = Offset(x0 + (w - x0) * (t + 0.12f).coerceAtMost(1f), y0 - (h * 0.37f) * (t + 0.12f).coerceAtMost(1f))
            drawLine(c.textSecondary, a, b, 1.4.dp.toPx(), cap = StrokeCap.Round); t += 0.24f
        }
        drawCircle(c.text, 2.6.dp.toPx(), Offset(x0, y0))
    }
}

@Composable
private fun CTile(icon: String, t: String, s: String, modifier: Modifier, ghost: Boolean = false) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.height(62.dp).clip(shape).then(if (ghost) Modifier.border(1.dp, c.border, shape) else Modifier.background(cCard())).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(if (ghost) Color.Transparent else cTile()), contentAlignment = Alignment.Center) { Icon(icon, if (ghost) c.textSecondary else c.text, 18.dp) }
        Spacer(Modifier.width(10.dp))
        Column {
            Text(t, if (ghost) c.textSecondary else c.text, 15, weight = FontWeight.SemiBold)
            Text(s, c.textSecondary, 12)
        }
    }
}

@Composable
fun ProtoC_Me() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().background(cPage()).verticalScroll(rememberScrollState())) {
        CTop("") { Text("编辑", c.text, 15, Modifier.padding(end = 10.dp), weight = FontWeight.Medium) }
        // Telegram 设置页: 居中大头像, 名字, 连接; 下面三颗快捷钮
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(84.dp).clip(CircleShape).background(cTile()), contentAlignment = Alignment.Center) { Text("恒", c.text, 34, weight = FontWeight.Medium) }
            Spacer(Modifier.height(10.dp))
            Text("恒心", c.text, 24, weight = FontWeight.SemiBold)
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) { Dot(c.success); Text("在线 · 主人 · aioa.example.com", c.textSecondary, 13) }
        }
        Spacer(Modifier.height(16.dp))
        Row(Modifier.padding(horizontal = C_CARD), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("chevrons-up-down" to "切换账号", "user-plus" to "邀请", "scan-line" to "扫码登录").forEach { (i, t) ->
                Column(Modifier.weight(1f).height(60.dp).clip(RoundedCornerShape(16.dp)).background(cCard()), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)) {
                    Icon(i, c.text, 20.dp); Text(t, c.text, 12, weight = FontWeight.Medium)
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        CMeCard(listOf(Triple("bell", "通知", "已开"), Triple("activity", "来源", "6 个"), Triple("plug", "集成", ""), Triple("link", "共享", "1 条邀请")))
        Spacer(Modifier.height(14.dp))
        CMeCard(listOf(Triple("puzzle", "插件", "已装 · 市场"), Triple("layout-dashboard", "工作区", "4 个")))
        Spacer(Modifier.height(14.dp))
        CMeCard(listOf(Triple("server", "服务器", "aioa.example.com"), Triple("globe", "代理", "直连"), Triple("hard-drive", "存储", "用量与路由"), Triple("monitor", "系统", "!待设置")))
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun CMeCard(rows: List<Triple<String, String, String>>) {
    val c = Aioa.colors
    CCard {
        rows.forEachIndexed { i, (ic, t, v) ->
            if (i > 0) CSep(C_ROW_PAD + 30.dp + 14.dp)
            Row(Modifier.fillMaxWidth().height(48.dp).padding(start = C_ROW_PAD, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                // 反色小方块: 单色, 但比描边图标更有分量 (Telegram 设置页的色块换成主文字色)
                Box(Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)).background(c.text), contentAlignment = Alignment.Center) { Icon(ic, cCard(), 17.dp) }
                Spacer(Modifier.width(14.dp))
                Text(t, c.text, 16, Modifier.weight(1f))
                if (v.startsWith("!")) { CBadgeText(v.drop(1)) } else Text(v, c.textSecondary, 14)
                Spacer(Modifier.width(6.dp))
                Icon("chevron-right", c.textSecondary, 15.dp)
            }
        }
    }
}

@Composable
private fun CBadgeText(t: String) {
    val c = Aioa.colors
    Box(Modifier.height(22.dp).clip(RoundedCornerShape(11.dp)).background(c.warning.copy(alpha = 0.16f)).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
        Text(t, if (Aioa.tokens.dark) c.warning else Color(0xFF9A5B00), 12, weight = FontWeight.SemiBold)
    }
}

@Composable
fun ProtoC_Chat() {
    ProtoChat {
        val c = Aioa.colors
        Column(Modifier.background(cCard())) {
            CTop("HX-AIOA 开发", "5 位成员 · 3 在线", left = "3") {
                Box(Modifier.padding(end = 4.dp).size(36.dp).clip(CircleShape).background(cTile()), contentAlignment = Alignment.Center) { Text("H", c.text, 15, weight = FontWeight.SemiBold) }
            }
            CSep(0.dp)
            // Telegram 置顶消息条: 左边竖条 + "置顶消息" + 内容
            Row(Modifier.fillMaxWidth().height(50.dp).padding(start = 14.dp, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(3.dp).height(32.dp).clip(RoundedCornerShape(2.dp)).background(c.accentInk()))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text("置顶消息 · 2 条", c.accentInk(), 13, weight = FontWeight.SemiBold)
                    Text("PR #240 截图测试过了, 等合并", c.text, 14)
                }
                Icon("pin", c.textSecondary, 17.dp)
            }
            CSep(0.dp)
        }
    }
}
