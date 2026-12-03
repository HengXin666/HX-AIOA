package com.hengxin.aioa.ui

import android.os.Build
import android.provider.Settings
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.DynamicPalette
import com.hengxin.aioa.kit.LiuliPalette
import com.hengxin.aioa.kit.Wallpaper
import com.hengxin.aioa.kit.animateLiuli
import com.hengxin.aioa.kit.liuliPalette
import com.hengxin.aioa.kit.liuliSource
import com.hengxin.aioa.ui.cloudagent.AvatarImage
import com.hengxin.aioa.ui.cloudagent.avatarIndex
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** 安卓 12+ 的系统动态取色 (Monet, 跟系统壁纸走), 给琉璃的主色与第三色; 以下返回 null, 用琉璃默认色 (#256)。 */
@Composable
fun rememberMonet(): DynamicPalette? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
    val context = LocalContext.current
    // 换系统壁纸会带来配置变化, 跟着重取
    val config = LocalConfiguration.current
    return remember(config) { dynamicDarkColorScheme(context).let { DynamicPalette(it.primary, it.tertiary) } }
}

/** 琉璃壁纸取色 (#256): 壁纸缩到 64x64 取源色, 经 MCU 派生整套颜色; 没有壁纸返回 null (退回系统取色)。换壁纸时 500ms 过渡。 */
@Composable
fun rememberLiuli(wall: Wallpaper?): LiuliPalette? {
    val img = wall?.image
    val p by produceState<LiuliPalette?>(null, img) { value = img?.let { withContext(Dispatchers.Default) { liuliPalette(liuliSource(it)) } } }
    return animateLiuli(p)
}

/** 吉祥物头像 (看板娘, 按 key 固定一张), 给 kit 的 LocalMascot。 */
val Mascot: @Composable (String, Dp) -> Unit = { key, size -> AvatarImage(avatarIndex(key), size) }

/** 系统 "减少动画": 开发者选项里动画缩放为 0 时只留淡入淡出。 */
@Composable
fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    val config = LocalConfiguration.current
    return remember(config) { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
}
