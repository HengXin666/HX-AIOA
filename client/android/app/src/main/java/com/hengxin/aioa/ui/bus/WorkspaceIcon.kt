package com.hengxin.aioa.ui.bus

import android.content.Context
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.R
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.WsIconChoice
import com.hengxin.aioa.kit.WsIconPicker
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.SpaceIconImport
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.settings.WORKSPACE_SETTINGS_TITLE
import kotlinx.coroutines.launch

// 工作区图标 (#399, 主人 2026-12-05 "工作区自己要有图标, 并且图标是可以设置的"): 字段在协议 WorkspaceView.icon, PATCH /workspaces/{id} 改;
// 候选是仓库头像 (看板娘 12 张, 选了按内容哈希上传成 img:<id>, 重复选不多存) 或自己上传的图; 恢复默认 = 清掉字段, 行上回到吉祥物。

private val MASCOTS = intArrayOf(
    R.drawable.ca_avatar_01, R.drawable.ca_avatar_02, R.drawable.ca_avatar_03, R.drawable.ca_avatar_04,
    R.drawable.ca_avatar_05, R.drawable.ca_avatar_06, R.drawable.ca_avatar_07, R.drawable.ca_avatar_08,
    R.drawable.ca_avatar_09, R.drawable.ca_avatar_10, R.drawable.ca_avatar_11, R.drawable.ca_avatar_12,
)
private const val UPLOAD_KEY = "#upload"
private const val RESET_KEY = "#reset"

private fun mascotBytes(context: Context, i: Int): ByteArray = context.resources.openRawResource(MASCOTS[i]).use { it.readBytes() }

/** 工作区行的 ⋯ / 长按: 换图标, 工作区设置 (服务端给了 manage 才有这一行)。 */
@Composable
fun WorkspaceMenu(view: ProjectsView, id: String, close: () -> Unit, onIcon: () -> Unit, onSettings: (String) -> Unit) {
    val w = view.workspaces.firstOrNull { it.id == id } ?: return
    val actions = buildList {
        if (w.manage) add(SheetAction("image", "换图标", "仓库头像或上传图片") { close(); onIcon() })
        if (w.manage) add(SheetAction("sliders-horizontal", WORKSPACE_SETTINGS_TITLE, "成员, 谁能新建项目, 待审批") { close(); onSettings(id) })
    }
    ActionSheet(w.name, actions, close)
}

/** 换图标弹层: 点候选或上传后立即写服务端, 成功就关; 失败写在弹层里。 */
@Composable
fun WorkspaceIconSheet(chat: ChatModel, id: String, close: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext
    val scope = rememberCoroutineScope()
    val view by chat.projects.view.collectAsState()
    var busy by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    val choices = remember {
        MASCOTS.indices.map { i -> WsIconChoice("$i", BitmapFactory.decodeResource(context.resources, MASCOTS[i])?.asImageBitmap()) }
    }
    val apply: (String, suspend () -> Result<String?>) -> Unit = { key, ref ->
        busy = key
        err = null
        scope.launch {
            ref().mapCatching { ProjectApi.setWorkspaceIcon(app, id, it).orThrow() }
                .onSuccess { chat.projects.refresh(); close() }
                .onFailure { err = "没换成: ${it.message ?: "上传失败"}" }
            busy = null
        }
    }
    val upload = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) apply(UPLOAD_KEY) { SpaceIconImport.import(app, uri) }
    }
    val w = view.workspaces.firstOrNull { it.id == id } ?: return
    Sheet(close) {
        WsIconPicker(
            w.name, w.icon.orEmpty(), choices, busy, err,
            onChoice = { k -> apply(k) { SpaceIconImport.upload(app, mascotBytes(app, k.toInt())) } },
            onUpload = { upload.launch(SpaceIconImport.MIMES) },
            onReset = if (w.icon != null) ({ apply(RESET_KEY) { Result.success(null) } }) else null,
        )
    }
}
