package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.Repo
import com.hengxin.hxui.HxSheetCount
import com.hengxin.hxui.HxSheetHeader
import com.hengxin.hxui.HxWorker
import com.hengxin.hxui.HxWorkerList
import com.hengxin.hxui.KitRepoChip
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.pointerTap

// 在干活 (#2559, 新稿 v5, 切点 ui.chat.work.pill): 工作中胶囊点开升起的弹层, 每个在干活或卡在做 / 需要你看的 Agent 一行, 行的数据同 WorkPillView

private const val SHEET_TITLE = "在干活"
private const val WORKING = "工作中"
private const val ONLINE = "在线"
private const val BLOCKED = "blocked"
private const val STEP_SEP = " · "
private val WORKER_FACE = 36.dp

private val STEP_OF = Regex("""第 (\d+)/(\d+) 步""")

/** "第 4/6 步" 写成新稿的 "第 4 步，共 6 步"; 认不出原样。 */
fun stepWords(s: String): String = STEP_OF.matchEntire(s.trim())?.destructured?.let { (n, m) -> "第 $n 步，共 $m 步" } ?: s

/** 一行: 名字, 状态字 (需要你看时朱色), #议题 标题, 灰进度条, 左 第几步 右 此刻在做; 没有活时任务写此刻动态。 */
fun workerOf(r: WorkPillRow, onOpen: ((WorkPillRow) -> Unit)?): HxWorker {
    val w = r.work
    val live = AgentWorks.railSub(r.text.removePrefix(r.name).trimStart(':', '：', ' '))
    val step = w?.step.orEmpty()
    return HxWorker(
        name = r.name,
        task = w?.title ?: live,
        status = w?.state?.text ?: if (r.running) WORKING else ONLINE,
        fraction = w?.fill ?: 0f,
        step = stepWords(step.substringBefore(STEP_SEP)),
        now = w?.note ?: step.substringAfter(STEP_SEP, "").ifEmpty { if (w == null) "" else live },
        needsYou = w?.key == BLOCKED,
        onClick = onOpen?.let { o -> { o(r) } },
    )
}

/** 在干活弹层: 静皮升起弹层, 按内容高贴底; 点一行由 onOpen 开临时对话, 点遮罩, 下拉, 返回都关。 */
@Composable
fun WorkSheet(open: Boolean, rows: List<WorkPillRow>, onOpen: ((WorkPillRow) -> Unit)?, onClose: () -> Unit, photo: @Composable (String?) -> ImageBitmap? = { null }) =
    StillSheet(open, onClose, top = null) { WorkSheetBody(rows, onOpen, photo) }

/** 弹层里的内容 (截图测试直接画它): 头 "在干活 · n 个", 下面工作者列表。 */
@Composable
fun WorkSheetBody(rows: List<WorkPillRow>, onOpen: ((WorkPillRow) -> Unit)?, photo: @Composable (String?) -> ImageBitmap? = { null }) = Point(POINT_WORK_PILL) {
    HxSheetHeader(SHEET_TITLE, trailing = { HxSheetCount("${rows.size} 个") })
    val byName = rows.associateBy { it.name }
    HxWorkerList(rows.map { workerOf(it, onOpen) }, avatar = { w -> byName[w.name]?.let { WorkFace(it, WORKER_FACE, photo) } })
}

/**
 * 静下在干活的入口 (#2584): 静去掉了输入框上方的工作中胶囊, v5 把 "谁在做" 放在页头副行, 这里在副行前写 "n 个 Agent 工作中" (第二档字),
 * 点了升起在干活弹层; 没人在干活时不出, 页头同 v5 只有 "n 人 · n 个 Agent"。
 */
@Composable
fun WorkHeadLink(rows: List<WorkPillRow>, onClick: () -> Unit) = Point(POINT_WORK_PILL) {
    Text(workPillLabel(rows), Aioa.colors.textSecondary, 12, Modifier.semantics { role = Role.Button }.pointerTap(onClick), maxLines = 1)
}

/** 群聊页头副行前的件: 群的 Git 仓库胶囊 (#845, 切点 ui.chat.header.repo, 点了用浏览器打开), 静下有人在干活时再接 [WorkHeadLink] (#2584); 都没有给 null。 */
fun roomSubLead(repo: String?, working: List<WorkPillRow>, openUrl: (String) -> Unit, openWork: () -> Unit): (@Composable () -> Unit)? =
    if (repo == null && working.isEmpty()) null else ({
        repo?.let { u -> Point(Repo.POINT_HEADER) { KitRepoChip(Repo.label(u), { openUrl(u) }) } }
        if (repo != null && working.isNotEmpty()) Spacer(Modifier.width(6.dp))
        if (working.isNotEmpty()) WorkHeadLink(working, openWork)
    })
