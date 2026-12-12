package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.KitMenu
import com.hengxin.aioa.kit.KitMenuItem
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.PlaceKind
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SheetHeader
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.TextDialog
import com.hengxin.aioa.kit.TopBarSquare
import com.hengxin.aioa.kit.WsFace
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.FLAT_LABEL
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.RowAct
import com.hengxin.aioa.proto.chatCount
import com.hengxin.aioa.proto.placeLabel
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.ui.groupinfo.domainOverrides
import com.hengxin.aioa.proto.domainTarget
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.groupinfo.MappingSheet
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.GroupAvatar
import com.hengxin.aioa.ui.settings.SettingsGroup
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import com.hengxin.aioa.kit.KitInlineEdit

// 域的图标: 工作区是文件夹, 项目是 layers, 域用 tag (Lucide 白名单里没有 hash, 取最接近的)
internal const val DOMAIN_ICON = "tag"

const val MOVE_CHAT_TITLE = "移动群"
const val NEW_DOMAIN_TITLE = "新建域"
private val FACE = 40.dp
private val PICK_MAX = 320.dp
private val PAD = 20.dp

/**
 * 项目设置的 "域" 一组 (#310): 只列本项目的域 (一行一个, 头像是域头像 #457, 次行群数), 标题 + 开新建域对话框, 域行 ⋯ 菜单 重命名 / 换头像 / 删除 (删除二次确认),
 * 组底 "新建群" (可选域, 域菜单里 "在这里建群" 预选该域) 与 "移动群" 两行, 都只在服务端给 manage 时出现。项目之间不互通, 这里看不到别的项目。done 在每次成功后重取。
 */
@Composable
internal fun ProjectDomainsGroup(chat: ChatModel, p: ProjectView, done: suspend () -> Unit) {
    val context = LocalContext.current
    var creating by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<DomainView?>(null) }
    var dropping by remember { mutableStateOf<DomainView?>(null) }
    var facing by remember { mutableStateOf<String?>(null) }
    var mapping by remember { mutableStateOf<DomainView?>(null) }
    var moving by remember { mutableStateOf(false) }
    var newChat by remember { mutableStateOf(false) }
    var newChatIn by remember { mutableStateOf<String?>(null) }
    val domains = p.domains.sortedBy { it.ord }
    val overrides = if (p.manage) domainOverrides(domains.map { it.id }) else emptySet()
    SettingsGroup("域 ${domains.size}", action = if (p.manage) ({ TopBarSquare("plus", { creating = true }, label = NEW_DOMAIN_TITLE) }) else null) {
        if (domains.isEmpty()) KitQuiet("还没有域, 群都平铺在项目下。")
        domains.forEach { d ->
            var menu by remember(d.id) { mutableStateOf(false) }
            Box {
                if (renaming?.id == d.id) KitInlineEdit(d.name, { name -> ProjectApi.renameDomain(context, p.id, d.id, name).orThrow(); done() }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), editing = true, onEditingChange = { if (!it) renaming = null }, label = "域名称")
                else KitRow(
                    d.name, "${p.chatCount(d.id)} 个群" + if (d.id in overrides) " · ${Workspace.DOMAIN_OVERRIDE}" else "", lead = { WsFace(d.icon.orEmpty(), d.name, FACE, PlaceKind.DOMAIN) },
                    end = if (p.manage) ({ Icon("ellipsis", Aioa.colors.textSecondary, 18.dp) }) else null,
                    onClick = if (p.manage) ({ menu = true }) else null,
                )
                if (p.manage) KitMenu(menu, { menu = false }, listOf(
                    KitMenuItem("在这里建群", NEW_CHAT_ICON) { newChatIn = d.id; newChat = true },
                    KitMenuItem("重命名", "pencil") { renaming = d },
                    KitMenuItem(RowAct.FACE.label, RowAct.FACE.icon) { facing = d.id },
                    KitMenuItem(Workspace.domainMenu(d.id in overrides), "folder") { mapping = d },
                    // 危险项单独一组放最后 (context-menu.md)
                    KitMenuItem.Sep,
                    KitMenuItem("删除域", "trash-2", danger = true) { dropping = d },
                ), alignEnd = true)
            }
        }
        if (p.manage) KitRow(NEW_CHAT_TITLE, "在本项目里建群, 可直接放进域", lead = { GlassGlyph(NEW_CHAT_ICON) }, end = { MetaChevron() }, onClick = { newChatIn = null; newChat = true })
        if (p.manage && p.chats.isNotEmpty()) {
            KitRow(MOVE_CHAT_TITLE, "把本项目的群放进另一个域", lead = { GlassGlyph("arrow-left-right") }, end = { MetaChevron() }, onClick = { moving = true })
        }
    }
    NewDomainDialog(creating, p, { creating = false }, done)
    KitConfirm(
        dropping != null, "删除域 ${dropping?.name}?", { dropping?.let { ProjectApi.deleteDomain(context, p.id, it.id).orThrow() }; done() }, { dropping = null },
        description = "域里的群会平铺到项目下, 消息不受影响。", action = "删除", danger = true,
    )
    if (moving) MoveChatSheet(chat, p, done, { moving = false })
    facing?.let { DomainIconSheet(chat, p.id, it) { facing = null } }
    // 域覆盖项目的工作区映射 (#612 P6): 与项目设置同一个弹层, 范围是 d:<域>
    mapping?.let { d -> MappingSheet(domainTarget(d.id), MappingLevel.DOMAIN, { if (it == MappingLevel.PROJECT) p.name else d.name }) { mapping = null } }
    if (newChat) NewChatDialog(chat, p, newChatIn, { newChat = false }, done)
}

