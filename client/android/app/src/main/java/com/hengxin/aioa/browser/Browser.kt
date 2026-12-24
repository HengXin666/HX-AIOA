package com.hengxin.aioa.browser

import com.hengxin.hxui.kitToast
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.UriHandler
import com.hengxin.aioa.proto.LinkRoute

// App 内所有链接的统一入口 (切点 ui.link.open 的 core: 实现, #1211): 网页 (含没写协议的 github.com/...) 进内置浏览器,
// mailto / tel 这类交给系统; 去向只由 LinkRoute 判定, 别处不要自己发 ACTION_VIEW
object Browser {
    const val EXTRA_URL = "url"
    private val WEB_SCHEMES = setOf("http", "https")

    fun isWeb(uri: Uri?): Boolean = uri?.scheme?.lowercase() in WEB_SCHEMES

    fun intent(context: Context, url: String): Intent =
        Intent(context, BrowserActivity::class.java).putExtra(EXTRA_URL, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun open(context: Context, url: String?) {
        when (val r = LinkRoute.of(url)) {
            is LinkRoute.InApp -> context.startActivity(intent(context, r.url))
            is LinkRoute.System -> external(context, Uri.parse(r.url))
            LinkRoute.None -> if (!url.isNullOrBlank()) kitToast("打不开这个链接")
        }
    }

    /** 交给系统 (外部浏览器或对应 App)。 */
    fun external(context: Context, uri: Uri) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { kitToast("没有可以打开链接的应用") }
    }
}

/** 给 Compose 文本链接 (Markdown 等) 用, 装在界面根部。 */
class BrowserUriHandler(private val context: Context) : UriHandler {
    override fun openUri(uri: String) = Browser.open(context, uri)
}
