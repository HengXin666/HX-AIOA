package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.AgentReplaces
import com.hengxin.aioa.proto.CtxReplace
import com.hengxin.aioa.proto.CtxGrantTarget
import com.hengxin.aioa.proto.ReplacePhase
import com.hengxin.aioa.proto.ReplaceWait
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CheckItem
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitSteps
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text

private const val PRODUCT_PICK = "你用的是哪个"

/** 替换弹窗里可选的一个账号 (同 Web AgentReplace 的 TargetPick 一项)。 */
data class AgentReplaceTarget(val value: String, val label: String, val target: CtxGrantTarget)

/** 无损替换 (#2153) 的画法: 选产品与账号, 两份清单, 等这一回合; 点替换后原地变七步进度, 宽限内可撤回。 */
data class AgentReplaceData(
    val botName: String,
    val from: String,
    val targets: List<AgentReplaceTarget> = emptyList(),
    val products: List<AgentProduct> = emptyList(),
    val product: String? = null,
    val pick: String = "",
    val wait: ReplaceWait = ReplaceWait.TURN,
    val st: CtxReplace? = null,
    val busy: Boolean = false,
    val err: String = "",
    val now: Long = 0L,
)

@Composable
fun AgentReplaceView(
    data: AgentReplaceData,
    onClose: () -> Unit,
    onProduct: (String) -> Unit = {},
    onPick: (String) -> Unit = {},
    onWait: (ReplaceWait) -> Unit = {},
    onStart: () -> Unit = {},
    onUndo: () -> Unit = {},
) {
    val picking = data.st == null || data.st.phase == ReplacePhase.FAILED || data.st.phase == ReplacePhase.UNDONE
    val target = data.targets.firstOrNull { it.value == data.pick }
    val to = target?.label ?: "…"
    KitOverlay(onClose) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(AgentReplaces.title(data.botName), Aioa.colors.text, 17)
            Text(AgentReplaces.SUBTITLE, Aioa.colors.textSecondary, 12)
            if (picking) {
                if (data.products.isNotEmpty()) {
                    SectionTitle(PRODUCT_PICK)
                    KitChips(data.products, { data.product == it.wire }, { it.title }, { onProduct(it.wire) })
                }
                KitRowGroup {
                    MenuRow(
                        title = "换成哪个账号",
                        value = target?.label ?: "选一个",
                        meta = "只有接了云 Agent 网关账号的 Agent 能替换",
                        enabled = !data.busy && data.targets.isNotEmpty(),
                    ) { close ->
                        data.targets.forEach { t ->
                            CheckItem(t.label, checked = data.pick == t.value, onClick = { close(); onPick(t.value) })
                        }
                    }
                }
                KitNotice(AgentReplaces.KEEP.joinToString("\n"), KitTone.Success, title = AgentReplaces.KEEP_TITLE)
                KitNotice(AgentReplaces.changes(data.from, to).joinToString("\n"), KitTone.Warning, title = AgentReplaces.CHANGE_TITLE)
                SectionTitle(AgentReplaces.RUNNING_TITLE)
                KitSegment(ReplaceWait.entries, data.wait, { it.label }, { onWait(it) })
                if (data.err.isNotEmpty()) KitNotice(data.err, KitTone.Danger)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    HxButton("替换", onClick = onStart, enabled = target != null && !data.busy)
                    HxButton("取消", onClick = onClose, variant = HxButtonVariant.Ghost)
                }
            } else {
                val st = data.st!!
                Progress(st, data.now)
                if (data.err.isNotEmpty()) KitNotice(data.err, KitTone.Danger)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    if (st.phase == ReplacePhase.GRACE) HxButton(AgentReplaces.UNDO, onClick = onUndo, variant = HxButtonVariant.Ghost, enabled = !data.busy)
                    HxButton("完成", onClick = onClose)
                }
            }
        }
    }
}

@Composable
private fun Progress(st: CtxReplace, now: Long) {
    val label = AgentReplaces.STEPS.getOrNull(st.step - 1) ?: ""
    when (st.phase) {
        ReplacePhase.GRACE -> KitNotice(AgentReplaces.graceLeft(st.deadline, now), KitTone.Primary, title = "第 ${st.step}/${AgentReplaces.STEP_COUNT} 步 $label")
        ReplacePhase.DONE -> KitNotice(st.error ?: "已替换, 旧令牌已吊销", if (st.error != null) KitTone.Warning else KitTone.Success, title = "第 ${AgentReplaces.STEP_COUNT}/${AgentReplaces.STEP_COUNT} 步 ${AgentReplaces.STEPS.last()}")
        ReplacePhase.FAILED -> KitNotice(st.error ?: "替换失败, 原来的照常", KitTone.Danger, title = "替换失败")
        ReplacePhase.UNDONE -> KitNotice("已撤回, 换回原来的账号", KitTone.Default, title = "已撤回")
        else -> KitSteps(st.step, AgentReplaces.STEP_COUNT, label = if (st.phase == ReplacePhase.HOLDING && st.wait == ReplaceWait.TURN) "$label: 新的已报到, 等它这一回合结束" else label, live = true)
    }
}
