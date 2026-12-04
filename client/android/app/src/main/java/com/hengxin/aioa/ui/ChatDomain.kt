package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.DialogBackdrop
import com.hengxin.aioa.kit.page
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.enter
import com.hengxin.aioa.ui.chat.SubBar
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.bus.BusConvRow

private val NOTE_PAD = 16.dp

/** 域里面 (#135): 同样的会话行, 顶栏 "域 · n 个群 · m 条未读"; 盖住外壳, 返回回列表。 */
@Composable
internal fun DomainPage(model: ChatModel, name: String, live: (String) -> String?, close: () -> Unit, onLong: (String) -> Unit) {
    val g = model.groups
    val rows = g.rows()
    // 域这一行不算置顶的群 (它们在置顶区), 点进来仍列出全部 (#139)
    val d = ListEntry.Domain(name, domainRows(rows, g.folders.firstOrNull { it.name == name }))
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DialogBackdrop { Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            val unread = if (d.unread > 0) " · ${d.unread} 条未读" else ""
            SubBar(name, "域 · ${d.rows.size} 个群$unread", close, right = null)
            LazyColumn(Modifier.weight(1f)) {
                d.rows.forEachIndexed { i, r ->
                    item(key = r.key) {
                        BusConvRow(r, live(r.key), false, { g.openGroup(r.key) }, { onLong(r.key) }, Modifier.animateItem().enter(i))
                    }
                }
                item(key = "note") { ListNote("长按群可移出这个域; 一个群只在一个域里, 标签可以打多个。", Modifier.padding(horizontal = NOTE_PAD)) }
            }
        } }
    }
}

@Composable
internal fun listTime(ts: Long): String = listTime(LocalContext.current, ts)

/** 列表时间: 今天写时刻, 昨天写 "昨天", 更早写日期。 */
internal fun listTime(context: android.content.Context, ts: Long): String {
    return when {
        DateUtils.isToday(ts) -> DateFormat.getTimeFormat(context).format(ts)
        DateUtils.isToday(ts + DateUtils.DAY_IN_MILLIS) -> "昨天"
        else -> DateUtils.formatDateTime(context, ts, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
    }
}

/** 列表的空状态与说明文字。 */
@Composable
internal fun ListNote(text: String, modifier: Modifier = Modifier) {
    Spacer(Modifier.height(8.dp))
    Text(text, Aioa.colors.textSecondary, 13, modifier.padding(vertical = 16.dp), maxLines = 4)
}
