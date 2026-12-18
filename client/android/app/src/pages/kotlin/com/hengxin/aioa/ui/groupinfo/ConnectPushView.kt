package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Text

/** 消息推送一块此刻的样子 (#747, 同 Web PushKey): prefix 是已有那把的前缀, plain 是刚生成的明文 (只在这一次有)。 */
data class PushKeyState(val loading: Boolean = true, val prefix: String? = null, val plain: String? = null, val busy: Boolean = false, val err: String? = null)

/** 消息推送的词与示例 (#745 #747): 复用接入 key, 只给 messages:send, 每个账号只留名为 消息推送 的一把。 */
object ConnectPush {
    const val TAB = "push"
    const val TITLE = "消息推送"
    const val SCOPE = "messages:send"
    const val MASK = "••••••••••••••••"
    const val NOTE = "一把推送凭据, 脚本, 服务器或任何程序带上它调接口, 消息就推到你这里。只能发消息, 不能读。"
    const val ONCE = "明文只显示这一次, 现在复制保存好。"
    const val LATER = "明文只在生成时显示一次; 忘了就重新生成, 旧的随即失效。"
    const val NONE = "还没有, 点 生成"
    const val FIELDS = "可选字段: channel (群号或群名, 不写推给你自己), priority。"
    private const val PEEK = 8
    fun masked(plain: String) = plain.take(PEEK) + MASK
    fun example(origin: String, key: String) =
        "curl -X POST ${origin.trimEnd('/')}/api/v1/messages \\\n  -H \"Authorization: Bearer $key\" \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"title\":\"备份\",\"text\":\"备份完成\"}'"
}

/** 切点 ui.connect.push (#745 #747, 同 Web): 推送凭据 (打码; 明文只在生成后这一次, 只能复制), 生成 / 重新生成 (先确认, 旧的作废), 下面是调用示例。 */
@Composable
fun ConnectPushView(s: PushKeyState, origin: String, onMake: () -> Unit, write: ((String) -> Unit)? = null) {
    val c = Aioa.colors
    var confirm by remember { mutableStateOf(false) }
    if (s.loading) {
        KitLoading(rows = 2)
        return
    }
    val has = s.prefix != null || s.plain != null
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        KitText(ConnectPush.NOTE, color = c.textSecondary)
        Text("推送凭据", c.text, 13, weight = FontWeight.Medium)
        KitRowGroup {
            KitRow(
                s.plain?.let(ConnectPush::masked) ?: s.prefix?.let { it + ConnectPush.MASK } ?: ConnectPush.NONE,
                if (s.plain != null) ConnectPush.ONCE else if (has) ConnectPush.LATER else "",
                subLines = 2,
                subColor = if (s.plain != null) c.warning else null,
                lead = { GlassGlyph("key-round") },
                end = s.plain?.let { p -> { KitCopy(p, label = "复制", write = write) } },
            )
        }
        HxButton(
            if (has) "重新生成" else "生成", onClick = { if (has) confirm = true else onMake() },
            variant = if (has) HxButtonVariant.Secondary else HxButtonVariant.Default, icon = if (has) "refresh-cw" else "key-round", loading = s.busy, enabled = !s.busy,
        )
        s.err?.let { KitNotice(it, KitTone.Danger) }
        Text("怎么调用", c.text, 13, weight = FontWeight.Medium)
        KitCopy(ConnectPush.example(origin, s.plain ?: "<推送凭据>"), field = true, multiline = true, label = "复制", write = write)
        KitText(ConnectPush.FIELDS, color = c.textSecondary)
    }
    KitConfirm(confirm, "重新生成推送凭据?", onConfirm = { onMake() }, onDismiss = { confirm = false }, action = "重新生成", description = "旧凭据马上失效, 用它的脚本要换成新的。", danger = true)
}
