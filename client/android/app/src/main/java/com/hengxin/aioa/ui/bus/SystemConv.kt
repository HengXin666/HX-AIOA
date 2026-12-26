package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.padding
import com.hengxin.hxui.KitQuiet
import android.content.Context
import android.os.PowerManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.CONV_AVATAR
import com.hengxin.aioa.kit.ConvLine
import com.hengxin.aioa.kit.ConvRow
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.PageFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.SystemActions
import com.hengxin.aioa.ui.agents.agentAlerts
import com.hengxin.aioa.ui.agents.rememberNow
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.chat.lookFace
import com.hengxin.hxui.Icons
import com.hengxin.aioa.proto.SenderLook
import com.hengxin.aioa.update.AutoUpdate
import kotlinx.coroutines.delay

const val SYSTEM_TITLE = "系统"
// 白名单是否已开: 从设置页回来后要重读, 半分钟看一次够了
private const val POWER_TICK_MS = 30_000L

/** "系统" 会话里的一条 (S16): 客户端汇总的本地提示, 一条一张卡 + 一个动作。不进需要我, 不挂角标。 */
data class SystemItem(val id: String, val title: String, val text: String, val tone: KitTone, val action: String, val run: () -> Unit)

/** 当前全部系统提示: 新版本, 电池白名单, 操作没发出, 要本人动手的 Agent 接入错误 (点开直达那个群的那个 Agent)。 */
@Composable
fun rememberSystemItems(chat: ChatModel, actions: SystemActions, openAgent: (group: String, keyId: String) -> Unit): List<SystemItem> {
    val context = LocalContext.current
    val ready by AutoUpdate.ready.collectAsState()
    val whitelisted by produceState(ignoresBattery(context)) { while (true) { delay(POWER_TICK_MS); value = ignoresBattery(context) } }
    val now = rememberNow()
    val out = ArrayList<SystemItem>()
    ready?.let { r -> out += SystemItem("update", "新版本 ${r.versionName} 已下载", r.lines.firstOrNull()?.text.orEmpty(), KitTone.Primary, "更新") { AutoUpdate.install(context) } }
    if (!whitelisted) out += SystemItem("battery", "电池优化没关", "后台推送可能被系统推迟, 关掉后才能做到 3 秒内到达。", KitTone.Warning, "去设置", actions.battery)
    chat.feed.notice?.let { n -> out += SystemItem("notice", "提示", n, KitTone.Warning, "知道了") { chat.feed.dismissNotice() } }
    val g = chat.groups
    agentAlerts(g.directory.metas.values, now) { g.presence.listening(it, now) }.forEach { x ->
        out += SystemItem("agent:${x.channel}:${x.agent.keyId}", x.title, "${MentionOps.agentName(x.agent)} · ${x.group}", KitTone.Danger, "看 Agent") { openAgent(x.channel, x.agent.keyId) }
    }
    return out
}

private fun ignoresBattery(context: Context): Boolean =
    runCatching { context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName) }.getOrDefault(true)

/** 总线里的 "系统" 一行: 与会话行同一种 ConvRow, 头像与 "系统通知" 群同一个图形 (#859, 切点 ui.sender.face, 不画齿轮), 条数是未读胶囊。 */
@Composable
fun SystemRow(items: List<SystemItem>, onOpen: () -> Unit) {
    val face = lookFace(SenderLook.of(Icons.names::contains, channel = SenderLook.SYSTEM), null, null)
    ConvRow(ConvLine(SYSTEM_TITLE, items.firstOrNull()?.title.orEmpty(), "", items.size), { com.hengxin.aioa.kit.KitAvatar(SYSTEM_TITLE, CONV_AVATAR, face) }, onClick = onOpen)
}

/** 系统会话页: 每条一张中性卡, 语义色只在图标与标题上。 */
@Composable
fun SystemPage(items: List<SystemItem>, onBack: () -> Unit) {
    PageFrame(SYSTEM_TITLE, onBack) {
        if (items.isEmpty()) KitQuiet("没有系统提示", Modifier.padding(16.dp), icon = "bell")
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items.forEach { item ->
                KitNotice(item.text, item.tone, title = item.title, action = { HxButton(item.action, item.run, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm) })
            }
        }
    }
}
