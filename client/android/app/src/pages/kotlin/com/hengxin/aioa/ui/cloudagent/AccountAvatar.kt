package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.MascotAvatar
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarShown
import com.hengxin.aioa.ui.settings.LocalAvatarPhoto
import com.hengxin.aioa.ui.settings.LocalAvatarShown

/**
 * 云 Agent 账号形象 (#187, 头像统一 #2123): 画服务端下发的那张 (列表项 face, 没带就按 acct:<网关>/<账号> 问 [LocalAvatarShown]);
 * 图还没下好, 空 ({}) 与老服务端什么都没下发时按账号 id 画看板娘 (过渡一个版本)。
 */
@Composable
fun CloudAccountAvatar(accountId: String, size: Dp, modifier: Modifier = Modifier, gateway: String? = null, face: AvatarShown? = null) {
    val shown = face ?: gateway?.let { LocalAvatarShown.current(AvatarModel.acct(it, accountId)) }
    val photo = (shown as? AvatarShown.Img)?.let { LocalAvatarPhoto.current(it.id) }
    when {
        photo != null -> KitAvatar(accountId, size, Face.Agent(null, photo), modifier)
        shown is AvatarShown.Builtin -> KitAvatar(accountId, size, Face.Agent(null, null, shown.item), modifier)
        else -> MascotAvatar(accountId, size, modifier)
    }
}
