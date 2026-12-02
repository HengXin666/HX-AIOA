package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.Capsule
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch

// 对话页标题栏副标题与后台提醒开关 (界面是组件库 ChatRoom, 这里只出文字与状态)
private const val KEY_WATCH = "watch"
private const val DOT = " · "

/** 空闲时的副标题: 直连状态, 额度, 邮箱 (名字已在标题上)。 */
internal fun headline(stream: StreamState, q: CaQuotaAccount?, account: CaAccount): String = listOfNotNull(
    when (stream) {
        StreamState.Live -> "实时"
        StreamState.Connecting -> "连接中"
        StreamState.Off -> "回调"
    },
    if (q?.error != null) "额度出错" else remainingOf(q)?.let { "额度剩 $it%" },
    account.email.takeIf { it.isNotEmpty() && it != account.label },
).joinToString(DOT)

/** 后台提醒 (接入级开关): 开了服务端才把回复推到插件群。 */
internal class NotifyToggle(val on: Boolean, val busy: Boolean, val toggle: () -> Unit)

@Composable
internal fun rememberNotify(h: ChatHost): NotifyToggle {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences(CA_PREFS, android.content.Context.MODE_PRIVATE) }
    var on by remember { mutableStateOf(h.notify ?: prefs.getBoolean(KEY_WATCH, false)) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(h.notify) { h.notify?.let { on = it } }
    return NotifyToggle(on, busy) {
        if (!busy) {
            val prev = on
            val v = !on
            on = v
            busy = true
            scope.launch {
                runCatching { h.api.setNotify(h.gateway, v) }.onSuccess {
                    prefs.edit().putBoolean(KEY_WATCH, v).apply()
                    h.onNotify(v)
                    Capsule.show(if (v) "后台提醒已开" else "后台提醒已关")
                }.onFailure { e ->
                    on = prev
                    Capsule.show(e.message ?: "切换失败")
                }
                busy = false
            }
        }
    }
}
