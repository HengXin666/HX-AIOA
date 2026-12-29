package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.hxui.Point
import com.hengxin.aioa.proto.AvatarHolderRow
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarPack
import com.hengxin.aioa.proto.AvatarRef
import com.hengxin.aioa.proto.AvatarShown
import com.hengxin.aioa.proto.AvatarState
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.CheckItem
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitConfirm
import com.hengxin.hxui.KitInlineEdit
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.META_LEAD
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.SheetHeader
import com.hengxin.hxui.Text
import com.hengxin.hxui.Field
import com.hengxin.hxui.Icon
import com.hengxin.hxui.kitClickable
import kotlinx.coroutines.launch

// 设置 → 头像 (#2123, 同 Web ui/me/Avatars.tsx, 切点 ui.settings.avatars): 头像包列表, 没设头像时 (三类对象各选默认包), 谁在用 (按类筛, 点一行换头像);
// 包详情, 新建包, 换头像弹层 (选包点一张 / 上传 / 恢复默认) 是这里的三个件, 群资料 Agent 行长按与 接哪个账号 长按 更换头像 开的是同一个 [AvatarPickView]。
// 无状态画法: 取数与接口在 App 的 AvatarStore / AvatarsPage, 截图测试 AvatarsShotTest 直接渲染它们。画哪张只照服务端下发的 shown, 不在这里算哈希。

/** 按图 id 取位图 (App 用头像缓存, 截图给样例图); 没有或还没下好给 null。 */
val LocalAvatarPhoto = compositionLocalOf<@Composable (String) -> ImageBitmap?> { { null } }

/** holder (acct:/grant:/src:) -> 服务端算好的那张 (App 读 AvatarStore); 没有给 null。 */
val LocalAvatarShown = compositionLocalOf<@Composable (String) -> AvatarShown?> { { null } }

private const val SENDER_GLYPH = "bell"
private val GRID_FACE = 52.dp
private val BIG_FACE = 56.dp
private val GRID_GAP = 10.dp
private val GRID_MAX = 300.dp
private val PAD = 16.dp
private const val HINT_SP = 12
private const val GROUP_SP = 13

/** 包里一张的画法: 内置包是内置图 (anime/NN, mascot/NN), 用户包与插件包是图 id。 */
@Composable
fun packItemFace(pack: AvatarPack?, item: String): Face =
    if (pack == null || pack.source == AvatarModel.SOURCE_BUILTIN) Face.Other(builtin = item) else Face.Other(LocalAvatarPhoto.current(item))

/** 下发的那张 -> Face: 图 / 内置图; 空 ({}) 交回该类原有兜底 (Agent 与网关账号按 seed 的二次元, 系统发送者画来源图形)。 */
@Composable
fun shownFace(shown: AvatarShown?, kind: String): Face {
    val photo = (shown as? AvatarShown.Img)?.let { LocalAvatarPhoto.current(it.id) }
    val builtin = (shown as? AvatarShown.Builtin)?.item
    return if (kind == AvatarModel.KIND_SENDER) Face.System(SENDER_GLYPH, photo, builtin) else Face.Agent(null, photo, builtin)
}

/** 选中的一张的画法 (换头像弹层的预览)。 */
@Composable
private fun refFace(st: AvatarState, ref: AvatarRef, upload: ImageBitmap?): Face = when (ref) {
    is AvatarRef.Photo -> Face.Other(upload ?: LocalAvatarPhoto.current(ref.photo))
    is AvatarRef.Pick -> packItemFace(st.pack(ref.pack), ref.item)
    is AvatarRef.Seed -> Face.Agent(null)
}

/** 页面要的动作; 挂起的返回出错原因 (成功为 null)。 */
interface AvatarActions {
    fun openPack(id: String)
    fun newPack()
    fun pick(holder: String)
    suspend fun setDefault(kind: String, pack: String?): String?
    fun toast(text: String)
}

@Composable
private fun Group(title: String, footer: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.textSecondary, GROUP_SP, Modifier.padding(start = PAD), weight = FontWeight.Medium)
        content()
        footer?.let { Box(Modifier.padding(horizontal = PAD)) { Paragraph(it, c.textSecondary, HINT_SP) } }
    }
}

