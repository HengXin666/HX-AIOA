package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitOverlay
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxGrantTarget

private const val TARGET_AUTO = "自动 (同名匹配)"
private const val TARGET_SUB = "改目标会重置它的会话"
private const val ACCOUNT = "接的账号"

/** 群资料里我接入的 Agent 管理弹层的画法 (#641), 数据与动作由 App 侧 CtxBotManage 接。 */
data class CtxBotManageData(
    val name: String,
    val kindTitle: String,
    val issuer: String,
    val cloud: Boolean,
    val targets: List<ConnectTarget>,
    val target: CtxGrantTarget?,
    val archive: Boolean,
    // 回复按信息流展示 (#710), 默认开
    val feed: Boolean = true,
)

@Composable
fun CtxBotManageView(
    data: CtxBotManageData,
    busy: Boolean = false,
    err: String = "",
    onClose: () -> Unit,
    onPick: (CtxGrantTarget?) -> Unit,
    onFlip: (Boolean) -> Unit,
    onFeed: (Boolean) -> Unit = {},
) {
    val nameOf = { t: CtxGrantTarget ->
        data.targets.firstOrNull { it.target.gateway == t.gateway && it.target.agentId == t.agentId }
            ?.let { "${it.gatewayName} / ${it.label}" } ?: "${t.gateway} / ${t.agentId}"
    }
    KitOverlay(onClose) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // 开关点了即生效, 没有 "取消" (同 Web: 右上 ✕ + 底部 完成)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("管理${data.name}", Aioa.colors.text, 17, weight = FontWeight.SemiBold)
                    Text("${data.kindTitle} · ${data.issuer} 接入", Aioa.colors.textSecondary, 12)
                }
                HxButton(onClick = onClose, icon = "x", variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm)
            }
            KitRowGroup {
                MenuRow(
                    title = ACCOUNT,
                    value = data.target?.let(nameOf) ?: TARGET_AUTO,
                    meta = TARGET_SUB,
                    enabled = !busy && data.targets.isNotEmpty(),
                ) { close ->
                    CheckItem(TARGET_AUTO, checked = data.target == null, onClick = { close(); onPick(null) })
                    data.targets.forEach { t ->
                        CheckItem(
                            ConnectWs.targetLabel(t),
                            checked = data.target?.let { it.gateway == t.target.gateway && it.agentId == t.target.agentId } == true,
                            onClick = { close(); onPick(t.target) },
                        )
                    }
                }
                if (data.cloud) KitRow(AgentKinds.ARCHIVE, AgentKinds.ARCHIVE_SUB, subLines = 2, end = { FlatSwitch(data.archive, !busy) { onFlip(it) } })
                if (data.cloud) FeedReplyRow(data.feed, !busy, onFeed)
            }
            if (err.isNotEmpty()) KitNotice(err, KitTone.Danger)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                HxButton("完成", onClose)
            }
        }
    }
}

/** 回复按信息流展示 (#710): 用户触发的 Agent 管理弹层与定时巡群的设置页共用这一行, 点了即生效。 */
@Composable
fun FeedReplyRow(on: Boolean, enabled: Boolean, onFlip: (Boolean) -> Unit) =
    KitRow(AgentKinds.FEED, AgentKinds.FEED_SUB, subLines = 2, end = { FlatSwitch(on, enabled) { onFlip(it) } })
