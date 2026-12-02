package com.hengxin.aioa.ui.docker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTable
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.term.DkAction
import com.hengxin.aioa.ui.term.DkContainer
import com.hengxin.aioa.ui.term.DkInspect
import com.hengxin.aioa.ui.term.TermDocker
import com.hengxin.aioa.ui.term.portText

private val LABEL_WIDTH = 72.dp
private val ROW_PAD = 16.dp
private val HAIRLINE = 0.5.dp
private const val MASK = "••••••"
private const val ID_SHOWN = 12

/** 详情的分页 (与 Web DockerDetail 的标签页同 id)。 */
enum class DkTab(val id: String, val title: String) { INFO("info", "概览"), PORTS("ports", "端口"), MOUNTS("mounts", "挂载"), ENV("env", "环境变量"), LOGS("logs", "日志"), COMPOSE("compose", "Compose") }

/**
 * 容器详情 (#206, 与 Web ui/docker/DockerDetail.tsx 同名同行为): 状态与操作 (进入终端, 启动 / 重启 / 停止, 都先确认),
 * 下面 KitTabs 分页: 概览, 端口, 挂载, 环境变量 (值默认遮住), 日志 (跟随视图), Compose 文件。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DockerDetail(dk: TermDocker, ct: DkContainer, live: Boolean, onExec: () -> Unit, onChanged: () -> Unit, modifier: Modifier = Modifier) {
    var info by remember(ct.id) { mutableStateOf<DkInspect?>(null) }
    var ask by remember { mutableStateOf<DkAction?>(null) }
    var tab by rememberSaveable { mutableStateOf(DkTab.INFO.id) }
    LaunchedEffect(ct.id, ct.state, live) { if (live) info = runCatching { dk.inspect(ct.id) }.getOrNull() }
    val up = ct.state == RUNNING
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SoftTag(stateText(ct.state), stateTone(ct.state))
            Text(ct.status, Aioa.colors.textSecondary, 12)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("进入终端", onExec, size = HxButtonSize.Sm, icon = "square-terminal", enabled = live && up)
            if (up) {
                HxButton(DkAction.RESTART.label, { ask = DkAction.RESTART }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "rotate-cw", enabled = live)
                HxButton(DkAction.STOP.label, { ask = DkAction.STOP }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "square", enabled = live)
            } else {
                HxButton(DkAction.START.label, { ask = DkAction.START }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "play", enabled = live)
            }
        }
        val tabs = DkTab.entries.filter { it != DkTab.COMPOSE || ct.project != null }.map { t ->
            val n = when (t) {
                DkTab.PORTS -> ct.ports.size
                DkTab.MOUNTS -> ct.mounts.size
                DkTab.ENV -> info?.env?.size ?: 0
                else -> 0
            }
            KitTab(t.id, t.title, n.takeIf { it > 0 }?.toString())
        }
        KitTabs(tabs, tab, { tab = it }) { id ->
            when (id) {
                DkTab.INFO.id -> Overview(ct, info)
                DkTab.PORTS.id -> if (ct.ports.isEmpty()) KitQuiet("没有端口") else KitTable(listOf("主机端口", "容器端口", "写法"), ct.ports.map { listOf(it.pub?.toString() ?: NONE, "${it.priv}/${it.type}", portText(it)) })
                DkTab.MOUNTS.id -> if (ct.mounts.isEmpty()) KitQuiet("没有挂载") else KitTable(listOf("类型", "主机路径 / 卷", "容器内路径", "读写"), ct.mounts.map { listOf(it.type, it.src.ifEmpty { NONE }, it.dst, if (it.rw) "读写" else "只读") })
                DkTab.ENV.id -> Env(info?.env)
                DkTab.LOGS.id -> if (live) DockerLogs(dk, ct) else KitQuiet("连上后显示日志")
                DkTab.COMPOSE.id -> ct.project?.let { ComposeView(dk, it, ct.workdir) }
            }
        }
    }
    val pending = ask
    ConfirmDialog(
        open = pending != null,
        title = pending?.let { "${it.label} ${ct.name}?" }.orEmpty(),
        description = if (pending == DkAction.START) START_HINT else STOP_HINT,
        confirmLabel = pending?.label.orEmpty(),
        tone = if (pending == DkAction.START) ConfirmTone.Default else ConfirmTone.Destructive,
        onConfirm = {
            try {
                pending?.let { dk.action(ct.id, it) }
            } finally {
                onChanged()
            }
        },
        onDismiss = { ask = null },
    )
}

/** 概览: 一张分组卡片, 每项一行 (左说明右值), 行间细线从文字处起。 */
@Composable
private fun Overview(ct: DkContainer, info: DkInspect?) {
    val facts = buildList {
        add("镜像" to ct.image)
        add("容器" to "${ct.name} (${ct.id.take(ID_SHOWN)})")
        ct.cmd?.let { add("命令" to it) }
        info?.started?.let { add("启动于" to it.replace('T', ' ').substringBefore('.').removeSuffix("Z")) }
        info?.restart?.let { add("重启策略" to it) }
        info?.health?.let { add("健康检查" to it) }
        info?.networks?.takeIf { it.isNotEmpty() }?.let { n -> add("网络" to n.joinToString("\n") { (name, ip) -> if (ip != null) "$name ($ip)" else name }) }
        ct.project?.let { add("Compose" to listOfNotNull(it, ct.service).joinToString(" / ")) }
    }
    ListGroup { facts.forEachIndexed { i, (k, v) -> Fact(k, v, i > 0) } }
}

// 值默认遮住 (常有密钥), 打开开关才显示
@Composable
private fun Env(env: List<String>?) {
    var show by remember { mutableStateOf(false) }
    when {
        env == null -> KitQuiet("读取中")
        env.isEmpty() -> KitQuiet("没有环境变量")
        else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ListGroup { HomeRow("显示值", "值常含密钥, 默认遮住", end = { FlatSwitch(show, onChange = { show = it }) }) }
            KitTable(listOf("变量", "值"), env.map { e -> listOf(e.substringBefore('='), if (show) e.substringAfter('=', "") else MASK) })
        }
    }
}

/** 一项: 左边小字说明, 右边值 (可多行); 组内左右 16, 行间细线。 */
@Composable
private fun Fact(label: String, value: String, divider: Boolean) {
    val c = Aioa.colors
    if (divider) Box(Modifier.padding(start = ROW_PAD).fillMaxWidth().height(HAIRLINE).background(c.border))
    Row(Modifier.fillMaxWidth().padding(horizontal = ROW_PAD, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, c.textSecondary, 13, Modifier.width(LABEL_WIDTH))
        Paragraph(value, c.text, 13, modifier = Modifier.weight(1f))
    }
}
