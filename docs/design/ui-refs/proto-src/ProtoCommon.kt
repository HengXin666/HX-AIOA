package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// #230 方案图 (只出图, 不进 App): 三套方向共用的假数据与小件。数据与 AppPagesBus 一致, 只是按 "域 / 来源" 分组成树

internal data class PConv(
    val title: String, val preview: String, val time: String, val unread: Int = 0,
    val pinned: Boolean = false, val muted: Boolean = false, val icon: String? = null,
    val mention: Boolean = false, val running: Boolean = false, val state: String = "",
    val kids: List<PConv> = emptyList(),
)

internal data class PGroup(val name: String, val icon: String, val open: Boolean, val items: List<PConv>) {
    val unread get() = items.sumOf { (if (it.muted) 0 else it.unread) + it.kids.sumOf { k -> k.unread } }
    val mutedUnread get() = items.filter { it.muted }.sumOf { it.unread }
    val running get() = items.sumOf { it.kids.count { k -> k.running } }
}

internal val P_BUS = listOf(
    PGroup("开发", "layers", true, listOf(
        PConv("HX-AIOA 开发", "Codex: PR #240 的截图测试过了", "22:41", 3, pinned = true, mention = true),
        PConv("云 Agent", "1 个运行中 · 1 个待命", "22:38", 1, icon = "bot", kids = listOf(
            PConv("Codex", "审 PR #231 · 第 3 / 5 步", "", icon = "bot", running = true, state = "运行中"),
            PConv("Claude", "整理 #230 评论 · 每天 09:00", "", icon = "sparkles", state = "待命"),
        )),
        PConv("CI 通知", "安卓构建 #512 成功 · 4 分 12 秒", "21:40", icon = "github"),
    )),
    PGroup("家里", "server", true, listOf(
        PConv("家里服务器", "巡检: nas-01 磁盘 82%, 比昨天多 1.2 GB", "22:30", pinned = true),
        PConv("价格监控", "AirPods Pro 降到 ¥1,299", "昨天", icon = "tag"),
    )),
    PGroup("人", "users", true, listOf(
        PConv("Alice", "周末那个备份脚本跑通了吗", "21:58", 1),
        PConv("老周", "好, 我也进那个群看看", "昨天"),
    )),
    PGroup("来源", "inbox", false, listOf(
        PConv("邮件", "Cloudflare: 本月 Workers 用量报告", "20:15", 12, muted = true, icon = "mail"),
        PConv("备忘", "Neon.kt 的光晕再降一档", "周一", icon = "file-text"),
        PConv("Codex", "改好了, 等你看 diff", "昨天", icon = "bot"),
    )),
)

internal data class PHost(val name: String, val meta: String, val cpu: Int, val mem: Int, val disk: Int, val online: Boolean = true, val open: Boolean = false)

internal val P_HOSTS = listOf(
    PHost("nas-01", "192.168.1.10 · Debian 13", 36, 62, 82, open = true),
    PHost("vps", "东京 · Ubuntu 24.04", 8, 41, 93),
    PHost("gpu-01", "离线 · 3 小时前", 0, 0, 0, online = false),
)

/** 树的连线: rails = 贯穿整行的竖线; elbow = 从 x 往下拐到 to (圆角), more = 拐完还往下 (不是最后一个); down = 展开的父项往下引线。 */
internal data class Guide(
    val rails: List<Dp> = emptyList(),
    val elbowX: Dp? = null, val elbowTo: Dp = 0.dp, val mid: Dp? = null, val more: Boolean = false,
    val downX: Dp? = null, val downFrom: Dp? = null,
)

internal fun Modifier.guide(g: Guide, color: Color, stroke: Dp = 1.dp, radius: Dp = 6.dp): Modifier = drawBehind {
    val w = stroke.toPx()
    val midY = g.mid?.toPx() ?: (size.height / 2)
    g.rails.forEach { x -> drawLine(color, Offset(x.toPx(), 0f), Offset(x.toPx(), size.height), w) }
    g.elbowX?.let { ex ->
        val x = ex.toPx(); val r = radius.toPx()
        val p = Path().apply { moveTo(x, 0f); lineTo(x, midY - r); quadraticTo(x, midY, x + r, midY); lineTo(g.elbowTo.toPx(), midY) }
        drawPath(p, color, style = Stroke(w))
        if (g.more) drawLine(color, Offset(x, midY), Offset(x, size.height), w)
    }
    g.downX?.let { dx -> drawLine(color, Offset(dx.toPx(), g.downFrom?.toPx() ?: midY), Offset(dx.toPx(), size.height), w) }
}

