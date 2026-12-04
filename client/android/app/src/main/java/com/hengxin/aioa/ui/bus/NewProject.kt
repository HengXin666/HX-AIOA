package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.F_ACCESS
import com.hengxin.aioa.proto.F_NAME
import com.hengxin.aioa.proto.F_WORKSPACE
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.creatable
import com.hengxin.aioa.proto.newProjectFields
import com.hengxin.aioa.proto.wireOf
import com.hengxin.aioa.ui.ChatModel
import kotlinx.coroutines.launch

const val NEW_PROJECT_TITLE = "新建项目"

/**
 * 新建项目 (#310, ⊕ 推入): 只列服务端说我能建的工作区 (create 不是 no);
 * 那个工作区要审批时先提示, 建成待审批。报错 (403 / 409) 写在页内。
 */
@Composable
fun NewProjectPage(chat: ChatModel, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    val choices = view.creatable()
    var form by remember { mutableStateOf(mapOf<String, Any>(F_NAME to "", F_ACCESS to ProjectAccess.WORKSPACE.wire)) }
    var error by remember { mutableStateOf<String?>(null) }
    KitPage(NEW_PROJECT_TITLE, onBack = back) {
        if (choices.isEmpty()) return@KitPage KitQuiet("你所在的工作区都不能新建项目。")
        val ws = choices.firstOrNull { it.id == form[F_WORKSPACE] } ?: choices.first()
        val approval = ws.create == CreateOption.APPROVAL
        KitBlock(null) {
            KitForm(newProjectFields(choices), form + (F_WORKSPACE to ws.id), { k, v -> form = form + (k to v) })
            if (approval) KitNotice(APPROVAL_NOTE, KitTone.Warning, title = "${ws.name} 要审批")
            error?.let { KitNotice(it, KitTone.Danger, title = "没建成") }
            val name = form[F_NAME].toString().trim()
            val access = wireOf<ProjectAccess>(form[F_ACCESS]?.toString()) ?: ProjectAccess.WORKSPACE
            KitActions(listOf(KitButton(if (approval) "提交审批" else "建项目", KitTone.Primary, icon = "folder") { done ->
                if (name.isEmpty()) { error = "先填项目名称"; done() } else scope.launch {
                    val r = ProjectApi.create(context, ws.id, name, access)
                    done()
                    error = r.error
                    if (r.error != null) return@launch
                    chat.projects.refresh()
                    Capsule.show(if (approval) "已提交, 等管理员审批" else "已建好 $name")
                    back()
                }
            }))
        }
    }
}
