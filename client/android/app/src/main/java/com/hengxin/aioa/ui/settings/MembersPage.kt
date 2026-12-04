package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.ui.OneRow
import com.hengxin.aioa.ui.RowAction
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTextSize
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.inviteSummary
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val GET = "GET"
private const val POST = "POST"
private const val PATCH = "PATCH"
private const val DELETE = "DELETE"
private const val ROLE_MEMBER = "member"
private const val STATUS_ACTIVE = "active"
private const val STATUS_PENDING = "pending"
private const val STATUS_DISABLED = "disabled"
private const val DEFAULT_HOURS = "72"
private const val MAX_HOURS = 30 * 24
private const val F_ADMIN = "admin"
private const val F_APPROVAL = "approval"
private const val F_HOURS = "hours"

private data class Member(val id: String, val name: String, val display: String, val role: String, val status: String)
private data class Invite(val id: String, val role: String, val expires: Long, val needsApproval: Boolean)

private fun objects(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

private fun parseMembers(body: JSONObject?) = objects(body?.optJSONArray("users")).map {
    Member(it.optString("id"), it.optString("name"), it.optString("display"), it.optString("role"), it.optString("status"))
}

private fun parseInvites(body: JSONObject?) = objects(body?.optJSONArray("invites"))
    .map { Invite(it.optString("id"), it.optString("role"), it.optLong("expires"), it.optBoolean("needsApproval")) }
    .filter { it.expires > System.currentTimeMillis() }

private fun roleText(role: String) = when (role) {
    ROLE_OWNER -> "母号"
    ROLE_ADMIN -> "管理员"
    else -> "成员"
}

private fun statusText(status: String) = when (status) {
    STATUS_PENDING -> "待审批"
    STATUS_DISABLED -> "已停用"
    else -> "正常"
}

private fun clock(ms: Long) = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ms))

// 只能在后台线程调用
private fun call(context: Context, method: String, segments: List<String>, body: JSONObject? = null) =
    Api.call(context, method, segments, body)

