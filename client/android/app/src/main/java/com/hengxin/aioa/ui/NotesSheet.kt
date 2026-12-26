package com.hengxin.aioa.ui

import com.hengxin.hxui.Sheet
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.PillButton
import com.hengxin.aioa.kit.NoteItem
import com.hengxin.aioa.kit.RELEASE_NOTES_TITLE
import com.hengxin.aioa.kit.ReleaseNotesView
import com.hengxin.aioa.ui.updates.releaseKindTag
import com.hengxin.aioa.update.ReleaseNote
import com.hengxin.hxui.Point

// 新版公告的一版是插件与内部源码都能包皮的部位 (#578)
const val POINT_UPDATE_NOTES = "ui.update.notes"
private const val READY_TITLE = "新版本已就绪"

private fun ReleaseNote.items() = lines.map { NoteItem(it.text, it.kind?.let(::releaseKindTag)) }

/** 更新公告底部抽屉: 新版本首次启动弹一次, 大标题只在第一版; 全部版本在 我 → 更新 → 更新动态 (#1150)。 */
@Composable
fun NotesSheet(notes: List<ReleaseNote>, onClose: () -> Unit) {
    Sheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (notes.isEmpty()) ReleaseNotesView("暂无公告, 检查更新后会出现在这里", emptyList())
            notes.forEachIndexed { i, n -> Point(POINT_UPDATE_NOTES) { ReleaseNotesView(n.versionName, n.items(), title = if (i == 0) RELEASE_NOTES_TITLE else null) } }
            Box(Modifier.padding(start = 20.dp, bottom = 24.dp)) { PillButton("知道了", ButtonStyle.Primary, onClick = onClose) }
        }
    }
}

/** 自动下载好新版本后的提示: 安装或稍后 (本次打开不再弹)。 */
@Composable
fun ReadySheet(note: ReleaseNote, onInstall: () -> Unit, onLater: () -> Unit) {
    Sheet(onLater) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Point(POINT_UPDATE_NOTES) { ReleaseNotesView(note.versionName, note.items(), title = READY_TITLE) }
            Row(Modifier.padding(start = 20.dp, bottom = 24.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PillButton("安装", ButtonStyle.Primary, onClick = onInstall)
                PillButton("稍后", ButtonStyle.Plain, onClick = onLater)
            }
        }
    }
}
