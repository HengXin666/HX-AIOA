package com.hengxin.aioa.ui.chat

import com.hengxin.hxui.KitChips
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.Icon
import com.hengxin.hxui.LocalLiuli
import com.hengxin.hxui.Text
import com.hengxin.hxui.TopBarRound
import com.hengxin.hxui.page
import com.hengxin.hxui.pressable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

const val MAIL_PAD = 16
// 停止输入这么久才搜, 避免每个字都请求
private const val SEARCH_DEBOUNCE_MS = 400L
private const val SLIDE_MS = 260
private val PILL = RoundedCornerShape(percent = 50)

/** 邮件视图 (仿 QQ 邮箱手机版): 账号切换, 搜索, 分类, 按日期分段的会话列表, 点开进详情。 */
@Composable
fun MailView(head: String?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val s = remember { MailState(MailApi(context.applicationContext), MailSeen.of(context)) }
    val scope = rememberCoroutineScope()
    // 邮件设置 (#2284): 页头进; 邮件在插件空间整页时也能改偏好与转发规则
    var settings by remember { mutableStateOf(false) }
    // 群里来了新信 (head 变了: 聚合卡换新 seq 或原地改了标题, #1594) 或筛选变了就刷新第一页
    LaunchedEffect(head, s.account, s.category, s.vendor, s.query) { s.reload() }
    LaunchedEffect(Unit) { s.loadPrefs() }
    LaunchedEffect(s.search) { delay(SEARCH_DEBOUNCE_MS); s.query = s.search.trim().ifEmpty { null } }
    BackHandler(s.open == null && (s.vendors || s.vendor != null || s.category != null)) { s.vendors = false; s.vendor = null; s.category = null }
    val c = Aioa.colors
    // 邮件页与其它推入页一样铺在壁纸上, Kit 件按琉璃画 (#281)
    CompositionLocalProvider(LocalLiuli provides true) {
        Box(modifier.background(c.page)) {
            Column(Modifier.fillMaxSize()) {
                AccountBar(s) { settings = true }
                SearchPill(s)
                FilterChips(s)
                s.error?.let { Text(it, c.danger, 12, Modifier.padding(horizontal = MAIL_PAD.dp, vertical = 4.dp), maxLines = Int.MAX_VALUE) }
                if (s.vendors && s.vendor == null) VendorList(s.facets.vendors) { s.vendor = it; s.vendors = false }
                else MailList(s, { scope.launch { s.refreshing = true; s.reload() } }) { scope.launch { s.older() } }
            }
            AnimatedVisibility(
                s.open != null,
                enter = slideInHorizontally(tween(SLIDE_MS)) { it } + fadeIn(tween(SLIDE_MS)),
                exit = slideOutHorizontally(tween(SLIDE_MS)) { it } + fadeOut(tween(SLIDE_MS)),
            ) {
                val t = remember(s.open, s.items.size) { s.threads.firstOrNull { it.key == s.open } }
                if (t != null) MailDetail(t, s) { s.open = null }
            }
        }
    }
    if (s.sheet) AccountSheet(s) { s.sheet = false }
    if (settings) MailPrefsSheet(s) { settings = false }
}

@Composable
private fun AccountBar(s: MailState, openSettings: () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = MAIL_PAD.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.clip(PILL).pressable { s.sheet = true }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(s.title, c.text, 22, weight = FontWeight.Bold, maxLines = 1)
            Spacer(Modifier.width(4.dp))
            Icon("chevron-down", c.textSecondary, 18.dp)
        }
        Spacer(Modifier.weight(1f))
        TopBarRound("check-check", false) { s.seen.allRead() }
        TopBarRound("sliders-horizontal", false) { openSettings() }
    }
}

@Composable
private fun SearchPill(s: MailState) {
    val c = Aioa.colors
    Field(
        s.search, { s.search = it }, Modifier.fillMaxWidth().padding(horizontal = MAIL_PAD.dp, vertical = 4.dp), placeholder = "搜索主题, 发件人",
        lead = { Icon("search", c.textSecondary, 16.dp) },
        end = if (s.search.isEmpty()) null else ({ Box(Modifier.clip(PILL).pressable { s.search = "" }.padding(2.dp)) { Icon("x", c.textSecondary, 16.dp) } }),
    )
}

@Composable
private fun FilterChips(s: MailState) {
    val counts = s.facets.categories
    val v = s.vendor
    // 类别后面跟一个 "按厂商"; 选中的厂商再点一下取消
    KitChips(
        counts.map { it.key } + VENDOR_CHIP,
        { if (it == VENDOR_CHIP) v != null || s.vendors else s.category == it },
        { if (it == VENDOR_CHIP) v ?: "按厂商" else it },
        { k ->
            if (k != VENDOR_CHIP) { s.category = if (s.category == k) null else k; s.vendors = false }
            else if (v != null) s.vendor = null
            else s.vendors = !s.vendors
        },
        Modifier.fillMaxWidth().padding(horizontal = MAIL_PAD.dp, vertical = 8.dp),
        all = withCount("全部", s.total.takeIf { it > 0 }),
        allOn = s.category == null && s.vendor == null && !s.vendors,
        onAll = { s.category = null; s.vendor = null; s.vendors = false },
        count = { k -> counts.firstOrNull { it.key == k }?.count },
    )
}

private const val VENDOR_CHIP = "\u0000vendor"

private fun withCount(label: String, n: Int?) = if (n == null) label else "$label $n"