/** 成员与邀请: 管理员看成员数, 审批/停用成员, 生成和撤销邀请码。母号可以邀请管理员; 邀请可带工作区 (workspaces 是我管理的, 不含新手村)。 */
@Composable
fun MembersPage(workspaces: List<WorkspaceView>, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val isOwner = remember { Auth.load(context)?.role == ROLE_OWNER }
    var members by remember { mutableStateOf<List<Member>?>(null) }
    var invites by remember { mutableStateOf<List<Invite>>(emptyList()) }
    var message by remember { mutableStateOf("") }
    var form by remember { mutableStateOf(mapOf<String, Any>(F_ADMIN to false, F_APPROVAL to false, F_HOURS to DEFAULT_HOURS)) }
    var code by remember { mutableStateOf("") }
    var wsPicked by remember { mutableStateOf(emptySet<String>()) }
    val c = Aioa.colors

    val reload: () -> Unit = {
        scope.launch {
            val (u, i) = withContext(Dispatchers.IO) {
                call(context, GET, listOf(Constants.USERS_PATH)) to call(context, GET, listOf(Constants.INVITES_PATH))
            }
            u.error?.let { message = it } ?: run { members = parseMembers(u.body) }
            if (i.error == null) invites = parseInvites(i.body)
        }
    }
    // 执行一个管理动作, 成功后刷新列表
    val act: (List<String>, String, JSONObject?, String) -> Unit = { path, method, body, done ->
        scope.launch {
            val r = withContext(Dispatchers.IO) { call(context, method, path, body) }
            message = r.error ?: done
            if (r.error == null) reload()
        }
    }
    LaunchedEffect(Unit) { reload() }

    SettingsPageFrame(SettingsPage.MEMBERS.title, onBack) {
        val list = members
        SettingsGroup("成员", list?.let { "共 ${it.size} 人, 待审批 ${it.count { m -> m.status == STATUS_PENDING }} 人。点右侧操作审批或停用。" }) {
            if (list == null) NoteRow("加载中...", c.textSecondary)
            list?.forEachIndexed { i, m ->
                if (i > 0) RowDivider()
                // 一行一条 (#138): 图标, 名字, 账号与身份压到右边, 最右操作
                val icon = if (m.role == ROLE_MEMBER) "user" else "shield-check"
                val meta = "${m.name} · ${roleText(m.role)}"
                val path = listOf(Constants.USERS_PATH, m.id)
                OneRow(icon, m.display.ifEmpty { m.name }, meta, pad = 16) {
                    when {
                        m.role == ROLE_OWNER -> Text(statusText(m.status), c.textSecondary, 12)
                        m.status == STATUS_PENDING -> RowAction("通过审批") { act(path + "approve", POST, null, "已通过 ${m.name}") }
                        m.status == STATUS_DISABLED -> RowAction("已停用 · 启用") { act(path, PATCH, JSONObject().put("status", STATUS_ACTIVE), "已启用 ${m.name}") }
                        else -> RowAction("停用", danger = true) { act(path, PATCH, JSONObject().put("status", STATUS_DISABLED), "已停用 ${m.name}, 其设备已下线") }
                    }
                }
            }
        }
        // 邀请 (#310): Kit 表单; 工作区只列服务端说我管理的, 新手村总在不用选
        KitBlock("邀请同学", icon = "key-round") {
            KitText("邀请码只能用一次。对方在 App 首次配置页填服务端地址, 邀请码, 自己的用户名和密码即可注册。", size = KitTextSize.S, color = c.textSecondary)
            val fields = buildList {
                if (isOwner) add(KitField(F_ADMIN, "邀请为管理员", KitFieldType.Switch))
                add(KitField(F_APPROVAL, "注册后需要我审批", KitFieldType.Switch))
                add(KitField(F_HOURS, "有效期 (小时)", KitFieldType.Number, placeholder = DEFAULT_HOURS))
            }
            KitForm(fields, form, { k, v -> form = form + (k to if (k == F_HOURS) v.toString().filter(Char::isDigit) else v) })
            if (workspaces.isNotEmpty()) MenuRow("加入工作区", inviteSummary(wsPicked, workspaces)) { _ ->
                workspaces.forEach { w -> CheckItem(w.name, w.id in wsPicked, { wsPicked = if (w.id in wsPicked) wsPicked - w.id else wsPicked + w.id }) }
            }
            KitActions(listOf(KitButton("生成邀请码", KitTone.Primary) { done ->
                val ttl = (form[F_HOURS].toString().toIntOrNull() ?: DEFAULT_HOURS.toInt()).coerceIn(1, MAX_HOURS)
                val body = JSONObject().put("role", if (form[F_ADMIN] == true) ROLE_ADMIN else ROLE_MEMBER).put("ttlHours", ttl)
                    .put("needsApproval", form[F_APPROVAL] == true)
                wsPicked.sorted().takeIf { it.isNotEmpty() }?.let { body.put("workspaces", JSONArray(it)) }
                scope.launch {
                    val r = withContext(Dispatchers.IO) { call(context, POST, listOf(Constants.INVITES_PATH), body) }
                    done()
                    code = r.body?.optString("code").orEmpty()
                    if (code.isNotEmpty()) {
                        clipboard.setText(AnnotatedString(code))
                        message = "邀请码已复制, 发给同学即可"
                        reload()
                    } else message = r.error ?: "生成失败"
                }
            }))
            if (code.isNotEmpty()) {
                KitText(code)
                KitActions(listOf(KitButton("再复制一次") { done -> clipboard.setText(AnnotatedString(code)); message = "已复制"; done() }), small = true)
            }
        }
        if (invites.isNotEmpty()) {
            SettingsGroup("未使用的邀请", "撤销后邀请码立即失效。") {
                invites.forEachIndexed { i, inv ->
                    if (i > 0) RowDivider()
                    OneRow("key-round", roleText(inv.role) + if (inv.needsApproval) " · 需审批" else "", "${clock(inv.expires)} 过期", pad = 16) {
                        RowAction("撤销", danger = true) { act(listOf(Constants.INVITES_PATH, inv.id), DELETE, null, "邀请已撤销") }
                    }
                }
            }
        }
        if (message.isNotEmpty()) SettingsGroup { NoteRow(message, c.textSecondary) }
    }
}
