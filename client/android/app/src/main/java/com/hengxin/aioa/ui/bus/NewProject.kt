package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.proto.APPROVAL_NOTE
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.creatable
import com.hengxin.aioa.ui.ChatModel

const val NEW_PROJECT_TITLE = "新建项目"
private const val APPROVAL_HINT = "要审批"

/**
 * 新建项目 (#310, ⊕ 直接开的对话框): 一个名称输入框, 工作区与可见性两个菜单行, 一个主键。
 * 只列服务端说我能建的工作区 (create 不是 no); 要审批的工作区提示一句, 主键改 "提交审批"。没建成留在框里写原因。
 */
@Composable
fun NewProjectDialog(chat: ChatModel, close: () -> Unit) {
    val context = LocalContext.current
    val view by chat.projects.view.collectAsState()
    val choices = view.creatable()
    var wsId by remember { mutableStateOf<String?>(null) }
    var access by remember { mutableStateOf(ProjectAccess.WORKSPACE) }
    val ws = choices.firstOrNull { it.id == wsId } ?: choices.firstOrNull() ?: return
    val approval = ws.create == CreateOption.APPROVAL
    TextDialog(
        true, NEW_PROJECT_TITLE, "", { name ->
            ProjectApi.create(context, ws.id, name, access).orThrow()
            chat.projects.refresh()
            Capsule.show(if (approval) "已提交, 等管理员审批" else "已建好 $name")
        }, close, label = "项目名称", placeholder = "例如 AI开发", confirmLabel = if (approval) "提交审批" else "新建",
    ) {
        MenuRow("工作区", ws.name) { done ->
            choices.forEach { w -> CheckItem(w.name, w.id == ws.id, { wsId = w.id; done() }, hint = if (w.create == CreateOption.APPROVAL) APPROVAL_HINT else "") }
        }
        MenuRow("可见性", accessLabel(access), meta = accessHint(access)) { done ->
            ProjectAccess.entries.forEach { a -> CheckItem(accessLabel(a), a == access, { access = a; done() }, hint = accessHint(a)) }
        }
        // 对话框里不在琉璃页下: 提示卡显式用琉璃薄涂 (liuliWash), 不落回不透明的深色板
        if (approval) CompositionLocalProvider(LocalLiuli provides true) {
            KitNotice(APPROVAL_NOTE, KitTone.Warning, Modifier.padding(horizontal = 16.dp), title = "${ws.name} $APPROVAL_HINT")
        }
    }
}
