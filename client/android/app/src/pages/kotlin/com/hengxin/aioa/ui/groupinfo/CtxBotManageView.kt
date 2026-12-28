package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CheckItem
import com.hengxin.hxui.FlatSwitch
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatarEdit
import com.hengxin.aioa.kit.KitEntityHead
import com.hengxin.aioa.kit.KitEntitySize
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitPicked
import com.hengxin.hxui.KitOverlay
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.hxui.Text
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxGrantTarget

private const val TARGET_AUTO = "自动 (同名匹配)"
private const val TARGET_SUB = "改目标会重置它的会话"
private const val ACCOUNT = "接的账号"

/** 群资料里我接入的 Agent 管理弹层的画法 (#641), 数据与动作由 App 侧 CtxBotManage 接。 */
private const val AVATAR_LABEL = "Agent 头像"
private const val AVATAR_HINT = "点头像看大图并更换, 长按直接换; 全群看到同一张"
private const val AVATAR_RESET = "头像恢复默认"
private const val NAME_LABEL = "名称 (只在它读的群里判重名)"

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
    // 桥接且记了网关账号 (#811): 出 重置 一行
    val canReset: Boolean = false,
    // 名称框里的原名 (#1252, 不带重名后缀); 空时用 name
    val label: String = "",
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
    // 头像 (#711): face 是服务端解析好的画法, onAvatar 是接入人换图, onUnface 是恢复默认: 只在设过图 (face.avatar 有值) 时传, 没设图不出这个按钮
    face: Face = Face.Agent(null),
    onAvatar: (suspend (KitPicked) -> Unit)? = null,
    onUnface: (() -> Unit)? = null,
    onReset: () -> Unit = {},
    // 权限编辑与变更记录 (#882): 只有颁发人才传, 为 null 不出这一段
    perms: CtxPermsData? = null,
    onPermToggle: (String) -> Unit = {},
    onPermSave: () -> Unit = {},
    // 名称就地改 (#1252, 点头像直接进的设置也能改名): 服务端 canEdit 才传, 为 null 不出名称框
    onRename: (suspend (String) -> Unit)? = null,
    // 补授工作区 (#1692 #1726): 颁发人且有在线 hxoa 接入时才传, 为 null 不出这一行
    onWorkspaces: (() -> Unit)? = null,
    // 替换为… (#2153): 接了网关账号的才有, 为 null 不出这个按钮
    onReplace: (() -> Unit)? = null,
) {
    val nameOf = { t: CtxGrantTarget ->
        data.targets.firstOrNull { it.target.gateway == t.gateway && it.target.agentId == t.agentId }
            ?.let { "${it.gatewayName} / ${it.label}" } ?: "${t.gateway} / ${t.agentId}"
    }
    KitOverlay(onClose) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // 开关点了即生效, 没有 "取消" (同 Web: 右上 ✕ + 底部 完成)
            KitEntityHead("管理${data.name}", sub = "${data.kindTitle} · ${data.issuer} 接入", end = { HxButton(onClick = onClose, icon = "x", variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm) }) {
                KitAvatarEdit(face, KitEntitySize.Card.face, AVATAR_LABEL, onSave = onAvatar, seed = data.name, badge = true)
            }
            if (onAvatar != null) Text(AVATAR_HINT, Aioa.colors.textSecondary, 12)
            onRename?.let { save ->
                com.hengxin.hxui.KitInlineEdit(data.label.ifEmpty { data.name }, save, Modifier.fillMaxWidth(), label = NAME_LABEL, validate = { com.hengxin.aioa.proto.AgentConnect.nameError(it).ifEmpty { null } })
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
                if (data.cloud) KitRow(AgentKinds.ARCHIVE, AgentKinds.ARCHIVE_SUB, subLines = 2, end = { FlatSwitch(data.archive, !busy, Aioa.colors.info) { onFlip(it) } })
                if (data.cloud) FeedReplyRow(data.feed, !busy, onFeed)
                if (data.canReset) KitRow(AgentKinds.BRIDGE_RESET, AgentKinds.BRIDGE_RESET_SUB, subLines = 2, end = { HxButton(AgentKinds.BRIDGE_RESET, onClick = onReset, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, enabled = !busy) })
            }
            perms?.let { CtxPermsSection(it, busy, onPermToggle, onPermSave) }
            onWorkspaces?.let { open ->
                KitRowGroup {
                    KitRow(com.hengxin.aioa.ui.hxoa.HxoaGrantText.SECTION_TITLE, com.hengxin.aioa.ui.hxoa.HxoaGrantText.SECTION_SUB, subLines = 2, end = { HxButton(com.hengxin.aioa.ui.hxoa.HxoaGrantText.BUTTON, onClick = open, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, enabled = !busy) })
                }
            }
            if (err.isNotEmpty()) KitNotice(err, KitTone.Danger)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                onUnface?.let { HxButton(AVATAR_RESET, onClick = it, variant = HxButtonVariant.Secondary, enabled = !busy) }
                onReplace?.let { HxButton(com.hengxin.aioa.proto.AgentReplaces.MENU_LABEL, onClick = it, variant = HxButtonVariant.Secondary, enabled = !busy) }
                HxButton("完成", onClose)
            }
        }
    }
}

/** 回复按信息流展示 (#710): 用户触发的 Agent 管理弹层与定时巡群的设置页共用这一行, 点了即生效; 开态蓝轨 (同 Web SWITCH_ON)。 */
@Composable
fun FeedReplyRow(on: Boolean, enabled: Boolean, onFlip: (Boolean) -> Unit) =
    KitRow(AgentKinds.FEED, AgentKinds.FEED_SUB, subLines = 2, end = { FlatSwitch(on, enabled, Aioa.colors.info) { onFlip(it) } })
