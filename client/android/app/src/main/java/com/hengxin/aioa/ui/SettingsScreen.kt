package com.hengxin.aioa.ui

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitBrandMark
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PAGE_MAX
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.ProxyCore
import com.hengxin.aioa.net.ProxyDemand
import com.hengxin.aioa.ui.chat.RoomApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val BRAND_SP = 28
private const val TAG_SP = 15
private const val NOTE_SP = 12
private val BRAND = 40.dp
private val TOP = 48.dp
private val GAP = 16.dp

/** 打开系统设置页的入口, 由 Activity 提供 (需要 startActivity 与 MIUI 专用页面)。 */
class SystemActions(
    val battery: () -> Unit,
    val appSettings: () -> Unit,
    val notificationSettings: () -> Unit,
    // 要通知权限 (安卓 13 起弹系统框, 拒绝过或更早的系统进通知设置); 再打开推送引导 (#322)
    val notifyPermission: () -> Unit,
    val pushGuide: () -> Unit,
)

/**
 * S15 首次连接: 品牌 + 一句定位 → 服务器 → [粘贴邀请链接] → 账号 → [连接] (本屏唯一的实心件)。
 * 扫码要相机与解码库, 还没接, 先只给粘贴; 代理订阅收在折叠段里。连上后弹一次推送引导 (通知与电池白名单, #322), 之后在 "我" → 系统 里设。
 */
@Composable
fun SettingsScreen(model: SettingsModel, presetInvite: String = "", onSaved: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var name by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var invite by remember(presetInvite) { mutableStateOf(presetInvite) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    val connect: () -> Unit = connect@{
        if (model.server.isBlank() || name.isBlank() || password.isEmpty()) {
            message = "请填写服务器, 用户名和密码"
            return@connect
        }
        // 登录请求经 Net 读已保存的配置: 先保存, 填了订阅等代理起来再登录
        if (model.dirty() && !model.save()) {
            message = model.proxyMessage.ifEmpty { "保存失败" }
            return@connect
        }
        busy = true
        message = ""
        scope.launch {
            val r = withContext(Dispatchers.IO) {
                if (model.subscription.isNotBlank() && ProxyCore(context).available && !ProxyDemand.ensure(context)) return@withContext null
                if (invite.isBlank()) Auth.login(context, model.server, name, password)
                else Auth.join(context, model.server, RoomApi.codeOf(invite) ?: invite, name, password)
            }
            busy = false
            when {
                r == null -> message = "代理没有启动成功, 检查订阅链接后再试"
                r.session == null -> message = r.error ?: "登录失败"
                else -> onSaved()
            }
        }
    }
    Box(Modifier.fillMaxSize().background(c.page).safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = PAGE_MAX).fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = TOP, bottom = GAP),
            verticalArrangement = Arrangement.spacedBy(GAP),
        ) {
            Column(Modifier.padding(bottom = GAP), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                KitBrandMark(size = BRAND)
                Text("AIOA", c.text, BRAND_SP, weight = FontWeight.SemiBold)
                Text("一条总线, 人与 Agent 都在上面", c.textSecondary, TAG_SP)
            }
            Field(
                model.server, { model.server = it }, Modifier.fillMaxWidth(), label = "服务器", placeholder = "https://oa.example.com",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("粘贴邀请链接", {
                    val got = pasteInvite(context)
                    if (got == null) message = "剪贴板里没有邀请链接"
                    else {
                        got.first?.let { model.server = it }
                        invite = got.second
                        message = ""
                    }
                }, variant = HxButtonVariant.Secondary, icon = "link")
            }
            Field(name, { name = it }, Modifier.fillMaxWidth(), label = "用户名", placeholder = "例如 Heng_Xin")
            Field(password, { password = it }, Modifier.fillMaxWidth(), label = "密码", placeholder = "至少 8 位", visualTransformation = PasswordVisualTransformation())
            Field(invite, { invite = it }, Modifier.fillMaxWidth(), label = "邀请码 (新账号)", placeholder = "已有账号留空", hint = "填了就用邀请码注册新账号, 有的需要管理员审批。")
            KitFold("代理 (可选)", if (model.subscription.isBlank()) "直连" else "已填订阅") {
                Column(Modifier.padding(start = GAP, end = GAP, bottom = GAP)) {
                    Field(model.subscription, { model.subscription = it }, Modifier.fillMaxWidth(), label = "订阅链接", placeholder = "留空则直连", hint = "连接时先启动代理内核并拉取订阅, 登录也走代理。")
                }
            }
            if (message.isNotEmpty()) Paragraph(message, c.danger, NOTE_SP)
            HxButton(if (busy) "连接中..." else "连接", connect, Modifier.fillMaxWidth(), size = HxButtonSize.Lg, enabled = !busy, loading = busy)
        }
    }
}

/** 剪贴板里的邀请: hxaioa://join?server=..&code=.. 给 (服务器, 邀请码), 只有邀请码时服务器为空; 都没有为 null。 */
private fun pasteInvite(context: Context): Pair<String?, String>? {
    val text = context.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }
        ?.getItemAt(0)?.coerceToText(context)?.toString()?.trim().orEmpty()
    if (text.isEmpty()) return null
    val uri = runCatching { Uri.parse(text) }.getOrNull()
    if (uri?.scheme == Constants.APP_SCHEME && uri.host == Constants.JOIN_HOST) {
        val code = uri.getQueryParameter(Constants.QUERY_CODE)?.ifEmpty { null } ?: return null
        return uri.getQueryParameter(Constants.QUERY_SERVER)?.ifEmpty { null } to code
    }
    return RoomApi.codeOf(text)?.let { null to it }
}
