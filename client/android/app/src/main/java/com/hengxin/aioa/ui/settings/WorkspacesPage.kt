package com.hengxin.aioa.ui.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.CreateProjectMode
import com.hengxin.aioa.proto.F_CREATE
import com.hengxin.aioa.proto.F_NAME
import com.hengxin.aioa.proto.PENDING_LABEL
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.createEditable
import com.hengxin.aioa.proto.createModeField
import com.hengxin.aioa.proto.managed
import com.hengxin.aioa.proto.newWorkspaceFields
import com.hengxin.aioa.proto.pending
import com.hengxin.aioa.proto.wireOf
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.bus.ProjectApi
import com.hengxin.aioa.ui.bus.rememberUserNames
import kotlinx.coroutines.launch

/**
 * 我 → 管理 → 工作区 (#310): 我管理的工作区 (服务端 manage), 每个一块: "谁能新建项目" (新手村不给改), 待审批的项目 (通过 / 驳回);
 * 系统管理员 (母号) 还能新建和删除工作区 (有项目时服务端 409, 报错写在页内)。
 */
@Composable
fun WorkspacesPage(chat: ChatModel, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val names = rememberUserNames(chat)
    val owner = remember { Auth.load(context)?.role == ROLE_OWNER }
    var error by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf(mapOf<String, Any>(F_NAME to "", F_CREATE to CreateProjectMode.ANYONE.wire)) }
    val act: (suspend () -> ApiReply, () -> Unit, () -> Unit) -> Unit = { call, done, ok ->
        scope.launch {
            val r = call()
            done()
            error = r.error
            if (r.error == null) { chat.projects.refresh(); ok() }
        }
    }
    KitPage(SettingsPage.WORKSPACES.title, onBack = onBack) {
        error?.let { KitNotice(it, KitTone.Danger, title = "没做成") }
        if (owner) KitBlock("新建工作区", icon = "plus") {
            KitForm(newWorkspaceFields(), draft, { k, v -> draft = draft + (k to v) }) {
                val name = draft[F_NAME].toString().trim()
                val mode = wireOf<CreateProjectMode>(draft[F_CREATE]?.toString()) ?: CreateProjectMode.ANYONE
                KitActions(listOf(KitButton("建工作区", KitTone.Primary) { done ->
                    if (name.isEmpty()) { error = "先填工作区名称"; done() } else act({ ProjectApi.createWorkspace(context, name, mode) }, done) { draft = draft + (F_NAME to "") }
                }), small = true)
            }
        }
        val list = view.managed()
        if (list.isEmpty()) KitQuiet("你还不管理任何工作区。")
        list.forEach { w ->
            val pend = view.pending(w.id)
            KitBlock(w.name, icon = "folder", count = pend.size) {
                if (w.createEditable()) KitForm(listOf(createModeField()), mapOf(F_CREATE to (w.createProject ?: CreateProjectMode.ANYONE).wire), { _, v ->
                    wireOf<CreateProjectMode>(v.toString())?.takeIf { it != w.createProject }?.let { m -> act({ ProjectApi.setCreateMode(context, w.id, m) }, {}) {} }
                })
                else KitQuiet("新手村禁止新建项目。")
                if (pend.isEmpty()) KitQuiet("没有待审批的项目。")
                pend.forEachIndexed { i, p ->
                    KitRow(p.name, "${names[p.createdBy] ?: p.createdBy} 发起 · ${accessLabel(p.access)}", divider = i > 0, tags = listOf(KitTag(PENDING_LABEL, KitTone.Warning)))
                    KitActions(listOf(
                        KitButton("通过", KitTone.Primary) { done -> act({ ProjectApi.approve(context, p.id, true) }, done) {} },
                        KitButton("驳回", KitTone.Danger, confirm = "驳回会删掉这个申请, 确定?") { done -> act({ ProjectApi.approve(context, p.id, false) }, done) {} },
                    ), small = true)
                }
                if (owner && !w.builtin) KitActions(listOf(KitButton("删除工作区", KitTone.Danger, confirm = "确定删除 ${w.name}? 里面还有项目时删不掉。") { done ->
                    act({ ProjectApi.deleteWorkspace(context, w.id) }, done) {}
                }), small = true)
            }
        }
    }
}
