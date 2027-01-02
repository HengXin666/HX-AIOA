package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.dispatchPausePatch
import com.hengxin.aioa.proto.dispatchPausedOf
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val PATCH = "PATCH"

/**
 * 全局急停 (#2424) 的两端开关 (#2491, 同 Web core/dispatch-pause.ts): 主人账号设置 dispatch.paused, 跟 settings 帧 (CLI ctx pause / Web 改了这里跟上);
 * 账号登录进不了 /ctx/ 下的接口, 写主人设置, 与 PATH_CTX_PAUSE 同一个键; 子号读不到设置, 恒为没暂停。画法在 pages 的 DispatchPauseViews.kt。
 */
class DispatchPauseState(private val context: Context, private val scope: CoroutineScope) {
    var paused by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set

    /** 账号设置下发 (整份): 没有这个键就是没暂停 (关掉时服务端删键); 自己正在写时不被旧帧盖回。 */
    fun onSettings(s: JSONObject) {
        if (!busy) paused = dispatchPausedOf(s)
    }

    /** 先改本地 (提示条与开关立刻变), 失败退回并提示原因。 */
    fun set(on: Boolean) {
        if (busy || on == paused) return
        val before = paused
        paused = on
        busy = true
        scope.launch {
            val r = withContext(Dispatchers.IO) { Api.call(context, PATCH, listOf(Constants.SETTINGS_PATH), dispatchPausePatch(on)) }
            busy = false
            if (r.error == null) return@launch
            paused = before
            kitToast("没有保存: ${r.error}", long = true)
        }
    }
}

/** 外接令牌页最上面一组 (调用方只给主人画)。 */
@Composable
fun DispatchPauseBlock(state: DispatchPauseState) = DispatchPauseBlockView(state.paused) { state.set(it) }

/** 总览顶部: 暂停着时常驻一条提示, 右侧恢复; 没暂停不画 (子号读不到设置, 恒为没暂停)。 */
@Composable
fun DispatchPausedNotice(state: DispatchPauseState) {
    if (state.paused) DispatchPausedNoticeView { state.set(false) }
}
