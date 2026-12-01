package com.hengxin.aioa.ui.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.term.DkContainer

// 收起时右侧最多列几个对外端口 (与 Web PORTS_SHOWN 同值)
private const val PORTS_SHOWN = 2

/**
 * Docker 页的容器列表 (#206, 与 Web ui/docker/DockerList.tsx 同名同排法): 按 compose 项目分组,
 * 组头是小标题 (项目名, 容器数) + 一行 "运行数 / 总数 运行中 · 工作目录", 行是 HomeRow (服务名, 镜像, 对外端口, 状态); 独立容器一组在最后。
 */
@Composable
fun DockerList(list: List<DkContainer>, onOpen: (DkContainer) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        groupByProject(list).forEach { g ->
            SectionTitle(g.project.ifEmpty { NO_PROJECT_TEXT }, count = g.list.size)
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SoftTag("${g.running} / ${g.list.size} 运行中", if (g.running > 0) c.success else c.textSecondary)
                g.workdir?.let { Text(it, c.textSecondary, 12, Modifier.weight(1f)) }
            }
            ListGroup {
                g.list.forEachIndexed { i, ct ->
                    HomeRow(
                        title = ct.service ?: ct.name,
                        sub = ct.image,
                        trail = ct.ports.mapNotNull { it.pub }.distinct().take(PORTS_SHOWN).joinToString(" ") { ":$it" },
                        divider = i > 0,
                        end = { SoftTag(stateText(ct.state), stateTone(ct.state)) },
                        onClick = { onOpen(ct) },
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}
