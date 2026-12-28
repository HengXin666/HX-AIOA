package com.hengxin.aioa.ui.chat

import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.aioa.ui.clipCopy
import com.hengxin.hxui.Field
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.Chip
import com.hengxin.hxui.Sheet
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import androidx.compose.foundation.background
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
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.browser.Browser
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.Icon
import com.hengxin.aioa.ui.settings.SwitchRow
import kotlinx.coroutines.launch

private const val SHEET_PAD = 20

/** 点邮件里的链接: 先看真实去向 (能解开的跟踪跳转去掉), 再选内置浏览器打开或复制。 */
@Composable
fun LinkSheet(url: String, spoof: Boolean, close: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    val real = remember(url) { unwrapLink(url) }
    val host = remember(real) { runCatching { android.net.Uri.parse(real).host }.getOrNull() ?: real }
    Sheet(close) {
        Column(Modifier.padding(bottom = 12.dp)) {
            KitText("打开链接", c.text, 15, Modifier.padding(horizontal = SHEET_PAD.dp), weight = FontWeight.SemiBold)
            Column(Modifier.padding(SHEET_PAD.dp, 10.dp).fillMaxWidth().clip(RoundedCornerShape(AioaShape.control)).background(c.surfaceAlt).padding(12.dp)) {
                KitText(host, c.text, 15, weight = FontWeight.Bold, maxLines = Int.MAX_VALUE)
                KitText(real, c.text, 12, maxLines = 3)
                if (real != url) Text("已去掉跟踪跳转: $url", color = c.textSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = TextDecoration.LineThrough)
            }
            if (spoof) SheetRow("shield-off", "发件域名校验失败, 小心冒充", tint = c.danger) {}
            SheetRow("globe", "内置浏览器打开") { Browser.open(context, real); close() }
            SheetRow("copy", "复制链接") {
                clipCopy(context, real)
                close()
            }
        }
    }
}

/**
 * 转进群 / 交给 Agent: agent=true 只列有 Agent 的群。可顺手存成规则, 以后同类邮件到达时服务端自动转。
 */
