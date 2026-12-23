package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.NOTIFY_INHERIT_LABEL
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.notifyHint
import com.hengxin.aioa.proto.notifyLabel
import com.hengxin.hxui.*

private data class NotifyRowShot(val icon: String, val title: String, val hint: String, val on: Boolean)

/** 同 App GroupNotifySheet (#308): 首页上长按群弹出的提醒三态 + 跟随上一级 (ActionSheet 的行: 图标块, 标题, 说明, 勾)。 */
@Composable
fun NotifyMenuPage() {
    val c = Aioa.colors
    val icons = mapOf(NotifyMode.ALL to "bell", NotifyMode.DEFAULT to "at-sign", NotifyMode.MUTE to "bell-off")
    val rows = listOf(NotifyMode.ALL, NotifyMode.DEFAULT, NotifyMode.MUTE).map { NotifyRowShot(icons.getValue(it), notifyLabel(it), notifyHint(it), it == NotifyMode.MUTE) } +
        NotifyRowShot("corner-left-up", NOTIFY_INHERIT_LABEL, "现在是 \"${notifyLabel(NotifyMode.DEFAULT)}\"", false)
    Box(Modifier.fillMaxSize()) {
        HomePage()
        Sheet({}) {
            Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 18.dp)) {
                Text("\"设计讨论组\" 的提醒", c.textSecondary, 13, Modifier.padding(start = 4.dp, bottom = 8.dp))
                rows.forEach { r ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Glyph(r.icon, c.text)
                        Column(Modifier.weight(1f)) {
                            Text(r.title, c.text, 15, weight = FontWeight.Medium)
                            Text(r.hint, c.textSecondary, 12)
                        }
                        if (r.on) Icon("check", c.text, 18.dp)
                    }
                }
            }
        }
    }
}
