package com.hengxin.aioa.ui.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.StatTile
import com.hengxin.aioa.ui.term.DkContainer

// 收起时右侧最多列几个对外端口 (与 Web PORTS_SHOWN 同值)
private const val PORTS_SHOWN = 2

/**
 * Docker 页的容器列表 (#206, 与 Web ui/docker/DockerList.tsx 同名同排法): 按 compose 项目分组,
 * 顶上三格概况; 组头是小标题 (项目名, 容器数), 组内第一行是 "运行数 / 总数" 与工作目录, 行是 HomeRow (服务名, 镜像, 对外端口, 状态); 独立容器一组在最后。
 */
@Composable
fun DockerList(list: List<DkContainer>, onOpen: (DkContainer) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val groups = groupByProject(list)
    Column(modifier.fillMaxWidth()) {
        // 概况三格 (#230): 运行中 / 总数, 已停止, compose 项目数; 数值给 已用/总量 的写法
        val up = list.count { it.state == RUNNING }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatTile("play", "$up / ${list.size}", "运行中", Modifier.weight(1f), dot = if (up > 0) c.success else null)
            StatTile("square", "${list.size - up}", "已停止", Modifier.weight(1f))
            StatTile("layers", "${groups.count { it.project.isNotEmpty() }}", "Compose 项目", Modifier.weight(1f))
        }
        groups.forEach { g ->
            SectionTitle(g.project.ifEmpty { NO_PROJECT_TEXT }, count = g.list.size)
            ListGroup {
                // 组头一行: 运行数 / 总数 与工作目录, 和下面的容器行同一套左缘
                HomeRow("${g.running} / ${g.list.size} 运行中", g.workdir.orEmpty(), end = { SoftTag(if (g.running == g.list.size) "全部运行" else if (g.running == 0) "全部停止" else "部分运行", if (g.running > 0) c.success else c.textSecondary) })
                g.list.forEach { ct ->
                    HomeRow(
                        title = ct.service ?: ct.name,
                        sub = ct.image,
                        trail = ct.ports.mapNotNull { it.pub }.distinct().take(PORTS_SHOWN).joinToString(" ") { ":$it" },
                        divider = true,
                        end = { SoftTag(stateText(ct.state), stateTone(ct.state)) },
                        onClick = { onOpen(ct) },
                    )
                }
            }
        }
    }
}
