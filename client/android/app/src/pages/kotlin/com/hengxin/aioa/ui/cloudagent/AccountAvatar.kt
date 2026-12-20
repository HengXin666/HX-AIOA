package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.MascotAvatar

/** 云 Agent 账号的自选头像 (#747, 切点 ui.agent.face 的 core:, 同 Web useCaFace): App 按账号设置 caFaces 取图; 截图与没设时是 null, 画看板娘。 */
val LocalCaPhoto = compositionLocalOf<@Composable (String) -> ImageBitmap?> { { null } }

/** 云 Agent 账号形象 (#187): 页面只读 accountId, 有自选图画图, 否则由 kit 按账号选看板娘。 */
@Composable
fun CloudAccountAvatar(accountId: String, size: Dp, modifier: Modifier = Modifier) {
    val photo = LocalCaPhoto.current(accountId)
    if (photo != null) KitAvatar(accountId, size, Face.Agent(null, photo), modifier) else MascotAvatar(accountId, size, modifier)
}