private fun packSub(p: AvatarPack): String = when {
    p.id == AvatarModel.ANIME_PACK -> "随应用发布 · 接入 Agent 的默认"
    p.id == AvatarModel.MASCOT_PACK -> "随应用发布 · 云网关账号的默认"
    p.source == AvatarModel.SOURCE_USER -> "我上传的 · 只有你和你的子号能用"
    p.source == AvatarModel.SOURCE_PLUGIN -> listOfNotNull(p.plugin?.let { "插件 $it 提供" }, "停用插件后回到默认").joinToString(" · ")
    else -> "随应用发布"
}

private fun sourceTag(p: AvatarPack) = KitTag(
    AvatarModel.SOURCE_TEXT[p.source] ?: p.source,
    when (p.source) { AvatarModel.SOURCE_USER -> KitTone.Primary; AvatarModel.SOURCE_PLUGIN -> KitTone.Warning; else -> KitTone.Muted },
)

/** 设置 → 头像 整页的三段; kind 是 "谁在用" 当前筛的类 (null 全部)。 */
@Composable
fun AvatarsSections(st: AvatarState, kind: String?, onKind: (String?) -> Unit, act: AvatarActions) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    Point(AvatarModel.POINT_SETTINGS) {
        Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
            Group("头像包", "接入 Agent 与云网关账号从同一组头像包里选。自己传一组图就是一个新包, 插件也能加包。") {
                KitRowGroup {
                    st.packs.forEach { p ->
                        KitRow(
                            p.name, packSub(p),
                            value = "${p.items.size} 张 · ${st.usedOf(p.id).size} 个在用",
                            tags = listOf(sourceTag(p)),
                            lead = { p.items.firstOrNull()?.let { KitAvatar(it, META_LEAD, face = packItemFace(p, it)) } ?: KitAvatar(p.id, META_LEAD, Face.Other()) },
                            end = { MetaChevron() },
                            onClick = { act.openPack(p.id) },
                        )
                    }
                    if (st.canEdit) KitRow("新建头像包", titleColor = c.accent, lead = { com.hengxin.hxui.GlassGlyph("plus", c.accent) }, onClick = act::newPack)
                }
                if (st.packs.none { it.source == AvatarModel.SOURCE_USER }) KitQuiet("还没有自己的头像包。传一组图就能给 Agent 和网关账号用上。", Modifier.padding(horizontal = PAD))
            }
            Group("没设头像时", "没单独换过的对象按 id 固定分到这个包里的一张, 换了包所有人跟着换, 单独换过的不动。") {
                KitRowGroup {
                    AvatarModel.KINDS.forEach { k ->
                        val cur = st.defaults[k]
                        MenuRow(AvatarModel.KIND_FULL.getValue(k), st.pack(cur)?.name ?: AvatarModel.GLYPH_TEXT, enabled = st.canEdit) { close ->
                            val choose = { id: String? ->
                                close()
                                if (id != cur) scope.launch {
                                    val err = act.setDefault(k, id)
                                    act.toast(err ?: "${AvatarModel.KIND_TEXT[k]} 没设头像时改用 ${st.pack(id)?.name ?: AvatarModel.GLYPH_TEXT}")
                                }
                            }
                            st.packsFor(k).forEach { p ->
                                CheckItem("${p.name} · 按${if (k == AvatarModel.KIND_GATEWAY) "账号 id" else "种子"}", p.id == cur, { choose(p.id) }, hint = "${AvatarModel.SOURCE_TEXT[p.source] ?: p.source} · ${p.items.size} 张")
                            }
                            if (k == AvatarModel.KIND_SENDER) CheckItem(AvatarModel.GLYPH_TEXT, cur == null, { choose(null) }, hint = "GitHub, 邮件这类按来源画图形")
                        }
                    }
                }
            }
            Group("谁在用") {
                KitChips(
                    AvatarModel.KINDS, { it == kind }, { AvatarModel.KIND_TEXT.getValue(it) }, { onKind(it) }, Modifier.padding(horizontal = PAD),
                    all = "全部", allOn = kind == null, onAll = { onKind(null) }, count = { k -> st.holders.count { it.kind == k } },
                )
                if (st.conflicts.isNotEmpty()) KitNotice("这些网关账号接的几个 Agent 各用各的头像; 点一行换一张, 所有群就统一成同一张。", KitTone.Warning, title = "有 ${st.conflicts.size} 个账号头像不一致")
                val shown = st.holders.filter { kind == null || it.kind == kind }
                KitRowGroup {
                    if (shown.isEmpty()) KitQuiet("还没有这一类对象。", Modifier.padding(horizontal = PAD))
                    shown.forEach { h -> HolderLine(st, h, act) }
                }
            }
        }
    }
}

