package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.TopBarRound
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.Sheet
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.ui.copyTo
import kotlinx.coroutines.launch

// 账号信息 (#187, 对照 Web AccountInfo.tsx), 手机上是底部抽屉: 头像 (点一下换, 选择器默认收起), 邮箱可复制,
// 套餐与额度, 出口 IP (随机换一个可用的), 本账号最近的回复
private const val PICK_COLS = 4
private const val MINE_N = 5

internal suspend fun rotateIp(api: CloudAgentApi, gateway: String, accountId: String): Pair<CaProxy?, String> =
    runCatching { api.rotateProxy(gateway, accountId) }.fold(
        { r -> r.proxy to "已换到 ${proxyText(r.proxy)}" + if (r.removed > 0) ", 清掉 ${r.removed} 个失效节点" else "" },
        { e -> null to (e.message ?: "换 IP 失败") },
    )

@Composable
private fun InfoCard(title: String, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Card {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, c.textSecondary, 13, Modifier.weight(1f), weight = FontWeight.Medium)
            action?.invoke()
        }
        content()
    }
}

@Composable
internal fun AccountInfoSheet(
    api: CloudAgentApi, gateway: String, account: CaAccount, quota: CaQuotaEntry?, runs: List<CaRun>,
    onRefreshQuota: () -> Unit, onOpenRun: (CaRun) -> Unit, onClose: () -> Unit,
) {
    val c = Aioa.colors
    val context = LocalContext.current
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var proxy by remember(account.id) { mutableStateOf<CaProxy?>(null) }
    var proxyErr by remember(account.id) { mutableStateOf(false) }
    var rotating by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    LaunchedEffect(gateway, account.id) {
        runCatching { api.proxy(gateway, account.id) }.onSuccess { proxy = it }.onFailure { proxyErr = true }
    }
    val current = CaAvatars.index(context, account.id)
    Sheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Card {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.clip(CircleShape).pressable { picking = !picking }) { AvatarImage(current, 64.dp) }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(account.name.ifEmpty { account.label }, c.text, 17, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
                            if (account.status.isNotEmpty()) SoftTag(account.status, statusColor(account.status))
                        }
                        account.sessionTitle?.let { Text("当前会话: $it", c.textSecondary, 12) }
                        Text("ID ${account.id}", c.textSecondary, 12)
                    }
                }
                if (account.email.isNotEmpty()) Row(
                    Modifier.fillMaxWidth().pointerTap { copyTo(context, clip, account.email, "邮箱") }.padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    GlassGlyph("at-sign")
                    Text(account.email, c.text, 15, Modifier.weight(1f))
                    Icon("copy", c.textSecondary, 16.dp)
                }
                if (picking) AvatarPicker(current) { i -> CaAvatars.set(context, account.id, i); picking = false }
            }
            InfoCard("套餐与额度", action = {
                TopBarRound("refresh-cw", false, "刷新额度", onRefreshQuota)
            }) { AccountQuota(quota != null, quota?.q) }
            InfoCard("出口 IP") {
                if (proxy == null && !proxyErr) KitLoading(inline = true) else Text(proxy?.let(::proxyText) ?: "取不到当前代理", c.text, 13)
                HxButton(if (rotating) "探测可用节点中" else "随机换一个可用 IP", {
                    rotating = true
                    scope.launch {
                        val (p, msg) = rotateIp(api, gateway, account.id)
                        p?.let { proxy = it; proxyErr = false }
                        Capsule.show(msg)
                        rotating = false
                    }
                }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "repeat", enabled = !rotating)
            }
            val mine = runs.filter { it.accountId == account.id }.take(MINE_N)
            if (mine.isNotEmpty()) InfoCard("最近的回复") {
                mine.forEach { r ->
                    Row(Modifier.fillMaxWidth().pointerTap { onOpenRun(r) }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(r.text, c.text, 15)
                            Text(when0(r.at) + (r.error?.let { " · $it" } ?: ""), c.textSecondary, 12)
                        }
                        SoftTag(RUN_TEXT[r.status] ?: r.status, runColor(r.status))
                    }
                }
            }
        }
    }
}

@Composable
private fun AvatarPicker(current: Int, onPick: (Int) -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        (0 until AVATAR_COUNT).chunked(PICK_COLS).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                row.forEach { i -> Box(Modifier.clip(CircleShape).pressable { onPick(i) }) { AvatarImage(i, 52.dp, selected = i == current) } }
            }
        }
    }
}
