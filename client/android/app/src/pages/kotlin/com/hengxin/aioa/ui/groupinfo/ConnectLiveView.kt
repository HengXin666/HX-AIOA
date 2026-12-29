package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectStep
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.ui.cloudagent.CloudAccountAvatar
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup

private val CHAT_CORNER = 12.dp
private val AVATAR = 32.dp

/** 接入后实时视图要画的 (#653 #654): 账号名, 头像用的账号 id, 邮箱, 接入进度与额度; 对话由调用方给。 */
data class ConnectLiveData(val account: String, val accountId: String, val email: String?, val steps: List<ConnectStep>, val since: Long?, val quota: ConnectQuota, val gateway: String? = null)

/**
 * 切点 ui.connect.live (#647 #653 #654, 同 Web ConnectLive): 上面一行账号条 (头像, 名称, 与进度同源的状态, 额度, 次要的 "打开完整对话"), 接入进度, 下面就地嵌对话。
 * 对话不画自己的页头 (会话切换, ⋯ 菜单, 连接状态), 免得与进度矛盾; App 传云 Agent 插件的 CloudAgentChat, 截图传同款 kit ChatRoom。
 */
@Composable
fun ConnectLiveView(d: ConnectLiveData, now: Long, onOpen: () -> Unit, modifier: Modifier = Modifier, chat: @Composable (Modifier) -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        KitRowGroup {
            KitRow(
                title = d.account,
                sub = listOfNotNull(ConnectProgress.status(d.steps), d.email).joinToString(" · "),
                tags = quotaTags(d.quota),
                lead = { CloudAccountAvatar(d.accountId, AVATAR, gateway = d.gateway) },
                end = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (d.quota.state == ConnectQuota.State.LOADING) KitLoading(inline = true)
                        // 窄屏收成图标 (#654 盲审): 让出宽度给 状态 · 邮箱, 状态在前, 放不下只省略邮箱
                        HxButton(onClick = onOpen, modifier = Modifier.semantics { contentDescription = ConnectWs.LIVE_OPEN }, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "external-link")
                    }
                },
            )
        }
        ConnectProgressView(d.steps, now, since = d.since)
        Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(CHAT_CORNER))) { chat(Modifier.fillMaxSize()) }
    }
}
