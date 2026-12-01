package com.hengxin.aioa.ui.docker

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.ui.term.DkContainer

// Docker 页 (#206) 的文案与判断: 与 Web client/web/src/term/docker.ts 同名同值
const val RUNNING = "running"
const val NO_PROJECT_TEXT = "独立容器"
const val STOP_HINT = "容器里正在跑的进程会被结束; 设了重启策略的容器停止后可能会被 Docker 拉起。"
const val START_HINT = "按容器原来的配置启动。"
const val NONE = "无"
private val STATE_TEXT = mapOf("running" to "运行中", "exited" to "已停止", "paused" to "已暂停", "restarting" to "重启中", "created" to "已创建", "dead" to "已失效", "removing" to "删除中")

fun stateText(state: String) = STATE_TEXT[state] ?: state

@Composable
fun stateTone(state: String): Color {
    val c = Aioa.colors
    return when (state) {
        RUNNING -> c.success
        "restarting", "paused" -> c.warning
        "dead" -> c.danger
        else -> c.textSecondary
    }
}

/** 一个 compose 项目 (project 为空是独立容器): 工作目录, 配置文件, 运行数, 容器 (按服务名排)。 */
data class DkGroup(val project: String, val workdir: String?, val files: List<String>, val running: Int, val list: List<DkContainer>)

/** 按 compose 项目分组: 有项目的按名字排在前, 独立容器一组在最后 (与 Web groupByProject 一致)。 */
fun groupByProject(cs: List<DkContainer>): List<DkGroup> =
    cs.groupBy { it.project.orEmpty() }.map { (p, list) ->
        DkGroup(p, list.firstNotNullOfOrNull { it.workdir }, list.flatMap { it.configFiles }.distinct(), list.count { it.state == RUNNING }, list.sortedBy { it.service ?: it.name })
    }.sortedWith(compareBy<DkGroup> { it.project.isEmpty() }.thenBy { it.project })
