package com.hengxin.aioa.ui.cloudagent

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.MascotAvatar

/** 云 Agent 账号形象 (#187): 页面只读 accountId, 头像由 kit 按账号选看板娘。 */
@Composable
fun CloudAccountAvatar(accountId: String, size: Dp, modifier: Modifier = Modifier) = MascotAvatar(accountId, size, modifier)
