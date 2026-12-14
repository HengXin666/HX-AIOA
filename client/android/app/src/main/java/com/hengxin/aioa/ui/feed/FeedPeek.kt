package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.kit.KitImageLoader
import com.hengxin.aioa.kit.LocalKitImages
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.ui.clipCopy
import com.hengxin.aioa.ui.cloudagent.CaMediaLoader

/**
 * 点卡片先出的过渡层 (底部弹层, 切点 ui.feed.expand 的安卓 core: 实现): 内容是 pages 的 FeedPeekBody (截图测的是同一份);
 * 这里接 App 的东西: 内置浏览器, 复制, 详情图片经 OkHttp 加载。误触下滑, 返回键, 点外面或右上 × 都关。
 */
@Composable
fun FeedPeek(it: FeedItem, marks: FeedMarkStore, focus: Pair<String, String>? = null, onClose: () -> Unit) {
    val context = LocalContext.current
    val images = remember(context) { KitImageLoader { url -> CaMediaLoader.load(context, url) } }
    val actions = remember(context, onClose) { FeedPeekActions(browse = { url -> Browser.open(context, url) }, copy = { url -> clipCopy(context, url, "已复制链接") }, close = onClose) }
    // 点开过渡层算 "打开过" (弱正例, #678), 只记第一次
    LaunchedEffect(it.key) { marks.opened(it.key) }
    Sheet(onClose) {
        CompositionLocalProvider(LocalKitImages provides images) {
            FeedPeekBody(it, marks, focus, actions, Modifier.navigationBarsPadding())
        }
    }
}
