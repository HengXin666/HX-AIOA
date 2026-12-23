package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ProjectInvite
import com.hengxin.aioa.proto.projectInviteText

// 复刻 app/.../ui/bus/ProjectInvite.kt (#366): 项目邀请码, 项目内建群, 凭码加入; 假数据照需求例子 (工作区 HX-OA → 项目 开发组)
private val SHOT_INVITE = ProjectInvite("hxp_Q2xhdWRlLWNvZGUtZXhhbXBsZQ", "j:dev", 0, 50)

/** 同 App ProjectInviteGroup 生成后的确认框: 整段 (项目 id + 码), 有效期与次数, 主键复制。 */
@Composable
fun ProjectInviteShot() = Box(Modifier.fillMaxSize()) {
    ProjectSettingsShot()
    Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)))
    val text = projectInviteText("开发组", SHOT_INVITE)
    Box(Modifier.align(Alignment.Center).padding(horizontal = 24.dp)) { KitConfirmPreview("项目邀请码", "$text\n\n12-08 15:20 前有效, 最多 50 人使用。码只显示这一次; 对方在 切换项目 → 右上钥匙 粘贴整段即可加入。", "复制", false) }
}

/** 同 App NewChatDialog: 一个名称输入 + "放进" 菜单行 (从域菜单进来预选该域)。 */
@Composable
fun NewChatShot() = ShotDialog({ ProjectSettingsShot() }) {
    TextDialogBody("新建群", "接口评审", {}, {}, {}, label = "群名称", placeholder = "例如 新闻", confirmLabel = "新建") {
        MenuRow("放进", "后端", lead = { GlassGlyph("tag") }) {}
    }
}

/** 同 App JoinProjectDialog: 切换项目弹层右上钥匙, 粘贴整段。 */
@Composable
fun JoinProjectShot() = ShotDialog({ HomePage(HomeState(Island.Switch)) }) {
    TextDialogBody("凭邀请码加入项目", projectInviteText("开发组", SHOT_INVITE), {}, {}, {}, label = "邀请文字", placeholder = "粘贴对方发来的整段", confirmLabel = "加入")
}
