package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.proto.WsBind

// 映射行与选择弹层的画法 (#612 P6, 设计第 3 节; #700 一层多个工作区): App 的 WorkspaceMapping.kt 取数与保存, 这里只按 MappingPick 排版; :ui 的截图测试编这个文件
const val POINT_PROJECT_MAPPING = "ui.project.mapping"
private const val SUB = "群信息里看谁在哪个工作区做什么"
private val PAD = 20.dp

/** 菜单里的一项: 不能选时 hint 写原因 (离线, 旧版, 没开 workers)。 */
data class PickItem(val id: String, val name: String, val hint: String, val enabled: Boolean)

/**
 * 弹层此刻的样子 (#700 一层可绑多个工作区): binds 是这次要存的整张列表; conns / wss 为 null 是还在读 (wss 在没选接入时为空表, 已在列表里的不列);
 * conn / bindNote 是 "添加工作区" 里选中与填的, adding 是添加区展开着 (默认收起, 选中工作区即进列表并收起); own 是这一层自己有映射 (列表删空时 "保存" 换成按层写的删除, level 是这一层); changed 是列表与已存的不同 (否则保存停用);
 * title 带层级 ("工作区映射 · 域 前端"), note 是没有自己的映射时继承自哪 ("现在继承自项目 HX-AIOA")。
 */
data class MappingPick(
    val binds: List<WsBind> = emptyList(),
    val conns: List<PickItem>? = null,
    val wss: List<PickItem>? = null,
    val conn: String? = null,
    val bindNote: String = "",
    val adding: Boolean = false,
    val own: Boolean = false,
    val changed: Boolean = false,
    val busy: Boolean = false,
    val error: String = "",
    val title: String = Workspace.MAPPING_TITLE,
    val note: String? = null,
    val level: MappingLevel = MappingLevel.PROJECT,
)

/** "工作区映射" 一行: value 是当前值 (本层的工作区或个数 / 继承自项目 X / 未设置); onOpen 为空时只读 (不是管理员)。 */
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
fun WsItems(p: MappingPick, pick: (String) -> Unit) = p.wss.orEmpty().forEach { w -> CheckItem(w.name, false, { pick(w.id) }, hint = w.hint, enabled = w.enabled) }

/** 改绑定列表的几个动作: 展开 / 收起添加区, 选接入, 选工作区 (即加入列表), 填用途, 移除第 i 个, 保存, 删除本层的映射, 取消。 */
class MappingActions(
    val onAdding: (Boolean) -> Unit = {},
    val onConn: (String) -> Unit = {},
    val onWs: (String) -> Unit = {},
    val onNote: (String) -> Unit = {},
    val onRemove: (Int) -> Unit = {},
    val onSave: () -> Unit = {},
    val onDrop: () -> Unit = {},
    val onClose: () -> Unit = {},
)

/** 选择弹层的内容: 已绑定的工作区 (每行可移除), "添加工作区" 按钮 (展开后 接入, 用途, 选工作区即加入), 保存 (本层有映射且删空时换成 "删除项目映射" 等), 取消。 */
@Composable
fun MappingSheetBody(p: MappingPick, a: MappingActions) {
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        SheetHeader(p.title)
        Paragraph(p.note ?: Workspace.BINDS_PICK, Aioa.colors.textSecondary, 13, modifier = Modifier.padding(horizontal = PAD, vertical = 4.dp))
        val list = p.conns
        if (list == null) KitLoading(Modifier.padding(horizontal = PAD, vertical = 8.dp), rows = 2) else {
            SheetLabel(Workspace.BINDS_LABEL)
            if (p.binds.isEmpty()) KitQuiet(Workspace.BIND_EMPTY, Modifier.padding(horizontal = PAD), icon = "folder")
            else KitRowGroup(Modifier.padding(horizontal = 12.dp)) {
                p.binds.forEachIndexed { i, b ->
                    KitRow(Workspace.bindTitle(b), b.note.orEmpty(), lead = { GlassGlyph("folder") }, end = { HxButton(onClick = { a.onRemove(i) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm, icon = "x") })
                }
            }
            when {
                list.isEmpty() -> KitQuiet(Workspace.NO_CONN, Modifier.padding(horizontal = PAD), icon = "server")
                p.binds.size >= Workspace.BINDS_MAX -> Paragraph(Workspace.BINDS_FULL, Aioa.colors.textSecondary, 13, modifier = Modifier.padding(horizontal = PAD, vertical = 8.dp))
                !p.adding -> HxButton(Workspace.BIND_ADD, { a.onAdding(true) }, Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 4.dp), variant = HxButtonVariant.Outline, icon = "plus")
                else -> {
                    SheetLabel(Workspace.BIND_ADD)
                    MenuRow(Workspace.PICK_CONN, list.firstOrNull { it.id == p.conn }?.name ?: Workspace.PICK_CONN_NONE, lead = { GlassGlyph("server") }) { shut -> ConnItems(p) { a.onConn(it); shut() } }
                    Field(p.bindNote, { a.onNote(it.take(Workspace.NOTE_MAX)) }, Modifier.padding(horizontal = PAD, vertical = 4.dp), label = Workspace.BIND_NOTE, placeholder = Workspace.BIND_NOTE_PLACEHOLDER, hint = Workspace.BIND_NOTE_HINT)
                    MenuRow(Workspace.TITLE, Workspace.PICK_WS_NONE, enabled = p.wss != null && p.conn != null, lead = { GlassGlyph("folder") }) { shut -> WsItems(p) { a.onWs(it); shut() } }
                    HxButton(Workspace.BIND_ADD_FOLD, { a.onAdding(false) }, Modifier.fillMaxWidth().padding(horizontal = PAD), variant = HxButtonVariant.Ghost)
                }
            }
        }
        if (p.error.isNotEmpty()) Paragraph(p.error, Aioa.colors.danger, 13, modifier = Modifier.padding(horizontal = PAD))
        if (list != null) {
            // 列表非空时不出现破坏性动作; 本层有映射且删空了, "保存" 的位置换成按层写的删除 (先确认)
            if (p.own && p.binds.isEmpty()) HxButton(Workspace.drop(p.level), a.onDrop, Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 8.dp), variant = HxButtonVariant.Destructive, size = HxButtonSize.Lg)
            else HxButton(Workspace.SAVE, a.onSave, Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 8.dp), size = HxButtonSize.Lg, enabled = p.binds.isNotEmpty() && p.changed, loading = p.busy)
            HxButton(Workspace.CANCEL, a.onClose, Modifier.fillMaxWidth().padding(horizontal = PAD), variant = HxButtonVariant.Ghost)
        }
    }
}
