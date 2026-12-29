package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.CaRawLog
import com.hengxin.aioa.proto.CaRawLogs
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitCopy
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Text
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 云 Agent 对话 ⋯ → 原始记录 的抽屉画法 (#2120 三, 同 Web RawLog.tsx): 无状态; 读在 App 的 CaRawSheet.kt; :ui 截图测试也编这个文件

/** log 为 null 且 fail 空是在读; busy 是正在取更早一页。 */
data class CaRawUi(val log: CaRawLog?, val fail: String = "", val busy: Boolean = false)

private val TIME = SimpleDateFormat("MM/dd HH:mm:ss", Locale.CHINA)

@Composable
fun CaRawBody(v: CaRawUi, raw: Boolean, onSide: (Boolean) -> Unit, onMore: () -> Unit, onRetry: () -> Unit) {
    val c = Aioa.colors
    val log = v.log
    val showRaw = raw && log?.hasRaw == true
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(top = 14.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(CaRawLogs.TITLE, c.text, 16, weight = FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.CenterVertically) {
            KitSegment(CaRawLogs.SIDES, if (showRaw) CaRawLogs.SIDE_RAW else CaRawLogs.SIDE_PARSED, { it }, { onSide(it == CaRawLogs.SIDE_RAW) })
            Spacer(Modifier.weight(1f))
            KitCopy(log?.let { CaRawLogs.all(it, showRaw) }.orEmpty(), label = CaRawLogs.COPY_ALL, enabled = !log?.rows.isNullOrEmpty())
        }
        if (log != null && !log.hasRaw) KitNotice(CaRawLogs.NO_RAW, KitTone.Muted)
        when {
            log == null && v.fail.isNotEmpty() -> KitError(v.fail, title = CaRawLogs.FAIL, onRetry = onRetry)
            log == null -> KitLoading(rows = 4)
            log.rows.isEmpty() -> KitQuiet(CaRawLogs.EMPTY)
            else -> {
                if (log.more) HxButton(CaRawLogs.MORE, onMore, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, enabled = !v.busy)
                log.rows.forEach { r ->
                    Text(CaRawLogs.meta(r, TIME.format(Date(r.at))), c.textSecondary, 12)
                    KitCopy(CaRawLogs.text(r, showRaw), field = true, multiline = true)
                }
            }
        }
    }
}
