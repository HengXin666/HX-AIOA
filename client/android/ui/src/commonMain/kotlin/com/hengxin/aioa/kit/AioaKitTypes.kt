package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

// AIOA Kit (#214) 的通用参数类型: 与插件协议无关, 主应用页面与插件渲染器都用它们; 件目录见 protocol/src/v1/ui-kit.ts

/** 语气的文字色: tone 表 (design/theme.json) 生成在 ThemeTokens.kt 的 [KitTone]。 */
@Composable
fun KitTone.color(fallback: Color = Aioa.colors.text): Color = text?.let { Aioa.colors[it] } ?: fallback

/** 语气色作小字时 (数值, 标签字): 成功 / 警告取 [AioaColors.successText] / [AioaColors.warningText] (浅色加深到 >= 4.5:1, #727), 其余同 [color]; 曲线与圆点用 [color]。 */
@Composable
fun KitTone.textColor(fallback: Color = Aioa.colors.text): Color = when (this) {
    KitTone.Success -> Aioa.colors.successText
    KitTone.Warning -> Aioa.colors.warningText
    else -> color(fallback)
}

/** 一格小事实 (标签 值), KitFacts 横排。 */
@Immutable
data class KitFact(val label: String, val value: String, val tone: KitTone = KitTone.Default)

/** 一格数字: 数字在上, 说明在下; tone 只点在圆点上。 */
@Immutable
data class KitStat(val value: String, val label: String, val tone: KitTone = KitTone.Default)

/** 行尾小标签。 */
@Immutable
// live: 圆点跳动, 表示正在进行
data class KitTag(val text: String, val tone: KitTone = KitTone.Muted, val live: Boolean = false)

/** 一个标签页。 */
@Immutable
data class KitTab(val id: String, val title: String, val badge: String? = null)

/** 一个按钮: run 执行完调 done (执行中禁用); confirm 给了先原地确认一次。 */
class KitButton(
    val label: String,
    val tone: KitTone = KitTone.Default,
    val confirm: String? = null,
    val icon: String? = null,
    val run: (done: () -> Unit) -> Unit,
)

enum class KitFieldType { Text, Number, Select, Switch, Phone, Code, TextArea }

/** 表单字段; options 是 (值, 显示名)。 */
@Immutable
data class KitField(
    val name: String,
    val label: String,
    val type: KitFieldType = KitFieldType.Text,
    val placeholder: String? = null,
    val options: List<Pair<String, String>> = emptyList(),
    val hint: String? = null,
)

/** 分组树的一组: 组头也是一行 (汇总 facts 在次行), 下面是子组与叶子 (叶子只给 key, 由 KitTree 的 leaf 画)。 */
@Immutable
data class KitNode(
    val id: String,
    val title: String,
    val facts: List<KitFact> = emptyList(),
    val tags: List<KitTag> = emptyList(),
    val children: List<KitNode> = emptyList(),
    val leaves: List<String> = emptyList(),
)

enum class KitTextSize(val sp: Int) { S(12), M(14), L(17) }
