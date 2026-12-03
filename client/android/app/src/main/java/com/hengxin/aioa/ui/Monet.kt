package com.hengxin.aioa.ui

import android.os.Build
import android.provider.Settings
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.DynamicPalette

/** 安卓 12+ 的系统动态取色 (Monet, 跟系统壁纸走), 给琉璃的主色与第三色; 以下返回 null, 用琉璃默认色 (#256)。 */
@Composable
fun rememberMonet(): DynamicPalette? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
    val context = LocalContext.current
    // 换系统壁纸会带来配置变化, 跟着重取
    val config = LocalConfiguration.current
    return remember(config) { dynamicDarkColorScheme(context).let { DynamicPalette(it.primary, it.tertiary) } }
}

/** 系统 "减少动画": 开发者选项里动画缩放为 0 时只留淡入淡出。 */
@Composable
fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    val config = LocalConfiguration.current
    return remember(config) { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
}
