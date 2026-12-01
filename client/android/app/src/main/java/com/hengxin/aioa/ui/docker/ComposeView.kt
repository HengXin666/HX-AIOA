package com.hengxin.aioa.ui.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.term.DkComposeFile
import com.hengxin.aioa.ui.term.TermDocker

private const val YAML = "yaml"
const val NO_COMPOSE_TEXT = "这个项目的容器上没有记录配置文件 (不是用 docker compose 起的, 或 compose 版本太旧)"

/**
 * compose 配置文件 (#206, 与 Web ui/docker/ComposeView.tsx 同名同行为): 探针按项目名读这个项目容器标签里记的文件 (以安装用户的权限),
 * 只读显示 (组件库 CodeBlock, 对齐 HX-UI CodeBlock), 带路径; 读不到的用 KitNotice 写原因。
 */
@Composable
fun ComposeView(dk: TermDocker, project: String, workdir: String?, modifier: Modifier = Modifier) {
    var files by remember(project) { mutableStateOf<List<DkComposeFile>?>(null) }
    var err by remember(project) { mutableStateOf("") }
    LaunchedEffect(dk, project) {
        try {
            files = dk.compose(project)
        } catch (e: Exception) {
            err = e.message ?: "读取失败"
        }
    }
    val state = when {
        err.isNotEmpty() -> CardState.Error(err)
        files == null -> CardState.Loading
        else -> CardState.Ready
    }
    StateBody(state) { ComposeFiles(files.orEmpty(), workdir, modifier) }
}

/** 文件列表本身 (画廊与截图测试直接用)。 */
@Composable
fun ComposeFiles(files: List<DkComposeFile>, workdir: String?, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (files.isEmpty()) return@Column KitQuiet(NO_COMPOSE_TEXT, icon = "file")
        workdir?.let { Paragraph("工作目录 $it", c.textSecondary, 12) }
        files.forEach { f ->
            val text = f.text
            if (text != null) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Paragraph(f.path, c.textSecondary, 12)
                    CodeBlock(text, title = f.path.substringAfterLast('/'), language = YAML)
                }
            } else {
                KitNotice(f.err ?: "读不到", KitTone.Warning, title = f.path)
            }
        }
    }
}
