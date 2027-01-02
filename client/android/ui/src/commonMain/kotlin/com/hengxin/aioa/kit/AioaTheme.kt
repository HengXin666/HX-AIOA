package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

/** AIOA 的主题入口: HX-UI-KT 的 [HxTheme] 换上 AIOA 皮肤 ([AioaSkin], design/theme.json 生成), 库本身只认 HX-UI; 聊天样式为静时页底换成静页底 ([StillPage], #2578)。 */
@Composable
fun AioaTheme(appearance: Appearance, content: @Composable () -> Unit) = HxTheme(appearance, overrides = AioaSkin) {
    if (appearance.chat == ChatLook.Still) StillPage(content) else content()
}

/** AIOA 的默认圆角 (#533, 同 Web HX-UI --radius): App 没改过外观时用它; 库 [Appearance] 的默认 (DEFAULT_RADIUS) 不是 AIOA 的, 截图与画廊照 App 要写 radius = AIOA_RADIUS。 */
val AIOA_RADIUS: Dp = APPEARANCE_RADIUS_DEFAULT.dp

/** 由外观算 AIOA 皮肤下的令牌, 给不在 Compose 里取令牌的地方 (单测, 固定深色的侧栏)。 */
fun aioaTokensOf(a: Appearance): AioaTokens = tokensOf(a, AioaSkin)

/** 主题插件契约 1.1 的名字经 [paletteTokens] 展开 (同 Web), 认不出的名字丢掉; 两份都空时没有覆盖。 */
fun ThemeOverride.Companion.of(light: Map<String, Color>, dark: Map<String, Color>): ThemeOverride? {
    val l = paletteTokens(light)
    val d = paletteTokens(dark)
    return if (l.isEmpty() && d.isEmpty()) null else ThemeOverride(l, d)
}

/** 同协议 paletteTokens: 先展开契约 1.0 的旧名 ([THEME_LEGACY]), 再放语义令牌名 (两种都写时语义名为准)。 */
fun paletteTokens(p: Map<String, Color>): Map<ThemeToken, Color> {
    val semantic = ThemeToken.entries.associateBy { it.key }
    val legacy = p.filterKeys { it !in semantic }.flatMap { (name, c) -> THEME_LEGACY[name].orEmpty().map { it to c } }
    return legacy.toMap() + p.mapNotNull { (name, c) -> semantic[name]?.let { it to c } }
}
