package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.color

// 走势的同步状态 (#2074, 图例黄框): 走势标题下一行靠右一枚标签, 字由 ghTrendSync / ghTrendSyncLabel 算 (照协议);
// 落后时下面一条警告提示带 "立即同步", 部分失败时一条危险提示列出没拿到的部分与 GitHub 原话, 带 "重试"。
private const val STALE_NOTE = "走势没跟上: 实时源这次没连上, 下面是上回的快照, 之后的格子是空的。"
private const val PARTIAL_TAIL = "其余照常更新。"

/** 标签: 正常 同步于 / 落后 停在 · 落后 N 小时 / 部分失败 同步失败 (…) · 上次成功; 时间按设备本地时区。 */
@Composable
fun TrendSyncTag(s: GhTrendSync) {
    if (s.state == GhSyncState.NONE) return
    val c = Aioa.colors
    val tone = when (s.state) {
        GhSyncState.STALE -> KitTone.Warning
        GhSyncState.PARTIAL -> KitTone.Danger
        else -> KitTone.Success
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        KitTagChip(KitTag(ghTrendSyncLabel(s) { ghSyncLocal(it) }, tone), tone.color(c.textSecondary))
    }
}

/** 落后或部分失败时的一条提示; 按钮调现有的手动同步 (GithubState.sync), 同步完页面重取走势。 */
@Composable
fun TrendSyncNotice(s: GhTrendSync, errors: List<GhTrendErr>, syncing: Boolean, sync: () -> Unit) {
    val label = if (syncing) "同步中..." else null
    when (s.state) {
        GhSyncState.STALE -> KitNotice(STALE_NOTE, KitTone.Warning, action = { SyncButton(label ?: "立即同步", syncing, sync) })
        GhSyncState.PARTIAL -> {
            val lines = s.failed.map { p -> "${GH_TREND_PART_LABEL[p] ?: p}没拿到: " + errors.filter { it.part == p }.joinToString("; ") { it.message } }
            KitNotice((lines + PARTIAL_TAIL).joinToString("\n"), KitTone.Danger, title = "同步失败", action = { SyncButton(label ?: "重试", syncing, sync) })
        }
        else -> Unit
    }
}

@Composable
private fun SyncButton(text: String, busy: Boolean, onClick: () -> Unit) {
    HxButton(text, { if (!busy) onClick() }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm)
}
