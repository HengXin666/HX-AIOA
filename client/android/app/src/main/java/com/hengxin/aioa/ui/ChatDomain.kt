package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Text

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