/** 单色头像: 首字或图标, 形状由调用方给 (圆 = 人, 方圆 = 群 / 来源)。 */
@Composable
internal fun PFace(c: PConv, size: Dp, shape: androidx.compose.ui.graphics.Shape, bg: Color, fg: Color, iconSize: Dp = size * 0.5f, textSp: Int = (size.value * 0.42f).toInt()) {
    Box(Modifier.size(size).clip(shape).background(bg), contentAlignment = Alignment.Center) {
        if (c.icon != null) Icon(c.icon, fg, iconSize) else Text(c.title.take(1), fg, textSp, weight = FontWeight.Medium)
    }
}

@Composable
internal fun Dot(color: Color, size: Dp = 6.dp, modifier: Modifier = Modifier) = Box(modifier.size(size).clip(CircleShape).background(color))

/** 细条读数: 3dp 高, 超过 90 用警告色。 */
@Composable
internal fun MiniBar(pct: Int, width: Dp, modifier: Modifier = Modifier, height: Dp = 3.dp, ghost: Int = 0) {
    val c = Aioa.colors
    val tone = if (pct >= 90) c.warning else c.text
    Box(modifier.size(width, height).clip(CircleShape).background(c.border)) {
        if (ghost > 0) Box(Modifier.size(width * (ghost / 100f), height).background(c.textSecondary.copy(alpha = 0.45f)))
        Box(Modifier.size(width * (pct / 100f), height).clip(CircleShape).background(tone))
    }
}

// 群聊正文: 与 AppPagesChat 同一批消息, 页头由各方案自己画
private val ME = Who("me", "我", WhoKind.Me, Color(0xFF9DB4FF))
internal val P_ALICE = Who("alice", "Alice", WhoKind.Person, Color(0xFF7DD3FC), role = "群主")
internal val P_ZHOU = Who("zhou", "老周", WhoKind.Person, Color(0xFFFBBF24))
internal val P_CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")
internal val P_CLAUDE = Who("claude", "Claude", WhoKind.Agent, Color(0xFFA78BFA), "sparkles", role = "Agent")

@Composable
internal fun ProtoChat(header: @Composable ColumnScope.() -> Unit) {
    val room = remember {
        ChatRoomState(ME) { "20:16" }.apply {
            listOf(
                ChatMsg("m1", P_ALICE, "晚上那个 PR 大家看了吗?", "20:02", divider = "今天 20:02"),
                ChatMsg("m2", P_ZHOU, "我看了一半, 卡在 Neon.kt", "20:12"),
                ChatMsg("m3", ME, "光晕那块我也拿不准", "20:13"),
                ChatMsg("m4", P_ALICE, "@Codex 帮忙过一遍", "20:14"),
                ChatMsg("m5", ME, "好, 它在跑了", "20:14", replyTo = "m4"),
                ChatMsg("a1", P_CODEX, "Neon.kt 看完了, 光晕三层没问题。\n\n建议: 分段条的淡光再降一点; 大字常规字重映射到 Light 是对的。", "20:16"),
            ).forEach { append(it, animate = false) }
            draft = "我也看看"
            docked = listOf(DockedAgent(P_CODEX, true, "审 PR #231"), DockedAgent(P_CLAUDE, false, "待命"))
        }
    }
    Column(Modifier.fillMaxSize().chatBackdrop()) {
        header()
        Box(Modifier.weight(1f)) {
            ChatThread(room.messages, rememberLazyListState(), contentPadding = PaddingValues(top = 8.dp, bottom = 12.dp))
        }
        ChatComposer(room.draft, {}, {}, agents = room.docked)
    }
}

/** 叠放的小头像 (群聊页头右侧): 互压 1/3。 */
@Composable
internal fun FaceStack(who: List<Who>, size: Dp, ring: Color) {
    Box(Modifier.size(size + (size * 0.66f) * (who.size - 1), size)) {
        who.forEachIndexed { i, w ->
            Box(Modifier.offset(x = (size * 0.66f) * i).size(size).clip(CircleShape).background(ring).padding(1.5.dp), contentAlignment = Alignment.Center) {
                Initial(w.name.take(1), (size.value - 3).toInt(), w.tint)
            }
        }
    }
}

