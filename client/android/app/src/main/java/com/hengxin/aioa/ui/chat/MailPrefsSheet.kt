package com.hengxin.aioa.ui.chat

import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.Chip
import com.hengxin.hxui.Field
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Sheet
import com.hengxin.aioa.ui.settings.SwitchRow
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import com.hengxin.hxui.Text as KitText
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.Icon
import kotlinx.coroutines.launch

internal const val PAD = 20
private const val RULES_EMPTY = "还没有转发规则; 点上面 \"新建转发\" 选目标邮箱和条件即可添加"

/** 邮件设置: 远程图片默认策略, 按发件人记住的选择, 自动转发规则 (点规则改目标: 群或已验证的邮箱, 命中后停)。 */
@Composable
fun MailPrefsSheet(s: MailState, close: () -> Unit) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val p = s.prefs
    val tp = MailTrPrefs.of(LocalContext.current)
    @Suppress("UNUSED_VARIABLE") val tv = tp.version
    var editing by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var dests by remember { mutableStateOf(MailDests()) }
    var chats by remember { mutableStateOf<List<ChatMeta>>(emptyList()) }
    LaunchedEffect(Unit) {
        s.api.dests().onSuccess { dests = it }.onFailure { dests = MailDests(error = it.message) }
        s.api.chats().onSuccess { chats = it }
    }
    val chatName = { ch: String -> chats.firstOrNull { it.channel == ch }?.title ?: ch }
    Sheet(close) {
        Column(Modifier.heightIn(max = 680.dp).verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            Head("远程图片")
            Paragraph("白名单是分类表里认识的厂商 (${p.known.size} 个域名); 其余按下面每个发件人的设置, 没设置的按默认。", c.textSecondary, 12, modifier = Modifier.padding(horizontal = PAD.dp))
            IMAGE_POLICY_LABEL.forEach { (k, label) ->
                SheetRow(if (k == IMAGES_NONE) "eye-off" else "eye", label, checked = p.images == k) { scope.launch { s.savePrefs(p.copy(images = k)) } }
            }
            Head("发件人设置 (${p.senders.size})")
            if (p.senders.isEmpty()) Empty("在邮件详情里点 \"总是显示\" 或切换样式会记在这里")
            p.senders.toSortedMap().forEach { (k, v) ->
                val desc = listOfNotNull(v.images?.let { if (it == SHOW) "显示图片" else "拦截图片" }, v.style?.let { STYLE_LABEL[it] }).joinToString(" · ")
                Line(k, desc) { scope.launch { s.savePrefs(p.withSender(k, MailSenderPref())) } }
            }
            if (tp.auto.isNotEmpty() || tp.muted.isNotEmpty()) {
                Head("翻译")
                tp.auto.sorted().forEach { lang -> Line("${lang}邮件", "总是自动翻译") { tp.setAuto(lang, false) } }
                tp.muted.sorted().forEach { site -> Line(site, "不提示翻译") { tp.setMuted(site, false) } }
            }
            Head("自动转发 (${s.rules.size})")
            val addDest = { addr: String -> scope.launch { s.api.addDest(addr).onSuccess { dests = it }.onFailure { dests = dests.copy(error = it.message) } }; Unit }
            SheetRow("plus", "新建转发", "转到邮箱或群, 可按条件, 也可转全部邮件", checked = creating) { creating = !creating }
            if (creating) NewRuleForm(dests, chats, addDest) { rule -> scope.launch { if (s.saveRules(s.rules + rule)) creating = false } }
            if (s.rules.isEmpty() && !creating) Empty(RULES_EMPTY)
            s.rules.forEach { r ->
                Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).clip(RoundedCornerShape(AioaShape.tag)).kitClickable { editing = if (editing == r.id) null else r.id }) {
                        KitText(r.label(), c.text, 15, maxLines = 2)
                        KitText(r.target(chatName) + (if (r.keep) "" else " · 转完从列表删掉") + if (r.stop) " · 到此为止" else "", c.textSecondary, 12, maxLines = Int.MAX_VALUE)
                    }
                    Switch(r.on, { on -> scope.launch { s.saveRules(s.rules.map { if (it.id == r.id) it.copy(on = on) else it }) } })
                    Icon("trash-2", c.textSecondary, 18.dp, Modifier.padding(start = 10.dp).clip(RoundedCornerShape(AioaShape.tag)).kitClickable { scope.launch { s.saveRules(s.rules.filter { it.id != r.id }) } })
                }
                if (editing == r.id) RuleTarget(r, dests, chats, addDest) { next -> scope.launch { s.saveRules(s.rules.map { if (it.id == r.id) next else it }) } }
            }
        }
    }
}

/** 一条规则的目标: 群或邮箱二选一 (邮箱从 CF 里已验证的选, 或手填), 命中后停。 */
@Composable
internal fun RuleTarget(r: MailRule, dests: MailDests, chats: List<ChatMeta>, addDest: (String) -> Unit, save: (MailRule) -> Unit) {
    var email by remember(r.id) { mutableStateOf(r.email != null || r.chat == null) }
    var typed by remember(r.id) { mutableStateOf("") }
    val addr = typed.trim().lowercase()
    Column(Modifier.padding(bottom = 8.dp)) {
        Row(Modifier.padding(horizontal = PAD.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("转进群", !email) { email = false }
            Chip("转到邮箱", email) { email = true }
        }
        if (!email) chats.forEach { g -> SheetRow("message-circle", g.title ?: g.channel, checked = r.chat == g.channel) { save(r.copy(chat = g.channel, email = null)) } }
        else {
            dests.error?.let { Empty(it) }
            dests.dests.forEach { d -> SheetRow("mail", d.email, if (d.verified) null else "待验证, 还转不出去", checked = r.email == d.email) { if (d.verified) save(r.withEmail(d.email)) } }
            Field(typed, { typed = it }, Modifier.padding(PAD.dp, 4.dp).fillMaxWidth(), label = "手填已验证的邮箱", placeholder = "name@example.com", error = if (addr.isNotEmpty() && !isMailAddr(addr)) "邮箱地址不合法" else "")
            if (isMailAddr(addr)) SheetRow("check", "转到 $addr") { save(r.withEmail(addr)) }
            if (isMailAddr(addr) && dests.dests.none { it.email == addr }) SheetRow("plus", "添加 $addr 为转发邮箱", "CF 会发验证信, 点了链接才转得出去") { addDest(addr) }
        }
        SwitchRow("命中后不再看后面的规则", r.stop) { save(r.copy(stop = it)) }
    }
}

@Composable
private fun Head(t: String) {
    KitText(t, Aioa.colors.text, 15, Modifier.padding(start = PAD.dp, top = 14.dp, bottom = 4.dp), weight = FontWeight.SemiBold, maxLines = Int.MAX_VALUE)
}

@Composable
internal fun Empty(t: String) {
    KitText(t, Aioa.colors.textSecondary, 12, Modifier.padding(horizontal = PAD.dp, vertical = 6.dp), maxLines = Int.MAX_VALUE)
}

@Composable
private fun Line(k: String, v: String, remove: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            KitText(k, c.text, 15, maxLines = 1)
            KitText(v, c.textSecondary, 12, maxLines = Int.MAX_VALUE)
        }
        Icon("trash-2", c.textSecondary, 18.dp, Modifier.clip(RoundedCornerShape(AioaShape.tag)).kitClickable(onClick = remove))
    }
}
