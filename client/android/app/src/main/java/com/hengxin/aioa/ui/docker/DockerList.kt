package com.hengxin.aioa.ui.docker

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BigReadout
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.ui.term.DkContainer

// 收起时右侧最多列几个对外端口 (与 Web PORTS_SHOWN 同值)
private const val PORTS_SHOWN = 2
// 刻度条格数: 容器少时每个容器几格, 最多 48 格
private const val MAX_TICKS = 48
private const val TICKS_PER = 4

/**
 * Docker 页的容器列表 (#206, 与 Web ui/docker/DockerList.tsx 同名同排法; 布局 v2 活动卡 + MetaRow): 按 compose 项目分组,
 * 顶上活动卡 (运行数大读数, 运行 / 停止分色的刻度条, 读数行); 组头是小标题 (项目名, 容器数), 组内第一行是 "运行数 / 总数" 与工作目录,
 * 行是 MetaRow (服务名, 镜像与对外端口, 右侧状态); 独立容器一组在最后。
 */
@Composable
fun DockerList(list: List<DkContainer>, onOpen: (DkContainer) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val groups = groupByProject(list)
    Column(modifier.fillMaxWidth()) {
        val up = list.count { it.state == RUNNING }
        val total = list.size.coerceAtLeast(1).toFloat()
        val parts = listOf(TickPart(up / total, c.success, "运行中"), TickPart((list.size - up) / total, c.textSecondary, "已停止"))
        Card {
            BigReadout("容器", "$up", unit = "/ ${list.size} 运行中", note = if (up == list.size) "全部在跑" else "${list.size - up} 个停着")
            TickMeter(parts, ticks = (list.size * TICKS_PER).coerceIn(TICKS_PER, MAX_TICKS))
            TickLegend(parts)
            Readouts(
                listOf(
                    Readout("Compose 项目", "${groups.count { it.project.isNotEmpty() }}"),
                    Readout(NO_PROJECT_TEXT, "${groups.firstOrNull { it.project.isEmpty() }?.list?.size ?: 0}"),
                    Readout("对外端口", "${list.sumOf { ct -> ct.ports.mapNotNull { it.pub }.distinct().size }}"),
                ),
                Modifier.padding(top = 8.dp),
            )
        }
        groups.forEach { g ->
            SectionTitle(g.project.ifEmpty { NO_PROJECT_TEXT }, count = g.list.size)
            MetaGroup {
                // 组头一行: 运行数 / 总数 与工作目录, 和下面的容器行同一套左缘
                val all = g.running == g.list.size
                MetaRow(
                    "${g.running} / ${g.list.size} 运行中", g.workdir.orEmpty(),
                    status = if (all) "全部运行" else if (g.running == 0) "全部停止" else "部分运行",
                    statusColor = if (g.running > 0) c.success else c.textSecondary,
                    lead = { GlassGlyph("layers") },
                )
                g.list.forEach { ct ->
                    val ports = ct.ports.mapNotNull { it.pub }.distinct().take(PORTS_SHOWN).joinToString(" ") { ":$it" }
                    MetaRow(
                        ct.service ?: ct.name, listOf(ct.image, ports).filter { it.isNotEmpty() }.joinToString(" · "),
                        status = stateText(ct.state), statusColor = stateTone(ct.state),
                        lead = { GlassGlyph("container", stateTone(ct.state)) }, end = { MetaChevron() }, onClick = { onOpen(ct) },
                    )
                }
            }
        }
    }
}
