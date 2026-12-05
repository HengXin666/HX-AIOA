// HX-UI: 无对应件。首次连上后的推送引导 (#322): 通知权限与电池优化白名单两行, 可跳过; 去留规则在 PushGuideState。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * 推送引导的去留: 没看过时第一次连上服务端就弹; 完成, 跳过或返回关掉都算看过, 之后不再自己弹;
 * 我 → 系统 → 推送引导 可以再打开, 再关掉不改 "看过"。
 */
data class PushGuideState(val seen: Boolean, val open: Boolean = false) {
    /** 连上服务端: 没看过就打开。 */
    fun onOnline(): PushGuideState = if (seen || open) this else copy(open = true)

    /** 从 我 → 系统 再打开。 */
    fun reopen(): PushGuideState = copy(open = true)

    /** 完成, 跳过, 返回: 关掉并记为看过。 */
    fun close(): PushGuideState = PushGuideState(seen = true, open = false)
}

const val PUSH_GUIDE_TITLE = "让消息及时到达"
private const val INTRO = "推送 3 秒内送达要开通知并加入电池优化白名单。可以先跳过, 之后在 我 → 系统 里再开。"
private const val ON = "已开启"
private const val TODO = "去开启"

/** 推送引导弹层; 返回或下拉关掉同 "跳过"。notify / battery 是当前是否已开, 回到前台时由调用方重读。 */
@Composable
fun PushGuideSheet(notify: Boolean, battery: Boolean, onNotify: () -> Unit, onBattery: () -> Unit, onClose: () -> Unit) {
    Sheet(onClose) { PushGuideBody(notify, battery, onNotify, onBattery, onClose, onClose) }
}

/** 弹层里的内容 (截图测试直接画它)。 */
@Composable
fun ColumnScope.PushGuideBody(notify: Boolean, battery: Boolean, onNotify: () -> Unit, onBattery: () -> Unit, onSkip: () -> Unit, onDone: () -> Unit) {
    val c = Aioa.colors
    SheetHeader(PUSH_GUIDE_TITLE)
    Column(Modifier.padding(horizontal = SHEET_PAD).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Paragraph(INTRO, c.textSecondary, AppleType.FOOTNOTE)
        // 弹层外面不一定在 LiuliPage 里 (引导盖在外壳之上): 行组显式走琉璃薄涂, 随弹层身后的壁纸变
        LiuliPage {
            KitRowGroup {
                GuideRow("通知权限", "新消息和要你处理的事在通知栏提醒, 可直接回复", "bell", notify, onNotify, divider = false)
                GuideRow("电池优化白名单", "后台长连接不被系统断开, 不额外耗电", "shield-check", battery, onBattery, divider = true)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Spacer(Modifier.weight(1f))
            HxButton("跳过", onSkip, variant = HxButtonVariant.Ghost)
            HxButton("完成", onDone)
        }
    }
}

@Composable
private fun GuideRow(title: String, sub: String, icon: String, on: Boolean, onClick: () -> Unit, divider: Boolean) {
    KitRow(
        title, sub, divider = divider,
        value = if (on) ON else TODO,
        valueTone = if (on) KitTone.Success else KitTone.Primary,
        lead = { Icon(icon, Aioa.colors.textSecondary, 20.dp) },
        onClick = if (on) null else onClick,
    )
}
