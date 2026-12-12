package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.proto.Workspace

// 映射行与选择弹层的画法 (#612 P6, 设计第 3 节): App 的 WorkspaceMapping.kt 取数与保存, 这里只按 MappingPick 排版; :ui 的截图测试编这个文件
const val POINT_PROJECT_MAPPING = "ui.project.mapping"
private const val SUB = "群信息里看谁在这个工作区做什么"
private val PAD = 20.dp

/** 菜单里的一项: 不能选时 hint 写原因 (离线, 旧版, 没开 workers)。 */
data class PickItem(val id: String, val name: String, val hint: String, val enabled: Boolean)

/**
 * 弹层此刻的样子: conns / wss 为 null 是还在读 (wss 在没选接入时为空表); conn / ws 是选中的;
 * own 是这一层自己有映射 (底部出 "删除本层映射"); same 是选的与已存的一样 (保存停用);
 * title 带层级 ("工作区映射 · 域 前端"), note 是没有自己的映射时继承自哪 ("现在继承自项目 HX-AIOA")。
 */
data class MappingPick(
    val conns: List<PickItem>? = null,
    val wss: List<PickItem>? = null,
    val conn: String? = null,
    val ws: String? = null,
    val own: Boolean = false,
    val same: Boolean = false,
    val busy: Boolean = false,
    val error: String = "",
    val title: String = Workspace.MAPPING_TITLE,
    val note: String? = null,
    // 继承中且接入是我的: 工作区菜单的占位写 "继承中: HX-AIOA" (同 Web), 原样存会变成本层覆盖
    val wsHint: String? = null,
)

/** "工作区映射" 一行: value 是当前值 (本层的工作区 / 继承自项目 X / 未设置); onOpen 为空时只读 (不是管理员)。 */
@Composable
fun MappingEntryRow(value: String, onOpen: (() -> Unit)?) {
    Point(POINT_PROJECT_MAPPING) {
        KitRow(Workspace.MAPPING_TITLE, SUB, status = value, subLines = 2, lead = { GlassGlyph("folder") }, end = onOpen?.let { { MetaChevron() } }, onClick = onOpen)
    }
}

/** 接入菜单的项 (只列我自己的); 截图里直接摆进菜单卡。 */
@Composable
fun ConnItems(p: MappingPick, pick: (String) -> Unit) = p.conns.orEmpty().forEach { c -> CheckItem(c.name, c.id == p.conn, { pick(c.id) }, hint = c.hint, enabled = c.enabled) }

/** 工作区菜单的项 (没开 workers 的停用并写原因)。 */
@Composable
fun WsItems(p: MappingPick, pick: (String) -> Unit) = p.wss.orEmpty().forEach { w -> CheckItem(w.name, w.id == p.ws, { pick(w.id) }, hint = w.hint, enabled = w.enabled) }

/** 选择弹层的内容: 两个菜单 (接入, 工作区), 保存, 本层有映射时 "删除本层映射"。 */
@Composable
fun MappingSheetBody(p: MappingPick, onConn: (String) -> Unit, onWs: (String) -> Unit, onSave: () -> Unit, onDrop: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        SheetHeader(p.title)
        p.note?.let { Paragraph(it, Aioa.colors.textSecondary, 13, modifier = Modifier.padding(horizontal = PAD, vertical = 4.dp)) }
        val list = p.conns
        when {
            list == null -> KitLoading(Modifier.padding(horizontal = PAD, vertical = 8.dp), rows = 2)
            list.isEmpty() -> KitQuiet(Workspace.NO_CONN, Modifier.padding(horizontal = PAD), icon = "server")
            else -> {
                SheetLabel(Workspace.PICK_LABEL)
                MenuRow(Workspace.PICK_CONN, list.firstOrNull { it.id == p.conn }?.name ?: Workspace.PICK_CONN_NONE, lead = { GlassGlyph("server") }) { shut -> ConnItems(p) { onConn(it); shut() } }
                MenuRow(Workspace.TITLE, p.wss.orEmpty().firstOrNull { it.id == p.ws }?.name ?: p.wsHint ?: Workspace.PICK_WS_NONE, enabled = p.wss != null && p.conn != null, lead = { GlassGlyph("folder") }) { shut -> WsItems(p) { onWs(it); shut() } }
            }
        }
        if (p.error.isNotEmpty()) Paragraph(p.error, Aioa.colors.danger, 13, modifier = Modifier.padding(horizontal = PAD))
        if (!list.isNullOrEmpty()) HxButton(
            Workspace.SAVE, onSave, Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 8.dp), size = HxButtonSize.Lg,
            enabled = p.conn != null && p.ws != null && !p.same, loading = p.busy,
        )
        if (p.own) KitRow(Workspace.DROP, titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = onDrop)
    }
}
