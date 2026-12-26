package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.DispatchStats
import com.hengxin.aioa.proto.RoomDispatchStats
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CardState
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitTable
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.Text

// 云 Agent 页的调度统计浮层画法 (#1159, 同 Web DispatchStatsDialog): 无状态; 读与在跑的本地刷新在 App 的 DispatchStatsSheet.kt; :ui 截图测试也编这个文件

/** data 为 null 且 fail 空是在读; busy 是打开后收到过推送的群的本地在跑数。 */
data class DispatchStatsUi(val data: RoomDispatchStats?, val fail: String = "", val busy: Map<String, Int> = emptyMap())

@Composable
fun DispatchStatsBody(v: DispatchStatsUi, onRefresh: () -> Unit = {}) {
    val c = Aioa.colors
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(top = 14.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(DispatchStats.TITLE, c.text, 16, weight = FontWeight.SemiBold)
                v.data?.let { Text(DispatchStats.description(it), c.textSecondary, 12) }
            }
            HxButton("刷新", onRefresh, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "refresh-cw")
        }
        val d = v.data
        when {
            d == null && v.fail.isNotEmpty() -> StateBody(CardState.Error("调度统计取不到: ${v.fail}")) { onRefresh() }
            d == null -> KitLoading(rows = 4)
            d.rooms.isEmpty() -> KitQuiet(DispatchStats.EMPTY)
            else -> KitTable(DispatchStats.HEADERS, DispatchStats.rows(d, v.busy))
        }
    }
}
