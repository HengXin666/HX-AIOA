// HX-UI: 无对应件。会话里的 Agent 读数 (布局 v2 S04): 顶栏下的上下文条 (能读什么, 处理到哪, 待处理) 与工作轨 (谁在做什么, 进度)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.hengxin.hxui.*

private val CONTEXT_H = 32.dp
private val CONTEXT_FACE = 20.dp
private val RAIL_H = 40.dp
private val RAIL_FACE = 28.dp
private val RAIL_OVERLAP = 10.dp
private val GUTTER = 12.dp
private const val RAIL_MAX_FACES = 3
private const val RAIL_SEGMENTS = 5
private const val PERCENT = 100
private const val SEP = " · "

/** 下沉井底 (T1w): 深色是比卡还暗的井, 浅色是次要底; 上下文条, 命令井, 分段容器共用。 */
@Composable
fun Modifier.wellSkin(shape: Shape): Modifier =
    if (Aioa.tokens.dark) aioaSurface(AioaSurface.well, shape).clip(shape)
    else clip(shape).background(Aioa.colors.surfaceAlt)

/**
 * 上下文条的一段 (一个 Agent): reads 是可读范围 ("读 本群 + 2 群"), cursor 是处理游标 ("处理到 #48213" / "实时读"),
 * pending 是游标之后还没处理的人发消息条数。
 */
@Immutable
data class ChatContextItem(val who: Who, val reads: String, val cursor: String = "", val pending: Int = 0)

/** 一段的读数: "读 本群 + 2 群 · 处理到 #48213 · 待处理 4"。 */
fun ChatContextItem.readout(): String =
    listOfNotNull(reads, cursor.ifEmpty { null }, if (pending > 0) "待处理 $pending" else null).joinToString(SEP)

/**
 * 上下文条: 有 Agent 的会话顶栏下常驻一条 32 高的井, 写明 Agent 能读什么, 处理到哪, 还有几条待处理;
 * 多个 Agent 时第一段完整, 其余在条尾折成 "+n"。点开是可读范围 (由调用方弹出)。
 */
@Composable
fun ChatContextBar(items: List<ChatContextItem>, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val first = items.firstOrNull() ?: return
    val c = Aioa.colors
    Row(
        modifier.fillMaxWidth().padding(start = GUTTER, end = GUTTER, top = 4.dp).height(CONTEXT_H)
            .wellSkin(RoundedCornerShape(percent = 50)).pointerTap(onClick).padding(start = 6.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        ChatAvatar(first.who, CONTEXT_FACE)
        Text(first.who.name, c.text, 13, weight = FontWeight.Medium)
        AnimatedContent(first.readout(), Modifier.weight(1f), transitionSpec = { kitSwap() }) { t ->
            Text(t, c.textSecondary, 12)
        }
        if (items.size > 1) Text("+${items.size - 1}", c.textSecondary, 12, weight = FontWeight.Medium)
        Icon("chevron-right", c.textSecondary, 14.dp)
    }
}

/**
 * 工作轨的数据: agents 最多画 3 个头像, active 是正在输入 / 在干活的那个 (头像带光环), text 是一行活动,
 * progress 是任务进度 0..1 (有就在右侧画 5 段表 + 百分比)。
 */
@Immutable
data class ChatRail(val agents: List<Who>, val text: String, val active: String? = null, val progress: Float? = null)

/** 工作轨: 上下文条下面 40 高的一条, 谁在做什么一眼可见; 点开 = 工作台 (有的话) 或该 Agent 的资料。 */
@Composable
// face: 调用方给的头像画法 (接入 Agent 用服务端解析的 agent.face, #711); 不给时按名字认品牌
fun ChatWorkRail(rail: ChatRail, onClick: () -> Unit, modifier: Modifier = Modifier, face: (@Composable (Who) -> Face)? = null) {
    if (rail.agents.isEmpty()) return
    val c = Aioa.colors
    val faces = rail.agents.sortedByDescending { it.id == rail.active }.take(RAIL_MAX_FACES)
    Row(
        modifier.fillMaxWidth().padding(start = GUTTER, end = GUTTER, top = 4.dp).height(RAIL_H)
            .slab(RoundedCornerShape(AioaShape.control)).pointerTap(onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(RAIL_FACE + (RAIL_FACE - RAIL_OVERLAP) * (faces.size - 1))) {
            faces.forEachIndexed { i, w ->
                Box(Modifier.zIndex((faces.size - i).toFloat()).offset(x = (RAIL_FACE - RAIL_OVERLAP) * i)) {
                    OrbitAvatar(w, RAIL_FACE, running = w.id == rail.active, ring = w.id == rail.active, face = face?.invoke(w) ?: Face.Agent(brandOf(w.name, w.id)))
                }
            }
        }
        AnimatedContent(rail.text, Modifier.weight(1f).padding(horizontal = 10.dp), transitionSpec = { kitSwap() }) { t ->
            Text(t, if (rail.active != null) c.text else c.textSecondary, 13)
        }
        rail.progress?.let { p ->
            Meter(p, c.text, Modifier.width(44.dp).height(8.dp), segments = RAIL_SEGMENTS)
            Text("${(p.coerceIn(0f, 1f) * PERCENT).toInt()}%", c.textSecondary, 12, Modifier.padding(start = 6.dp))
        }
        Box(Modifier.padding(start = 6.dp).size(6.dp).clip(CircleShape).background(if (rail.active != null) c.success else c.border))
    }
}

private val PILL_H = 40.dp
private val PILL_FACE = 24.dp
// 头像之间 12dp: 光环各向外 4dp, 并排时环与环之间还留 4dp, 不叠 (同 Web gap-3)
private val PILL_FACE_GAP = 12.dp
private const val PILL_MAX_FACES = 3

/** 工作中胶囊的一个头像: seed 是选二次元头像的种子, face 是画法, running 是它的光环转不转。 */
@Immutable
data class ChatPillFace(val seed: String, val face: Face, val running: Boolean)

/**
 * 工作中胶囊 (#773 #1147, 同 Web ChatAgentRail 的胶囊): 输入框左上角一颗圆胶囊, 宽随内容; 至多 3 个头像各自套转动光环 (KitOrbit), 头像并排不叠,
 * 多的写 +N, 后接 label ("名字 工作中" / "N 个 Agent 工作中"), 放不下时截断。点开由调用方弹出逐个 Agent 的弹层。
 */
@Composable
fun ChatWorkPill(faces: List<ChatPillFace>, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    if (faces.isEmpty()) return
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = GUTTER, end = GUTTER, top = 4.dp, bottom = 6.dp)) {
        Row(
            modifier.height(PILL_H).slab(RoundedCornerShape(percent = 50)).pointerTap(onClick).padding(start = 8.dp, end = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(PILL_FACE_GAP), verticalAlignment = Alignment.CenterVertically) {
                faces.take(PILL_MAX_FACES).forEach { f -> KitOrbit(f.running) { KitAvatar(f.seed, PILL_FACE, f.face) } }
            }
            if (faces.size > PILL_MAX_FACES) Text("+${faces.size - PILL_MAX_FACES}", c.textSecondary, 12)
            Text(label, c.text, 12, Modifier.weight(1f, fill = false), maxLines = 1)
        }
    }
}
