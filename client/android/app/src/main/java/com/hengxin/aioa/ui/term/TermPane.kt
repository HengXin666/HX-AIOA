package com.hengxin.aioa.ui.term

import android.annotation.SuppressLint
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import org.json.JSONObject

private const val PAGE = "file:///android_asset/term/index.html"
private const val BRIDGE = "Bridge"
private const val BG = "#0D1117"

/** 一个终端标签 (#206): sid 由打开它的页面生成, ticket 是输入密码换来的 60 秒票据; init 是接上后先发的一行 (Docker 页 "进入终端")。 */
data class TermTab(val sid: String, val subject: String, val ticket: String, val init: String? = null, val title: String = subject)

enum class Phase { CONNECTING, READY, RECONNECTING, CLOSED }

/** 标签的界面状态: 阶段与说明给标签栏和状态行看, js 给快捷键行往这个终端里发命令。 */
class TermPaneState {
    var phase by mutableStateOf(Phase.CONNECTING)
    var note by mutableStateOf("连接中...")
    var ctrl by mutableStateOf(false)
    internal var js: (String) -> Unit = {}

    fun focus() = js("focusTerm()")

    fun toggleCtrl() {
        ctrl = !ctrl
        js("setCtrl($ctrl)")
    }
}

/** 一个标签的终端: xterm.js (本地资源) 跑在 WebView 里, 字节经 App 的长连接转给探针; 离开组合 (关标签) 才结束会话。 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun TermPane(hub: TermHub, tab: TermTab, state: TermPaneState, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val web = remember {
        WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(android.graphics.Color.parseColor(BG))
            settings.javaScriptEnabled = true
            // 只加载本地页面, 不允许访问文件与网络内容
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.blockNetworkLoads = true
        }
    }
    fun js(code: String) {
        web.post { web.evaluateJavascript(code, null) }
    }
    state.js = ::js
    val sink = remember {
        object : TermSink {
            override fun ready(trunc: Boolean) {
                val first = state.phase == Phase.CONNECTING
                state.phase = Phase.READY
                state.note = ""
                if (trunc) js("sys(${JSONObject.quote("[$TXT_TRUNC]")})")
                if (first) js("focusTerm()")
                if (first) tab.init?.let { hub.input(tab.sid, java.util.Base64.getEncoder().encodeToString(it.toByteArray())) }
            }
            override fun reconnecting(reason: String?) {
                if (state.phase == Phase.CLOSED) return
                state.phase = Phase.RECONNECTING
                state.note = if (reason.isNullOrEmpty()) TXT_RECONNECTING else "$TXT_RECONNECTING · $reason"
            }
            override fun data(b64: String) {
                js("w('$b64')")
            }
            override fun closed(reason: String?) {
                state.phase = Phase.CLOSED
                state.note = reason ?: "会话已结束"
                js("sys(${JSONObject.quote("[${state.note}]")})")
            }
        }
    }
    val bridge = remember {
        object {
            @JavascriptInterface
            fun ready(cols: Int, rows: Int) {
                web.post { if (!hub.open(tab.sid, tab.subject, tab.ticket, cols, rows, sink)) sink.closed("未连接到服务端") }
            }
            @JavascriptInterface
            fun input(data: String) = web.post { hub.input(tab.sid, data) }
            @JavascriptInterface
            fun resize(cols: Int, rows: Int) = web.post { hub.resize(tab.sid, cols, rows) }
            @JavascriptInterface
            fun ctrlUsed() = web.post { state.ctrl = false }
        }
    }
    DisposableEffect(tab.sid) {
        web.addJavascriptInterface(bridge, BRIDGE)
        web.loadUrl(PAGE)
        onDispose {
            hub.close(tab.sid)
            web.removeJavascriptInterface(BRIDGE)
            web.destroy()
        }
    }
    AndroidView({ web }, modifier)
}
