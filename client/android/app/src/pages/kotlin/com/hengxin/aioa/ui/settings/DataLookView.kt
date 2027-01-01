// 外观 → 数据图表 (#2478): HX-UI-KT 的 HxLook 设置段, 预览卡画在数据面同一层静皮里
package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.StillData
import com.hengxin.hxui.HxLook
import com.hengxin.hxui.HxLookScope
import com.hengxin.hxui.HxLookSettings
import com.hengxin.hxui.Point
import com.hengxin.hxui.StatTrendCard

object DataLooks {
    /** 切点: 外观页的数据图表段; core: 是下面的 [DataLookView]。 */
    const val POINT = "ui.settings.data-look"
    const val TITLE = "数据图表"
    const val NOTE = "资源站, 主机详情, CF 额度与铃铛数据里的走势卡; 字体也管全 App 的西文与数字。只改本机。"

    // 预览用的一小时 CPU (同库里设置页的样例形状), 只画不读
    internal val SAMPLE = listOf(22f, 24f, 21f, 19f, 23f, 27f, 25f, 20f, 18f, 21f, 26f, 29f, 24f, 22f, 20f, 23f, 28f, 31f, 27f, 24f, 22f, 25f, 30f, 36.4f)

    /** 存的一行串: 选回库默认就不存 (null)。 */
    fun keyOf(look: HxLook): String? = look.encode().takeIf { look != HxLook() }
}

/** 外观 → 数据图表: 五行设置 (字体 / 线条风格 / 线条颜色 / 数字卡布局 / 显示坐标轴), 下面一张按当前选择画的走势卡, 和数据页一样是静皮。 */
@Composable
fun DataLookView(look: HxLook, onChange: (HxLook) -> Unit, modifier: Modifier = Modifier) = Point(DataLooks.POINT) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        HxLookSettings(look, onChange, preview = false)
        StillData {
            HxLookScope(look) {
                StatTrendCard(
                    DataLooks.SAMPLE, "36.4", label = "CPU", unit = "%", caption = "4 核 · 负载 1.42",
                    axis = listOf("1 小时前", "30 分", "现在"), range = "近 1 小时",
                )
            }
        }
    }
}
