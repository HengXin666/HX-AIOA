package com.hengxin.aioa.ui.docker

import com.hengxin.aioa.kit.KitLoading
import android.annotation.SuppressLint
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.term.DK_LOG_TAIL
import com.hengxin.aioa.ui.term.DkContainer
import com.hengxin.aioa.ui.term.LogFollow
import com.hengxin.aioa.ui.term.TermDocker
import kotlinx.coroutines.launch
import java.util.Base64

private const val PAGE = "file:///android_asset/term/index.html"
private const val BRIDGE = "Bridge"
private const val BG = "#0D1117"
private const val FOLLOWING = "跟随中"
private val LOG_HEIGHT = 420.dp
// 只读: 容器日志只有 \n, 让 xterm 自己回到行首; 不收键盘, 不闪光标
private const val READ_ONLY = "term.options.convertEol=true;term.options.disableStdin=true;term.options.cursorBlink=false;"

/**
 * 容器日志 (#206, 与 Web ui/docker/DockerLogs.tsx 同名同行为): 详情里的一页, 最近 DK_LOG_TAIL 行后一直跟随;
 * 用终端同一个 xterm 页面显示 (ANSI 颜色原样), 只读。离开这一页即 dk_cancel。
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun DockerLogs(dk: TermDocker, ct: DkContainer, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var note by remember { mutableStateOf<String?>(null) }
    var follow by remember { mutableStateOf<LogFollow?>(null) }
    var gone by remember { mutableStateOf(false) }
    val web = remember {
        WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(android.graphics.Color.parseColor(BG))
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.blockNetworkLoads = true
        }
    }
    fun write(b: ByteArray) {
        val b64 = Base64.getEncoder().encodeToString(b)
        web.post { web.evaluateJavascript("w('$b64')", null) }
    }
    val bridge = remember {
        object {
            // term.js 载好后调: 切成只读再开始跟随
            @JavascriptInterface
            fun ready(cols: Int, rows: Int) = web.post {
                web.evaluateJavascript(READ_ONLY, null)
                scope.launch {
                    try {
                        val f = dk.logs(ct.id, DK_LOG_TAIL, ::write) { why -> note = why }
                        if (gone) f.stop() else {
                            follow = f
                            note = FOLLOWING
                        }
                    } catch (e: Exception) {
                        note = e.message ?: "读取失败"
                    }
                }
            }
            @JavascriptInterface
            fun input(data: String) = Unit
            @JavascriptInterface
            fun resize(cols: Int, rows: Int) = Unit
            @JavascriptInterface
            fun ctrlUsed() = Unit
        }
    }
    DisposableEffect(ct.id) {
        web.addJavascriptInterface(bridge, BRIDGE)
        web.loadUrl(PAGE)
        onDispose {
            gone = true
            follow?.stop()
            web.removeJavascriptInterface(BRIDGE)
            web.destroy()
        }
    }
    val c = Aioa.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            note?.let { SoftTag(it, if (it == FOLLOWING) c.success else c.textSecondary) } ?: KitLoading(inline = true)
            Text("最近 $DK_LOG_TAIL 行", c.textSecondary, 12)
        }
        AndroidView({ web }, Modifier.fillMaxWidth().height(LOG_HEIGHT))
    }
}
