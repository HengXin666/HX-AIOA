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
import com.hengxin.aioa.proto.Quant
import com.hengxin.aioa.proto.ReceiptStats
import com.hengxin.aioa.proto.ReceiptStatsData
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CardState
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitTable
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.StateBody
import com.hengxin.hxui.Text

// 云 Agent 页的回执监听浮层画法 (#1222, 同 Web ReceiptStatsDialog): 无状态, 只把结果画成表; 读在 App 的 ReceiptStatsSheet.kt; :ui 截图测试也编这个文件

/** data 为 null 且 fail 空是在读。 */
data class ReceiptStatsUi(val data: ReceiptStatsData?, val fail: String = "")

@Composable
fun ReceiptStatsBody(v: ReceiptStatsUi, onRefresh: () -> Unit = {}) {
    val c = Aioa.colors
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(top = 14.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(ReceiptStats.TITLE, c.text, 16, weight = FontWeight.SemiBold)
                v.data?.let { Text(Quant.description(DispatchStats.asOf(it.now), it.quant), c.textSecondary, 12) }
            }
            HxButton("刷新", onRefresh, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "refresh-cw")
        }
        val d = v.data
        when {
            d == null && v.fail.isNotEmpty() -> StateBody(CardState.Error("回执监听取不到: ${v.fail}")) { onRefresh() }
            d == null -> KitLoading(rows = 4)
            d.agents.isEmpty() -> KitQuiet(ReceiptStats.emptyText(d))
            else -> {
                // 说明与合计行是次要文字不是空态 (Web 借 KitQuiet 的灰字; 安卓 KitQuiet 带空态图标, 用 Paragraph 画灰字)
                Paragraph(ReceiptStats.NOTE, c.textSecondary, 12)
                KitTable(ReceiptStats.HEADERS, ReceiptStats.rows(d))
                Paragraph(ReceiptStats.totalText(d), c.textSecondary, 13)
            }
        }
    }
}
