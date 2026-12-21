package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.CtxPermsEdit
import com.hengxin.aioa.proto.PermsLogRow

/**
 * 管理弹层里的权限一段 (#882): 只给颁发人 (App 侧读到令牌才传); allowed 是这种 Agent 能勾的, picked 是正在编辑的, saved 是服务端现有的;
 * loadErr 非空时只出读失败的一行。保存失败的原因 (服务端 400 原话) 走管理弹层共用的 err 提示条。
 */
data class CtxPermsData(
    val allowed: List<String> = emptyList(),
    val picked: List<String> = emptyList(),
    val saved: List<String> = emptyList(),
    val log: List<PermsLogRow> = emptyList(),
    val loading: Boolean = false,
    val loadErr: String? = null,
    // 变更记录初始展开 (截图用; App 里默认收起)
    val logOpen: Boolean = false,
)

@Composable
fun CtxPermsSection(data: CtxPermsData, busy: Boolean, onToggle: (String) -> Unit, onSave: () -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(CtxPermsEdit.TITLE, c.textSecondary, 12)
            if (!data.loading && data.loadErr == null) HxButton(CtxPermsEdit.SAVE, onClick = onSave, size = HxButtonSize.Sm, enabled = CtxPermsEdit.canSave(data.picked, data.saved, busy))
        }
        when {
            data.loading -> KitLoading(chips = 4)
            data.loadErr != null -> KitQuiet("${CtxPermsEdit.LOAD_FAIL}: ${data.loadErr}", icon = "alert-triangle", tone = KitTone.Danger)
            else -> {
                KitChips(data.allowed, { it in data.picked }, CtxPermsEdit::label, { if (!busy) onToggle(it) }, wrap = true)
                val err = CtxPermsEdit.error(data.picked)
                Paragraph(err ?: CtxPermsEdit.SUB, if (err != null) c.danger else c.textSecondary, 12)
                val rows = CtxPermsEdit.newestFirst(data.log)
                KitFold(CtxPermsEdit.LOG, if (rows.isEmpty()) CtxPermsEdit.LOG_NONE else "${rows.size} 条", initiallyOpen = data.logOpen) {
                    if (rows.isEmpty()) KitQuiet(CtxPermsEdit.LOG_NONE)
                    rows.forEach { r -> KitRow(CtxPermsEdit.change(r.from, r.to), CtxPermsEdit.meta(r), subLines = 2) }
                }
            }
        }
    }
}
