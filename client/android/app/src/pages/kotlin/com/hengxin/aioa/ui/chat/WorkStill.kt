package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.kit.StillChat
import com.hengxin.hxui.HxRiseSheet
import com.hengxin.hxui.HxSheetCount
import com.hengxin.hxui.HxSheetHeader
import com.hengxin.hxui.HxWorker
import com.hengxin.hxui.HxWorkerList
import com.hengxin.hxui.Point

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

/** 在干活弹层: 铺满窗口的一层里套静皮, 从下升起; 点一行由 onOpen 开临时对话, 点遮罩, 下拉, 返回都关。 */
@Composable
fun WorkSheet(open: Boolean, rows: List<WorkPillRow>, onOpen: ((WorkPillRow) -> Unit)?, onClose: () -> Unit, photo: @Composable (String?) -> ImageBitmap? = { null }) =
    RiseLayer(open, onClose, cover = true) {
        StillChat {
            HxRiseSheet(open, onClose) { WorkSheetBody(rows, onOpen, photo) }
        }
    }

/** 弹层里的内容 (截图测试直接画它): 头 "在干活 · n 个", 下面工作者列表。 */
@Composable
fun WorkSheetBody(rows: List<WorkPillRow>, onOpen: ((WorkPillRow) -> Unit)?, photo: @Composable (String?) -> ImageBitmap? = { null }) = Point(POINT_WORK_PILL) {
    HxSheetHeader(SHEET_TITLE, trailing = { HxSheetCount("${rows.size} 个") })
    val byName = rows.associateBy { it.name }
    HxWorkerList(rows.map { workerOf(it, onOpen) }, avatar = { w -> byName[w.name]?.let { WorkFace(it, WORKER_FACE, photo) } })
}