/** 新建域 (POST /projects/{id}/domains): 项目设置与首页 ⊕ 新建 共用 (#461); 能不能建看服务端的 manage。 */
@Composable
internal fun NewDomainDialog(open: Boolean, p: ProjectView, close: () -> Unit, done: suspend () -> Unit) {
    val context = LocalContext.current
    TextDialog(open, NEW_DOMAIN_TITLE, "", { name -> ProjectApi.createDomain(context, p.id, name).orThrow(); done() }, close, placeholder = "例如 前端", confirmLabel = "新建")
}

/**
 * 移动群弹层: 先选本项目的一个群 (单选, 次行是它现在的位置), 再用菜单选目标域 (或不放进域), 一个主键。
 * 只在同一个项目里挪 (PUT /chats/{channel}/place 带本项目 id); 没挪成留在弹层里写原因。
 * 首页 (#461): 群长按 "移动群" 预选 pick, 域长按 "移入群" 预选目标 into。
 */
@Composable
internal fun MoveChatSheet(chat: ChatModel, p: ProjectView, done: suspend () -> Unit, close: () -> Unit, pick: String? = null, into: String? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val metas = chat.groups.directory.metas
    var picked by remember { mutableStateOf(pick) }
    var target by remember { mutableStateOf(into ?: p.chats.firstOrNull { it.channel == pick }?.domain) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val domains = p.domains.sortedBy { it.ord }
    val chats = p.chats.sortedWith(compareBy({ it.domain != null }, { it.ord }))
    val metaOf = { channel: String -> metas[channel] ?: p.chats.first { it.channel == channel }.let { ChatMeta(it.channel, it.title, it.avatar, false, 0, null, emptyList(), 0) } }
    Sheet(close) {
        Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
            SheetHeader(MOVE_CHAT_TITLE)
            SheetLabel("选群")
            Column(Modifier.fillMaxWidth().heightIn(max = PICK_MAX).verticalScroll(rememberScrollState())) {
                chats.forEach { c ->
                    val m = metaOf(c.channel)
                    KitRow(
                        m.title ?: c.channel, p.placeLabel(c.channel), lead = { GroupAvatar(c.channel, m, FACE) },
                        end = { Box(Modifier.padding(end = 4.dp)) { if (picked == c.channel) Icon("check", Aioa.colors.accent, 18.dp) } },
                        selected = picked == c.channel,
                        onClick = { picked = c.channel; target = into ?: c.domain },
                    )
                }
            }
            MenuRow("移到", domains.firstOrNull { it.id == target }?.name ?: FLAT_LABEL, enabled = picked != null, lead = { GlassGlyph(DOMAIN_ICON) }) { shut ->
                CheckItem(FLAT_LABEL, target == null, { target = null; shut() }, icon = "minus")
                domains.forEach { d -> CheckItem(d.name, d.id == target, { target = d.id; shut() }, icon = DOMAIN_ICON) }
            }
            if (error.isNotEmpty()) Paragraph(error, Aioa.colors.danger, 13, modifier = Modifier.padding(horizontal = PAD))
            val from = p.chats.firstOrNull { it.channel == picked }?.domain
            HxButton(
                "移动", {
                    val ch = picked ?: return@HxButton
                    busy = true
                    error = ""
                    scope.launch {
                        try { ProjectApi.placeChat(context, ch, p.id, target).orThrow(); done(); close() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message.orEmpty() } finally { busy = false }
                    }
                },
                Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 8.dp), size = HxButtonSize.Lg, enabled = picked != null && target != from, loading = busy,
            )
        }
    }
}
