// HX-UI: 动效令牌 (弹簧)。苹果 response / bounce 换算: stiffness = (2π / response)², dampingRatio = 1 - bounce。见 docs/design/ui-spec/motion.md。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.spring

object Springs {
    /** 按下反馈 (interactiveSpring 0.15)。 */
    fun <T> press(): SpringSpec<T> = spring(dampingRatio = 0.86f, stiffness = 1755f)
    /** 小件进出, 状态切换 (snappy 0.3, bounce 0.15)。 */
    fun <T> snappy(): SpringSpec<T> = spring(dampingRatio = 0.85f, stiffness = 439f)
    /** 默认 (smooth 0.4)。 */
    fun <T> smooth(): SpringSpec<T> = spring(dampingRatio = 1f, stiffness = 247f)
    /** 页面, 弹层 (0.5)。 */
    fun <T> page(): SpringSpec<T> = spring(dampingRatio = 1f, stiffness = 158f)
    /** 有意的回弹: 发送, 计数 (0.5, bounce 0.3)。 */
    fun <T> bouncy(): SpringSpec<T> = spring(dampingRatio = 0.7f, stiffness = 158f)
    /** 大面积, 背景 (0.6)。 */
    fun <T> gentle(): SpringSpec<T> = spring(dampingRatio = 1f, stiffness = 110f)
}
