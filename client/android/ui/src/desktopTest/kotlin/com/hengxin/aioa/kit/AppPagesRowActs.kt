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
import com.hengxin.aioa.proto.GroupFacts
import com.hengxin.aioa.proto.GroupRole
import com.hengxin.aioa.proto.RowAct
import com.hengxin.aioa.proto.menu
import com.hengxin.aioa.proto.swipe
import com.hengxin.hxui.*

// 会话行的左滑与长按 (#359), 同 App bus/RowActs.kt: 操作来自 proto/RowActions.kt, 颜色同 revealOf
internal fun shotFacts(r: FakeConv) = GroupFacts(r.pinned, r.unread, canNotify = true, muted = r.muted, role = GroupRole.MEMBER, dm = !r.group, shared = true)

@Composable
internal fun shotReveal(r: FakeConv): List<RevealAction> {
    val c = Aioa.colors
    return shotFacts(r).swipe().map { a ->
        val color = when {
            a.danger -> c.danger
            a == RowAct.MUTE || a == RowAct.UNMUTE -> c.warning
            a == RowAct.PIN || a == RowAct.UNPIN -> c.textSecondary
            else -> c.accent
        }
        RevealAction(a.icon, a.label, color) {}
    }
}

/** 同 App GroupActions: 进了项目, 长按 "发布群" 弹出的操作抽屉 (危险项在最后)。 */
@Composable
fun RowMenuPage() {
    val c = Aioa.colors
    val r = CONVS.first { it.title == "发布群" }
    Box(Modifier.fillMaxSize()) {
        HomePage(HomeState(project = SHOT_PROJECT))
        Sheet({}) {
            Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 18.dp)) {
                Text(r.title, c.textSecondary, 13, Modifier.padding(start = 4.dp, bottom = 8.dp))
                shotFacts(r).menu().forEach { a ->
                    val tint = if (a.danger) c.danger else c.text
                    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Glyph(a.icon, tint)
                        Text(a.label, tint, 15, Modifier.weight(1f), weight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}
