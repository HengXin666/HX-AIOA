package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTextSize
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.F_ACCESS
import com.hengxin.aioa.proto.F_NAME
import com.hengxin.aioa.proto.F_ROLE
import com.hengxin.aioa.proto.F_USER
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectMember
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.ProjectStatus
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.addMemberFields
import com.hengxin.aioa.proto.projectFields
import com.hengxin.aioa.proto.projectMembers
import com.hengxin.aioa.proto.roleLabel
import com.hengxin.aioa.proto.wireOf
import com.hengxin.aioa.ui.ChatModel
import kotlinx.coroutines.launch

/**
 * 项目设置 (#310, 推入): 名称与可见性, 成员与项目管理员, 删项目。能不能改只看服务端给的 manage;
 * 报错 (403 / 409) 写在页内。域, 移动群, 项目邀请码另做。
 */
@Composable
fun ProjectSettingsPage(chat: ChatModel, id: String, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val p = view.project(id)
    val names = rememberUserNames(chat)
    var members by remember(id) { mutableStateOf<List<ProjectMember>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var form by remember(p?.name, p?.access) { mutableStateOf(mapOf<String, Any>(F_NAME to p?.name.orEmpty(), F_ACCESS to (p?.access ?: ProjectAccess.WORKSPACE).wire)) }
    var add by remember { mutableStateOf(mapOf<String, Any>(F_USER to "", F_ROLE to ProjectRole.MEMBER.wire)) }
    var openRow by remember { mutableStateOf<String?>(null) }
    val reload: () -> Unit = { scope.launch { val r = ProjectApi.members(context, id); if (r.error == null) members = projectMembers(r.body) else error = r.error } }
    // 跑一个动作: 报错留在页上; 成功后重取成员, 项目视图随增量帧回来 (这里也补拉一次)
    val act: (suspend () -> ApiReply, () -> Unit, () -> Unit) -> Unit = { call, done, ok ->
        scope.launch {
            val r = call()
            done()
            error = r.error
            if (r.error == null) { chat.projects.refresh(); reload(); ok() }
        }
    }
    LaunchedEffect(id) { reload() }

    KitPage(PROJECT_SETTINGS_TITLE, subtitle = p?.name, onBack = back) {
        if (p == null) return@KitPage KitQuiet("项目已删除, 或你已看不到它。")
        error?.let { KitNotice(it, KitTone.Danger, title = "没做成") }
        if (p.status == ProjectStatus.PENDING) KitNotice("工作区管理员通过后, 项目才对其他人可见。", KitTone.Warning, title = PENDING_LABEL)
        KitBlock("基本") {
            if (!p.manage) KitFacts(listOf(KitFact("名称", p.name), KitFact("可见性", accessLabel(p.access))))
            else KitForm(projectFields(), form, { k, v -> form = form + (k to v) }) {
                val access = wireOf<ProjectAccess>(form[F_ACCESS]?.toString()) ?: p.access
                val name = form[F_NAME].toString().trim()
                KitActions(listOf(KitButton("保存", KitTone.Primary) { done ->
                    act({ ProjectApi.update(context, id, name, access) }, done) {}
                }), small = true)
            }
        }
        KitBlock("成员", count = members?.size ?: 0) {
            val list = members
            if (list == null) KitQuiet("加载中")
            list?.forEachIndexed { i, m ->
                val other = if (m.role == ProjectRole.ADMIN) ProjectRole.MEMBER else ProjectRole.ADMIN
                KitRow(
                    names[m.uid] ?: m.uid, m.uid, divider = i > 0, value = roleLabel(m.role),
                    valueTone = if (m.role == ProjectRole.ADMIN) KitTone.Primary else KitTone.Muted,
                    open = if (p.manage) openRow == m.uid else null,
                    onClick = if (p.manage) ({ openRow = m.uid.takeIf { it != openRow } }) else null,
                ) {
                    KitActions(listOf(
                        KitButton(if (other == ProjectRole.ADMIN) "设为项目管理员" else "设为成员") { done -> act({ ProjectApi.setRole(context, id, m.uid, other) }, done) {} },
                        KitButton("移出项目", KitTone.Danger, confirm = "确定把 ${names[m.uid] ?: m.uid} 移出项目?") { done ->
                            act({ ProjectApi.removeMember(context, id, m.uid) }, done) { openRow = null }
                        },
                    ), small = true)
                }
            }
            if (p.manage) KitForm(addMemberFields(), add, { k, v -> add = add + (k to v) }) {
                val user = add[F_USER].toString().trim()
                val role = wireOf<ProjectRole>(add[F_ROLE]?.toString()) ?: ProjectRole.MEMBER
                KitActions(listOf(KitButton("拉进项目", icon = "plus") { done ->
                    if (user.isEmpty()) { error = "先填用户名"; done() } else act({ ProjectApi.addMember(context, id, user, role) }, done) { add = add + (F_USER to "") }
                }), small = true)
            }
        }
        if (p.manage) KitBlock("删除项目") {
            KitText("成员, 域与项目邀请码一起删掉, 群回到未归类。", size = KitTextSize.S)
            KitActions(listOf(KitButton("删除项目", KitTone.Danger, confirm = "确定删除 ${p.name}?") { done ->
                act({ ProjectApi.delete(context, id) }, done, back)
            }), small = true)
        }
    }
}