@Composable
fun ForwardSheet(m: MailItem, s: MailState, agent: Boolean, close: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var chats by remember { mutableStateOf<List<ChatMeta>?>(null) }
    var pick by remember { mutableStateOf<String?>(null) }
    var save by remember { mutableStateOf(false) }
    var byDomain by remember { mutableStateOf(false) }
    var subject by remember { mutableStateOf("") }
    var keep by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { s.api.chats().onSuccess { list -> chats = if (agent) list.filter { it.agents.isNotEmpty() } else list } }
    Sheet(close) {
        Column(Modifier.heightIn(max = 640.dp).verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            KitText(if (agent) "交给${com.hengxin.aioa.Constants.CLOUD_AGENT}" else "转进群", c.text, 15, Modifier.padding(horizontal = SHEET_PAD.dp), weight = FontWeight.SemiBold, maxLines = Int.MAX_VALUE)
            Paragraph(if (agent) "以你的名义把标题, 发件人, 纯文本正文发到${com.hengxin.aioa.Constants.CLOUD_AGENT} 所在的群, 原文作附件, ${com.hengxin.aioa.Constants.CLOUD_AGENT} 照群里的指令处理。" else "以你的名义转进群, 原文作附件。",
                c.textSecondary, 12, modifier = Modifier.padding(SHEET_PAD.dp, 4.dp))
            val list = chats
            when {
                list == null -> com.hengxin.hxui.KitLoading(Modifier.padding(SHEET_PAD.dp))
                list.isEmpty() -> com.hengxin.hxui.KitQuiet(if (agent) "还没有接入${com.hengxin.aioa.Constants.CLOUD_AGENT} 的群" else "还没有群", Modifier.padding(horizontal = SHEET_PAD.dp))
                else -> list.forEach { g ->
                    val hint = g.agents.joinToString(" / ") { it.name }.ifEmpty { null }
                    SheetRow(if (g.agents.isEmpty()) "message-circle" else "sparkles", g.title ?: g.channel, hint, checked = pick == g.channel) { pick = g.channel }
                }
            }
            SwitchRow("以后自动转", save, "同类邮件到达时服务端直接转, 手机不用在线") { save = it }
            if (save) {
                Row(Modifier.padding(SHEET_PAD.dp, 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Choice("这个发件人", !byDomain) { byDomain = false }
                    Choice("整个 ${MailAddr.site(m.from)}", byDomain) { byDomain = true }
                }
                Field(subject, { subject = it }, Modifier.padding(SHEET_PAD.dp, 4.dp).fillMaxWidth(), label = "标题含 (可空)")
                SwitchRow("同时在邮件列表里保留", keep) { keep = it }
            }
            val target = pick
            Text(
                if (busy) "转发中..." else if (save) "保存规则并转这封" else "转发",
                Modifier.padding(SHEET_PAD.dp, 10.dp).fillMaxWidth().clip(RoundedCornerShape(AioaShape.control)).background(if (target != null) c.accent else c.surfaceAlt)
                    .kitClickable(enabled = target != null && !busy) {
                        busy = true
                        scope.launch {
                            val t = target ?: return@launch
                            if (save) {
                                val rule = MailRule(from = m.from.takeIf { !byDomain }, domain = MailAddr.site(m.from).takeIf { byDomain }, subject = subject.trim().ifEmpty { null }, chat = t, keep = keep)
                                if (!s.saveRules(s.rules + rule)) { busy = false; return@launch }
                            }
                            s.api.forward(m.id, t)
                                .onSuccess { kitToast("已转发"); close() }
                                .onFailure { kitToast(it.message ?: "转发失败") }
                            busy = false
                        }
                    }.padding(12.dp),
                color = if (target != null) c.onAccent else c.textSecondary,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
}

/** 转发到邮箱 (#2284, 对照 Web MailToBox): 选已验证的目标地址或手填, 只发正文, 附件不随信转出。 */
@Composable
fun MailBoxSheet(m: MailItem, s: MailState, close: () -> Unit) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    var dests by remember { mutableStateOf<MailDests?>(null) }
    var pick by remember { mutableStateOf<String?>(null) }
    var typed by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { dests = s.api.dests().getOrElse { MailDests(error = it.message) } }
    Sheet(close) {
        Column(Modifier.heightIn(max = 640.dp).verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            KitText("转发到邮箱", c.text, 15, Modifier.padding(horizontal = SHEET_PAD.dp), weight = FontWeight.SemiBold)
            Paragraph("只发正文, 附件不随信转出; 只能发到在 CF 验证过的地址。", c.textSecondary, 12, modifier = Modifier.padding(SHEET_PAD.dp, 4.dp))
            val d = dests
            if (d == null) com.hengxin.hxui.KitLoading(Modifier.padding(SHEET_PAD.dp))
            else {
                d.dests.filter { it.verified }.forEach { x -> SheetRow("mail", x.email, checked = pick == x.email) { pick = x.email; typed = "" } }
                d.error?.let { Paragraph(it, c.textSecondary, 12, modifier = Modifier.padding(SHEET_PAD.dp, 4.dp)) }
            }
            Field(typed, { typed = it; pick = null }, Modifier.padding(SHEET_PAD.dp, 4.dp).fillMaxWidth(), label = "或手填已验证的邮箱")
            val target = pick ?: typed.trim().lowercase().takeIf { isMailAddr(it) }
            val send = {
                target?.let { t ->
                    busy = true
                    scope.launch {
                        s.api.forwardEmail(m.id, t)
                            .onSuccess { kitToast("已发到 $t (不含附件)"); close() }
                            .onFailure { kitToast(it.message ?: "转发失败") }
                        busy = false
                    }
                }
                Unit
            }
            HxButton(if (busy) "发送中..." else "发送", send, Modifier.padding(SHEET_PAD.dp, 10.dp).fillMaxWidth(), size = HxButtonSize.Lg, enabled = target != null && !busy, loading = busy)
        }
    }
}

@Composable
private fun Choice(label: String, on: Boolean, onClick: () -> Unit) = Chip(label, on, onClick)

@Composable
fun SheetRow(icon: String, title: String, hint: String? = null, checked: Boolean = false, tint: androidx.compose.ui.graphics.Color? = null, onClick: () -> Unit) {
    val c = Aioa.colors
    KitRow(
        title, hint.orEmpty(), titleColor = tint ?: if (checked) c.accent else null,
        lead = { GlassGlyph(icon, tint ?: if (checked) c.accent else c.textSecondary) },
        end = if (checked) ({ Icon("check", c.accent, 18.dp) }) else null, onClick = onClick,
    )
}
