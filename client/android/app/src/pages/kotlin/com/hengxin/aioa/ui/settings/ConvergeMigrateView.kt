package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ConvergeMigrateText
import com.hengxin.aioa.proto.MIGRATE_APPLIED
import com.hengxin.aioa.proto.MIGRATE_APPLYING
import com.hengxin.aioa.proto.MIGRATE_FAILED
import com.hengxin.aioa.proto.MigrateView
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitSteps
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text

// 我 → 维护 → 域迁成项目 (#2541, 同 Web ui/me/ConvergeMigrate.tsx): 看 dry-run 计划, 点执行才写库, 看结果, 回滚。
// 无状态画法: 取数与接口在 App 的 ConvergeMigratePage.kt, :ui 截图测试直接渲染它

private val PAD = 16.dp
private const val GROUP_SP = 13
private const val HINT_SP = 12

/** 页面要的动作; 挂起的失败就抛, 留在确认框里显示原因。 */
interface MigrateActions {
    suspend fun apply(steps: Int)
    suspend fun rollback()
    fun retry()
}

private val STEP_TONE = mapOf(ConvergeMigrateText.DONE to KitTone.Success, ConvergeMigrateText.CURRENT to KitTone.Primary, ConvergeMigrateText.TODO to KitTone.Muted, ConvergeMigrateText.ERROR to KitTone.Danger)

private fun tone(state: String) = when (state) {
    MIGRATE_APPLIED -> KitTone.Success
    MIGRATE_FAILED -> KitTone.Danger
    MIGRATE_APPLYING -> KitTone.Warning
    else -> KitTone.Muted
}

@Composable
private fun Group(title: String, footer: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.textSecondary, GROUP_SP, Modifier.padding(start = PAD), weight = FontWeight.Medium)
        content()
        footer?.let { Box(Modifier.padding(horizontal = PAD)) { Paragraph(it, c.textSecondary, HINT_SP) } }
    }
}

/** names: 项目 id → 项目名 (本机项目快照); running: 正在执行写库。 */
@Composable
fun ConvergeMigrateSections(v: MigrateView?, fail: String, names: Map<String, String>, running: Boolean, act: MigrateActions, now: Long = System.currentTimeMillis()) {
    var confirm by remember { mutableStateOf(false) }
    var undo by remember { mutableStateOf(false) }
    Point(ConvergeMigrateText.POINT) {
        Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
            when {
                v == null && fail.isNotEmpty() -> KitError(fail, title = "迁移计划没取到", onRetry = act::retry)
                v == null -> KitLoading(Modifier.padding(horizontal = PAD), rows = 4)
                else -> {
                    val last = v.runs.firstOrNull()
                    Group("进度") {
                        KitRowGroup {
                            ConvergeMigrateText.flow(last, running, v.steps).forEach { (title, sub, st) ->
                                KitRow(title, sub, subLines = 2, tags = listOf(KitTag(ConvergeMigrateText.STEP_LABEL.getValue(st), STEP_TONE.getValue(st))))
                            }
                        }
                        last?.let { Box(Modifier.padding(horizontal = PAD)) { KitSteps(it.applied, it.total, label = it.line, live = running) } }
                    }
                    Group("计划", "${v.line}。${ConvergeMigrateText.HOW}") {
                        KitRowGroup {
                            v.byDomain.forEach { d ->
                                KitRow("${d.name} → 新项目 \"${d.name}\"", "原项目 ${names[d.project] ?: d.project} · 群 ${d.chats} 个 · 提醒 ${d.notifies} · 星标 ${d.stars}")
                            }
                            v.skipped.forEach { (id, why) -> KitRow(id, why, dim = true, tags = listOf(KitTag("跳过", KitTone.Muted))) }
                        }
                        if (v.byDomain.isEmpty() && v.skipped.isEmpty()) KitQuiet("没有要迁的域", Modifier.padding(horizontal = PAD))
                        Row(Modifier.fillMaxWidth().padding(horizontal = PAD), horizontalArrangement = Arrangement.End) {
                            HxButton("执行迁移", { confirm = true }, enabled = v.steps > 0 && !running, size = HxButtonSize.Sm, icon = "folder")
                        }
                    }
                    Group("执行记录") {
                        KitRowGroup {
                            v.runs.forEach { r -> KitRow(r.line, ConvergeMigrateText.runSub(r, now), subLines = 2, tags = listOf(KitTag(ConvergeMigrateText.STATE[r.state] ?: r.state, tone(r.state)))) }
                        }
                        if (v.runs.isEmpty()) KitQuiet("还没执行过", Modifier.padding(horizontal = PAD))
                        v.undoable?.let {
                            Row(Modifier.fillMaxWidth().padding(horizontal = PAD), horizontalArrangement = Arrangement.End) {
                                HxButton("回滚", { undo = true }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "undo-2")
                            }
                        }
                    }
                    KitConfirm(
                        confirm, "迁移 ${v.counts.domains} 个域?", { act.apply(v.steps); confirm = false }, { confirm = false },
                        action = "迁移", description = "写库 ${v.steps} 步: 建 ${v.counts.projects} 个项目, 搬 ${v.counts.chats} 个群。中途失败会自动回滚, 迁完也可以在这里回滚。",
                    )
                    KitConfirm(
                        undo, "回滚 最近一次迁移?", { act.rollback(); undo = false }, { undo = false },
                        action = "回滚", description = "按记录倒着写 ${v.undoable?.undoSteps ?: 0} 步: 群搬回原域, 提醒与星标恢复, 删掉迁出来的项目; 迁完后在新项目里改的设置会丢。", danger = true,
                    )
                }
            }
        }
    }
}
