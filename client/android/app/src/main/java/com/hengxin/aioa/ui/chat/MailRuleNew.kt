package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.settings.SwitchRow
import com.hengxin.hxui.Field
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize

private const val TOKEN_HINT = "列表读不到时, 仍可在下面手填已在 CF 验证过的地址"

/** 新建转发 (#2284 m5, 对照 Web NewRuleDialog): 先选目标 (邮箱或群), 条件都可空, 或打开 "全部邮件"。 */
@Composable
fun NewRuleForm(dests: MailDests, chats: List<ChatMeta>, addDest: (String) -> Unit, save: (MailRule) -> Unit) {
    var draft by remember { mutableStateOf(MailRule()) }
    var from by remember { mutableStateOf("") }
    var domain by remember { mutableStateOf("") }
    var subject by remember { mutableStateOf("") }
    var to by remember { mutableStateOf("") }
    val opt = { v: String -> v.trim().ifEmpty { null } }
    val hasCond = listOf(from, domain, subject, to).any { it.isNotBlank() }
    val hasTarget = draft.email != null || draft.chat != null
    Column(Modifier.padding(bottom = 8.dp)) {
        if (dests.error != null) Empty(TOKEN_HINT)
        RuleTarget(draft, dests, chats, addDest) { draft = it }
        SwitchRow("全部邮件", draft.all, "不看条件, 每封新信都转") { draft = draft.copy(all = it) }
        if (!draft.all) {
            Field(from, { from = it }, Modifier.padding(PAD.dp, 4.dp).fillMaxWidth(), label = "发件人 (可空)", placeholder = "noreply@github.com")
            Field(domain, { domain = it }, Modifier.padding(PAD.dp, 4.dp).fillMaxWidth(), label = "发件域名 (可空, 含子域名)", placeholder = "github.com")
            Field(subject, { subject = it }, Modifier.padding(PAD.dp, 4.dp).fillMaxWidth(), label = "标题含 (可空)")
            Field(to, { to = it }, Modifier.padding(PAD.dp, 4.dp).fillMaxWidth(), label = "收件地址 (可空)")
        }
        SwitchRow("同时在邮件列表里保留", draft.keep) { draft = draft.copy(keep = it) }
        val ok = hasTarget && (draft.all || hasCond)
        val tip = when {
            !hasTarget -> "先选转到哪"
            !ok -> "至少填一个条件, 或打开全部邮件"
            else -> "保存规则"
        }
        HxButton(tip, {
            val r = if (draft.all) draft else draft.copy(from = opt(from)?.lowercase(), domain = opt(domain)?.lowercase(), subject = opt(subject), to = opt(to)?.lowercase())
            save(r)
        }, Modifier.padding(PAD.dp, 10.dp).fillMaxWidth(), size = HxButtonSize.Lg, enabled = ok)
    }
}
