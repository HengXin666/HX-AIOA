package com.hengxin.aioa.ui.cloudagent

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import kotlinx.coroutines.launch

// 对话页的头部, 回复失败提示与后台提醒开关 (消息列表复用群聊的, 见 CaThread.kt) (从 CloudAgentChat.kt 拆出, 文件不超 500 行)
private const val KEY_WATCH = "watch"

@Composable
internal fun ChatHeader(h: ChatHost, account: CaAccount, waiting: Boolean, onNew: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().background(c.surface).padding(4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        HeadIcon("chevron-left", h.onBack)
        Box(Modifier.clip(CircleShape).pressable(h.onInfo)) { AccountAvatar(account.id, 32.dp, if (waiting) AvatarMood.Working else AvatarMood.Idle) }
        Column(Modifier.weight(1f).padding(start = 6.dp).pressable(h.onInfo)) {
            Text(account.label, c.text, 15, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val (tag, tone) = when (h.stream) {
                    StreamState.Live -> "实时" to c.success
                    StreamState.Connecting -> "连接中" to c.textSecondary
                    StreamState.Off -> "回调" to c.textSecondary
                }
                SoftTag(tag, tone)
                QuotaTag(h.quota?.q)
                // 名字为主, 邮箱放副行
                if (account.email.isNotEmpty() && account.email != account.label) Text(account.email, c.textSecondary, 12)
            }
        }
        HeadIcon("plus", onNew)
        HeadIcon("ellipsis", h.onInfo)
    }
}

@Composable
private fun HeadIcon(icon: String, onClick: () -> Unit) {
    Box(Modifier.size(40.dp).clip(CircleShape).pressable(onClick), contentAlignment = Alignment.Center) { Icon(icon, Aioa.colors.text, 20.dp) }
}

@Composable
private fun QuotaTag(q: CaQuotaAccount?) {
    val c = Aioa.colors
    if (q?.error != null) return SoftTag("额度出错", c.danger)
    val left = remainingOf(q) ?: return
    SoftTag("剩 $left%", if (left <= 10) c.danger else if (left <= 30) c.warning else c.success)
}

/** 回复没完成: 列表最底下一条红底提示 (群聊列表的 footer)。 */
@Composable
internal fun FailedNote(failed: String) {
    Text("回复没有完成, $failed", Aioa.colors.danger, 13, Modifier.fillMaxWidth().padding(vertical = 6.dp).clip(RoundedCornerShape(HxUi.Radius.md)).background(Aioa.colors.danger.copy(alpha = 0.1f)).padding(10.dp), maxLines = 4)
}

@Composable
internal fun NotifySwitch(h: ChatHost) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences(CA_PREFS, android.content.Context.MODE_PRIVATE) }
    var on by remember { mutableStateOf(h.notify ?: prefs.getBoolean(KEY_WATCH, false)) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(h.notify) { h.notify?.let { on = it } }
    Text("后台提醒", Aioa.colors.textSecondary, 12)
    FlatSwitch(on, enabled = !busy) { v ->
        if (busy || v == on) return@FlatSwitch
        val prev = on
        on = v
        busy = true
        scope.launch {
            runCatching { h.api.setNotify(h.gateway, v) }.onSuccess {
                prefs.edit().putBoolean(KEY_WATCH, v).apply()
                h.onNotify(v)
            }.onFailure { e ->
                on = prev
                Toast.makeText(context, e.message ?: "切换失败", Toast.LENGTH_SHORT).show()
            }
            busy = false
        }
    }
}
