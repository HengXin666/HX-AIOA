package com.hengxin.aioa.ui.bus

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.KitCrop
import com.hengxin.aioa.kit.KitPickOptions
import com.hengxin.aioa.kit.MASCOT_COUNT
import com.hengxin.aioa.kit.rememberKitImagePicker
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.WsIconChoice
import com.hengxin.aioa.kit.WsIconPicker
import com.hengxin.aioa.kit.mascotAsset
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.SpaceIconImport
import com.hengxin.aioa.ui.chat.ActionSheet
import com.hengxin.aioa.ui.chat.SheetAction
import com.hengxin.aioa.ui.settings.WORKSPACE_SETTINGS_TITLE
import kotlinx.coroutines.launch

// 工作区图标 (#399, 主人 2026-12-05 "工作区自己要有图标, 并且图标是可以设置的"), 项目图标 (#411) 与域头像 (#457) 共用一个弹层: 字段在协议 WorkspaceView.icon / ProjectView.icon, PATCH /workspaces/{id} 或 /projects/{id} 改;
// 候选是仓库头像 (看板娘 12 张, 选了按内容哈希上传成 img:<id>, 重复选不多存) 或自己上传的图 (KitImagePicker 裁好, #535); 恢复默认 = 清掉字段, 行上回到 PlaceKind 图形。

private const val UPLOAD_KEY = "#upload"
private const val RESET_KEY = "#reset"

private fun mascotBytes(context: Context, i: Int): ByteArray = context.assets.open(mascotAsset(i)).use { it.readBytes() }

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

/** 工作区换图标弹层。 */
@Composable
fun WorkspaceIconSheet(chat: ChatModel, id: String, close: () -> Unit) {
    val view by chat.projects.view.collectAsState()
    val w = view.workspaces.firstOrNull { it.id == id } ?: return
    IconSheet(chat, w.name, w.icon, { c, icon -> ProjectApi.setWorkspaceIcon(c, id, icon) }, close)
}

/** 项目换图标弹层 (#411), 与工作区同一个选择器。 */
@Composable
fun ProjectIconSheet(chat: ChatModel, id: String, close: () -> Unit) {
    val view by chat.projects.view.collectAsState()
    val p = view.project(id) ?: return
    IconSheet(chat, p.name, p.icon, { c, icon -> ProjectApi.setProjectIcon(c, id, icon) }, close)
}

/** 域换头像弹层 (#457), 与工作区 / 项目同一个选择器; PATCH /projects/{id}/domains/{domain}。 */
@Composable
fun DomainIconSheet(chat: ChatModel, project: String, domain: String, close: () -> Unit) {
    val view by chat.projects.view.collectAsState()
    val d = view.project(project)?.domains?.firstOrNull { it.id == domain } ?: return
    IconSheet(chat, d.name, d.icon, { c, icon -> ProjectApi.setDomainIcon(c, project, domain, icon) }, close)
}

/** 换图标弹层: 点候选或上传后立即写服务端, 成功就关; 失败写在弹层里。 */
@Composable
private fun IconSheet(chat: ChatModel, name: String, icon: String?, save: suspend (Context, String?) -> ApiReply, close: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    val choices = remember {
        (0 until MASCOT_COUNT).map { i -> mascotBytes(context, i).let { b -> WsIconChoice("$i", BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap()) } }
    }
    val apply: (String, suspend () -> Result<String?>) -> Unit = { key, ref ->
        busy = key
        err = null
        scope.launch {
            ref().mapCatching { save(app, it).orThrow() }
                .onSuccess { chat.projects.refresh(); close() }
                .onFailure { err = "没换成: ${it.message ?: "上传失败"}" }
            busy = null
        }
    }
    // #535: 上传走 KitImagePicker (1:1 圆形裁剪, WebP 256)
    val pickImage = rememberKitImagePicker()
    val upload: () -> Unit = {
        scope.launch {
            val img = try {
                pickImage(KitPickOptions(KitCrop.Avatar)).firstOrNull()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                err = "没换成: ${e.message ?: "读不了这张图片"}"
                null
            } ?: return@launch
            apply(UPLOAD_KEY) { SpaceIconImport.upload(app, img.bytes) }
        }
    }
    Sheet(close) {
        WsIconPicker(
            name, icon.orEmpty(), choices, busy, err,
            onChoice = { k -> apply(k) { SpaceIconImport.upload(app, mascotBytes(app, k.toInt())) } },
            onUpload = upload,
            onReset = if (icon != null) ({ apply(RESET_KEY) { Result.success(null) } }) else null,
        )
    }
}