@Composable
private fun HolderLine(st: AvatarState, h: AvatarHolderRow, act: AvatarActions) {
    KitRow(
        h.name, listOfNotNull(AvatarModel.KIND_TEXT[h.kind], h.where).joinToString(" · "),
        value = AvatarModel.fromText(h, st),
        tags = if (h.holder in st.conflicts) listOf(KitTag("头像不一致", KitTone.Warning)) else emptyList(),
        lead = { KitAvatar(h.holder, META_LEAD, face = shownFace(h.shown, h.kind)) },
        onClick = if (st.canEdit) ({ act.pick(h.holder) }) else null,
    )
}

/** 一格头像 (可点选); on 时描一圈主色。 */
@Composable
private fun Cell(seed: String, face: Face, size: Dp, on: Boolean, onClick: (() -> Unit)?, onLong: (() -> Unit)? = null) {
    val c = Aioa.colors
    val ring = if (on) Modifier.border(2.dp, c.accent, CircleShape).padding(3.dp) else Modifier.padding(3.dp)
    Box(Modifier.kitClickable(enabled = onClick != null, onLongClick = onLong) { onClick?.invoke() }.then(ring)) { KitAvatar(seed, size, face = face) }
}

/** 包里的图排成网格; 自己的包末尾一个 + 格。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Grid(pack: AvatarPack, size: Dp, isOn: (String) -> Boolean, onPick: ((String) -> Unit)?, label: ((String) -> String)? = null, onLong: ((String) -> Unit)? = null, onAdd: (() -> Unit)? = null) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().heightIn(max = GRID_MAX).verticalScroll(rememberScrollState())) {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GRID_GAP), verticalArrangement = Arrangement.spacedBy(GRID_GAP)) {
            pack.items.forEach { item ->
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Cell(item, packItemFace(pack, item), size, isOn(item), onPick?.let { f -> { f(item) } }, onLong?.let { f -> { f(item) } })
                    label?.let { Text(it(item), c.textSecondary, 11, Modifier.width(size + 6.dp)) }
                }
            }
            onAdd?.let { add ->
                Box(Modifier.padding(3.dp).kitClickable(onClick = add), contentAlignment = Alignment.Center) {
                    com.hengxin.hxui.GlassBox(size) { Icon("plus", c.textSecondary, 20.dp) }
                }
            }
        }
    }
}

/**
 * 换头像弹层的内容 (接入 Agent 与云网关账号同一个): 现在的 → 选中的预览, 头像包页签, 点一张选中, 上传一张, 恢复默认, 用这张。
 * onUpload 由 App 走 KitImagePicker (1:1 圆形裁剪) 并上传, 给回图 id 与本地预览; onSave 的 ref 为 null 是恢复默认; rename 给了顶上可就地改名 (群资料长按 改名与头像)。
 */
