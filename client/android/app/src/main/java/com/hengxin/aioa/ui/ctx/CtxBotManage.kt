package com.hengxin.aioa.ui.ctx

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitOverlay
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxGrantTarget
import kotlinx.coroutines.launch

private const val TARGET_AUTO = "自动 (同名匹配)"
private const val TARGET_SUB = "派活发到这个账号的新对话; 改目标会重置它的会话"
private const val ACCOUNT = "接的账号"

/**
 * 群资料里我接入的 Agent 的管理弹层 (#641): 接的账号可改 (改目标视为重置会话), 回复归档开关乐观更新, 失败回滚;
 * 结束不在这里 (行尾那个按钮). 接的账号候选来自已读到的网关与工作区 Agent, 读不到时只写 id.
 */
@Composable
fun CtxBotManage(bot: CtxChatBot, targets: List<ConnectTarget>, onClose: () -> Unit, onChanged: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val scope = rememberCoroutineScope()
    var target by remember(bot.id, bot.target) { mutableStateOf(bot.target) }
    var archive by remember(bot.id, bot.archive) { mutableStateOf(bot.archive != false) }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val id = bot.id.removePrefix(Ctx.MENTION_PREFIX)
    val nameOf = { t: CtxGrantTarget ->
        targets.firstOrNull { it.target.gateway == t.gateway && it.target.agentId == t.agentId }
            ?.let { "${it.gatewayName} / ${it.label}" } ?: "${t.gateway} / ${t.agentId}"
    }
    fun pick(t: CtxGrantTarget?) {
        if (busy) return
        val prev = target
        target = t
        err = ""
        busy = true
        scope.launch {
            api.patchBot(id, t).onSuccess { target = it.target; onChanged() }.onFailure { target = prev; err = it.message ?: "没存上, 已恢复" }
            busy = false
        }
    }
    fun flip(on: Boolean) {
        if (busy) return
        archive = on
        err = ""
        busy = true
        scope.launch {
            api.patchBot(id, archive = on).onSuccess { archive = it.archive != false; onChanged() }.onFailure { archive = !on; err = it.message ?: "没存上, 已恢复" }
            busy = false
        }
    }
    KitOverlay(onClose) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("管理 ${bot.name}", Aioa.colors.text, 17, weight = FontWeight.SemiBold)
            Text("${bot.kind?.title ?: AgentKinds.UNKNOWN} · ${bot.issuer.name} 接入", Aioa.colors.textSecondary, 12)
            KitRowGroup {
                MenuRow(
                    title = ACCOUNT,
                    value = target?.let(nameOf) ?: TARGET_AUTO,
                    meta = TARGET_SUB,
                    enabled = !busy && targets.isNotEmpty(),
                ) { close ->
                    CheckItem(TARGET_AUTO, checked = target == null, onClick = { close(); pick(null) })
                    targets.forEach { t ->
                        CheckItem(
                            ConnectWs.targetLabel(t),
                            checked = target?.let { it.gateway == t.target.gateway && it.agentId == t.target.agentId } == true,
                            onClick = { close(); pick(t.target) },
                        )
                    }
                }
                if (bot.kind == AgentKind.CLOUD_USER) KitRow(AgentKinds.ARCHIVE, AgentKinds.ARCHIVE_SUB, subLines = 2, end = { FlatSwitch(archive, !busy) { flip(it) } })
            }
            if (err.isNotEmpty()) KitNotice(err, KitTone.Danger)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton("完成", onClick = onClose) }
        }
    }
}
