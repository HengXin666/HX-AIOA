package com.hengxin.aioa.ui.term

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.Text
import kotlinx.coroutines.launch

private const val RUNNING = "running"
private const val NO_PROJECT_TEXT = "独立容器"
private const val NONE = "无"
// 收起时右侧最多列几个对外端口
private const val PORTS_SHOWN = 2
private val LABEL_WIDTH = 36.dp
private val STATE_TEXT = mapOf("running" to "运行中", "exited" to "已停止", "paused" to "已暂停", "restarting" to "重启中", "created" to "已创建", "dead" to "已失效", "removing" to "删除中")
private const val STOP_HINT = "容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。"

@Composable
private fun stateTone(state: String): Color {
    val c = Aioa.colors
    return when (state) {
        RUNNING -> c.success
        "restarting", "paused" -> c.warning
        "dead" -> c.danger
        else -> c.textSecondary
    }
}

/**
 * Docker 面板 (#206, 与 Web ui/term/DockerPanel.tsx 同名同行为): 按 compose 项目分组列容器, 点开看镜像, 状态, 端口, 挂载, 命令,
 * 日志 (onLogs 由窗口打开跟随视图), 进入 (onExec 在当前终端标签里跑 docker exec -it), 启动 / 重启 / 停止 (重启与停止先确认)。
 * 能力与鉴权跟着这个终端会话: 会话没接上时只显示提示。只用组件库 (#214)。
 */
@Composable
fun DockerPanel(dk: TermDocker, live: Boolean, onExec: (DkContainer) -> Unit, onLogs: (DkContainer) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<DkList?>(null) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    // 最近一次操作的结果: 成功绿字, 失败红字 (不盖掉列表)
    var note by remember { mutableStateOf("") }
    var noteBad by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf(setOf<String>()) }
    var ask by remember { mutableStateOf<Pair<DkContainer, DkAction>?>(null) }

    fun load() {
        scope.launch {
            busy = true
            try {
                data = dk.list()
                err = ""
            } catch (e: Exception) {
                err = e.message ?: "读取失败"
            } finally {
                busy = false
            }
        }
    }
    suspend fun act(ct: DkContainer, a: DkAction) {
        try {
            dk.action(ct.id, a)
            note = "${ct.name} 已${a.label}"
            noteBad = false
        } finally {
            load()
        }
    }
    // 启动不用确认; 结果写在面板顶部
    fun start(ct: DkContainer) {
        scope.launch { runCatching { act(ct, DkAction.START) }.onFailure { note = it.message ?: "操作失败"; noteBad = true } }
    }
    LaunchedEffect(live) { if (live) load() }

    val list = data?.containers.orEmpty()
    val running = list.count { it.state == RUNNING }
    Column(modifier) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(if (data?.available == true) "$running / ${list.size} 运行中" else "Docker", c.textSecondary, 12, Modifier.weight(1f))
            HxButton(icon = "refresh-cw", onClick = { load() }, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, enabled = live && !busy)
        }
        if (note.isNotEmpty()) Text(note, if (noteBad) c.danger else c.success, 12, Modifier.padding(horizontal = 12.dp))
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp)) {
            val state = when {
                err.isNotEmpty() -> CardState.Error(err)
                data == null && !live -> CardState.Empty
                data == null -> CardState.Loading
                data?.available == false -> CardState.Empty
                list.isEmpty() -> CardState.Empty
                else -> CardState.Ready
            }
            val empty = when {
                data == null -> "等终端连上后显示容器"
                data?.available == false -> data?.err ?: "这台主机没有 Docker"
                else -> "没有容器"
            }
            StateBody(state, emptyText = empty, onRetry = if (live) ({ load() }) else null) {
                list.groupBy { it.project }.forEach { (project, group) ->
                    HomeSection(project ?: NO_PROJECT_TEXT, count = group.size) {
                        group.forEachIndexed { i, ct ->
                            val expanded = ct.id in open
                            HomeRow(
                                title = ct.service ?: ct.name,
                                sub = ct.image,
                                trail = ct.ports.mapNotNull { it.pub }.distinct().take(PORTS_SHOWN).joinToString(" ") { ":$it" },
                                divider = i > 0,
                                end = { SoftTag(STATE_TEXT[ct.state] ?: ct.state, stateTone(ct.state)) },
                                onClick = { open = if (expanded) open - ct.id else open + ct.id },
                                extra = if (!expanded) null else {
                                    { Detail(ct, live, { onLogs(ct) }, { onExec(ct) }) { a -> if (a == DkAction.START) start(ct) else ask = ct to a } }
                                },
                            )
                        }
                    }
                }
            }
        }
    }
    val pending = ask
    ConfirmDialog(
        open = pending != null,
        title = pending?.let { "${it.second.label} ${it.first.name}?" }.orEmpty(),
        description = STOP_HINT,
        confirmLabel = pending?.second?.label.orEmpty(),
        tone = ConfirmTone.Destructive,
        onConfirm = { pending?.let { (ct, a) -> act(ct, a) } },
        onDismiss = { ask = null },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Detail(ct: DkContainer, live: Boolean, onLogs: () -> Unit, onExec: () -> Unit, onAct: (DkAction) -> Unit) {
    val up = ct.state == RUNNING
    Column(Modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Fact("容器", ct.name)
        Fact("状态", ct.status)
        Fact("端口", ct.ports.joinToString("\n", transform = ::portText).ifEmpty { NONE })
        Fact("挂载", ct.mounts.joinToString("\n") { m -> "${m.src.ifEmpty { m.type }} → ${m.dst}${if (m.rw) "" else " (只读)"}" }.ifEmpty { NONE })
        ct.cmd?.let { Fact("命令", it) }
        FlowRow(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            HxButton("日志", onLogs, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "scroll-text", enabled = live)
            HxButton("进入", onExec, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "square-terminal", enabled = live && up)
            if (up) {
                HxButton(DkAction.RESTART.label, { onAct(DkAction.RESTART) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "rotate-cw", enabled = live)
                HxButton(DkAction.STOP.label, { onAct(DkAction.STOP) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "square", enabled = live)
            } else {
                HxButton(DkAction.START.label, { onAct(DkAction.START) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Xs, icon = "play", enabled = live)
            }
        }
    }
}

/** 一项: 左边小字说明, 右边值 (可多行, 与 Web 详情的 dl 同一排法)。 */
@Composable
private fun Fact(label: String, value: String) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, c.textSecondary, 12, Modifier.width(LABEL_WIDTH))
        Paragraph(value, c.text, 12, modifier = Modifier.weight(1f))
    }
}