@Composable
fun AvatarPickView(
    st: AvatarState,
    holder: String,
    name: String,
    onUpload: suspend () -> Pair<String, ImageBitmap?>?,
    onSave: suspend (AvatarRef?) -> String?,
    onClose: () -> Unit,
    rename: (suspend (String) -> Unit)? = null,
    initialSel: AvatarRef? = null,
) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val row = st.holder(holder)
    val kind = row?.kind ?: AvatarModel.kindOf(holder)
    val packs = st.packsFor(kind).ifEmpty { st.packs }
    val own = row?.ref as? AvatarRef.Pick
    var tab by remember(holder) { mutableStateOf(own?.pack?.takeIf { p -> packs.any { it.id == p } } ?: packs.firstOrNull { it.source == AvatarModel.SOURCE_USER }?.id ?: packs.firstOrNull()?.id.orEmpty()) }
    var sel by remember(holder) { mutableStateOf(initialSel ?: own) }
    var upload by remember(holder) { mutableStateOf<ImageBitmap?>(null) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    val save = { ref: AvatarRef? ->
        if (!busy) {
            busy = true
            scope.launch {
                err = onSave(ref)
                busy = false
                if (err == null) onClose()
            }
        }
    }
    Column(Modifier.padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetHeader("换头像 · $name")
        Column(Modifier.padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Paragraph("${AvatarModel.KIND_TEXT[kind] ?: ""} · 现在是 ${row?.let { AvatarModel.fromText(it, st) } ?: "默认"}", c.textSecondary, HINT_SP)
            rename?.let { r ->
                if (renaming) KitInlineEdit(name, r, Modifier.fillMaxWidth(), editing = true, onEditingChange = { renaming = it }, label = "名字")
                else KitRowGroup { KitRow("名字", status = name, end = { MetaChevron() }, onClick = { renaming = true }) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                KitAvatar(holder, BIG_FACE, face = shownFace(row?.shown, kind))
                Icon("chevron-right", c.textSecondary, 16.dp)
                sel?.let { KitAvatar("$holder:new", BIG_FACE, face = refFace(st, it, upload)) } ?: Text("点一张或上传", c.textSecondary, HINT_SP)
            }
            Paragraph("改了所有群一起换, 别的设备经同步跟上。", c.textSecondary, HINT_SP)
            if (packs.size > 1) KitChips(packs, { it.id == tab }, { it.name }, { tab = it.id }, count = { it.items.size })
            packs.firstOrNull { it.id == tab }?.let { p ->
                Grid(p, GRID_FACE, { item -> (sel as? AvatarRef.Pick)?.let { it.pack == p.id && it.item == item } == true }, { item -> sel = AvatarRef.Pick(p.id, item); upload = null })
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("上传一张", {
                    scope.launch {
                        val got = runCatching { onUpload() }.getOrElse { e -> err = e.message ?: "没传上"; null } ?: return@launch
                        sel = AvatarRef.Photo(got.first)
                        upload = got.second
                    }
                }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "image", enabled = !busy)
                HxButton("恢复默认", { save(null) }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, enabled = !busy && row?.from?.via == AvatarModel.VIA_OWN)
                Box(Modifier.weight(1f))
                HxButton("用这张", { sel?.let { save(it) } }, size = HxButtonSize.Sm, enabled = !busy && sel != null, loading = busy)
            }
            err?.let { Paragraph(it, c.danger, 13) }
        }
    }
}

/**
 * 头像包详情: 自己的包能改名, 加图 (onAdd 走 KitImagePicker 多选并上传, 给回图 id), 长按删图 (在用的先确认, 那些对象回到默认); 内置与插件的包只读。
 * onSave 整份发 (名字, items)。
 */
@Composable
fun AvatarPackView(
    st: AvatarState,
    pack: AvatarPack,
    onAdd: suspend () -> List<String>,
    onSave: suspend (name: String?, items: List<String>?) -> String?,
    onClose: () -> Unit,
) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    val mine = pack.source == AvatarModel.SOURCE_USER && st.canEdit
    var drop by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    val dropNow = { item: String -> scope.launch { err = onSave(null, pack.items - item) } }
    Column(Modifier.padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetHeader("头像包 · ${pack.name}", action = { HxButton(onClick = onClose, icon = "x", variant = HxButtonVariant.Ghost, size = HxButtonSize.IconSm) })
        Column(Modifier.padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Paragraph("${AvatarModel.SOURCE_TEXT[pack.source] ?: pack.source} · ${pack.items.size} 张${if (mine) "" else " · 只读"}", c.textSecondary, HINT_SP)
            if (mine) {
                if (renaming) KitInlineEdit(pack.name, { v -> onSave(v, null)?.let { throw IllegalStateException(it) } }, Modifier.fillMaxWidth(), editing = true, onEditingChange = { renaming = it }, label = "名称",
                    validate = { AvatarModel.packNameError(it) })
                else KitRowGroup { KitRow("名称", status = pack.name, end = { MetaChevron() }, onClick = { renaming = true }) }
            }
            Grid(
                pack, GRID_FACE, { false }, null,
                label = { item -> "#${pack.items.indexOf(item) + 1}" + st.usedOf(pack.id, item).size.takeIf { it > 0 }?.let { " · $it 在用" }.orEmpty() },
                onLong = if (mine) ({ item -> if (st.usedOf(pack.id, item).isEmpty()) dropNow(item) else drop = item }) else null,
                onAdd = if (mine) ({ scope.launch { val got = onAdd(); if (got.isNotEmpty()) err = onSave(null, pack.items + got) } }) else null,
            )
            Paragraph(
                when (pack.source) {
                    AvatarModel.SOURCE_USER -> "点 + 选多张, 每张存一份; 长按一张删掉, 删掉在用的图时那些对象回到默认。"
                    AvatarModel.SOURCE_PLUGIN -> "插件提供的包随插件更新; 停用插件后用它的对象回到默认。"
                    else -> "内置包随应用发布, 不能改; 想加自己的图请新建头像包。"
                }, c.textSecondary, HINT_SP,
            )
            err?.let { Paragraph(it, c.danger, 13) }
        }
    }
    val who = drop?.let { st.usedOf(pack.id, it).map { h -> h.name } }.orEmpty()
    KitConfirm(
        drop != null, "删掉这张头像?", { drop?.let { item -> onSave(null, pack.items - item)?.let { throw IllegalStateException(it) } }; drop = null }, { drop = null },
        action = "删掉", description = "${who.joinToString("、")} 正在用它, 删掉后回到默认头像。", danger = true,
    )
}

/** 新建头像包: 名称, 给谁用, 选几张图 (onAdd 走 KitImagePicker 多选并上传, 给回图 id), 建包。 */
@Composable
fun AvatarNewPackView(onAdd: suspend () -> List<String>, onCreate: suspend (name: String, forKind: String, items: List<String>) -> String?, onClose: () -> Unit, initialName: String = "", initialItems: List<String> = emptyList()) {
    val c = Aioa.colors
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(initialName) }
    var forKind by remember { mutableStateOf(AvatarModel.FOR_ANY) }
    var items by remember { mutableStateOf(initialItems) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val fake = AvatarPack("new", name, AvatarModel.SOURCE_USER, forKind, items)
    Column(Modifier.padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetHeader("新建头像包")
        Column(Modifier.padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Paragraph("选几张图, 给接入 Agent 和云网关账号选。", c.textSecondary, HINT_SP)
            Field(name, { name = it }, Modifier.fillMaxWidth(), placeholder = "名称, 比如 猫猫组")
            KitSegment(listOf(AvatarModel.FOR_ANY, AvatarModel.KIND_AGENT, AvatarModel.KIND_GATEWAY), forKind, { AvatarModel.FOR_TEXT.getValue(it) }, { forKind = it }, fill = true)
            Grid(fake, GRID_FACE, { false }, null, onAdd = { scope.launch { items = items + onAdd() } })
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("取消", onClose, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
                Box(Modifier.weight(1f))
                HxButton("建包" + if (items.isNotEmpty()) " (${items.size} 张)" else "", {
                    val bad = AvatarModel.packNameError(name.trim())
                    if (bad != null) err = bad
                    else {
                        busy = true
                        scope.launch {
                            err = onCreate(name.trim(), forKind, items)
                            busy = false
                            if (err == null) onClose()
                        }
                    }
                }, size = HxButtonSize.Sm, enabled = !busy && items.isNotEmpty(), loading = busy)
            }
            err?.let { Paragraph(it, c.danger, 13) }
        }
    }
}
