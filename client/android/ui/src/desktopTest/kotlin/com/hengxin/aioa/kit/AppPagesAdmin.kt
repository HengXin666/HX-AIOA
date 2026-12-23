package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FLAT_LABEL
import com.hengxin.aioa.proto.ProjectMember
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.accessHint
import com.hengxin.aioa.proto.accessLabel
import com.hengxin.aioa.proto.chatCount
import com.hengxin.aioa.proto.placeLabel
import com.hengxin.aioa.proto.roleLabel
import com.hengxin.hxui.*

// 复刻 app/.../ui/bus/ProjectSettings.kt, ProjectDomains.kt, AddMemberSheet.kt 的排法 (#310), 数据是假的 (ADMIN_VIEW, AppPagesWorkspace.kt);
// 头像同 App ChatAvatar / GroupAvatar 没上传时的吉祥物图
internal val PEOPLE = listOf(
    PickPerson("u_me", "恒心", "hengxin"), PickPerson("u_zhou", "周同学", "zhou"), PickPerson("u_lin", "林同学", "lin"),
    PickPerson("u_chen", "陈同学", "chen"), PickPerson("u_wang", "王老师", "wang"), PickPerson("u_li", "李同学", "lixiao"),
)
internal val NAMES = PEOPLE.associate { it.id to it }
private val MEMBERS = listOf(ProjectMember("u_me", ProjectRole.ADMIN), ProjectMember("u_zhou", ProjectRole.MEMBER), ProjectMember("u_lin", ProjectRole.MEMBER))
private const val MOVE_PICK = "前端群"

@Composable
internal fun AdminFace(id: String) = KitAvatar(id, 40.dp, Face.Person(samplePhoto(PEOPLE.indexOfFirst { it.id == id } + 3)))

@Composable
private fun ChatFace(channel: String) = KitAvatar(channel, 40.dp, Face.Place(PlaceKind.GROUP, samplePhoto(channel.length + 1)))

/** 同 App SettingsPageFrame: 琉璃页根 + 页框, 组距 24。 */
@Composable
internal fun AdminFrame(title: String, action: PageAction? = null, content: @Composable ColumnScope.() -> Unit) =
    LiuliPage { PageFrame(title, {}, action = action, gap = 24.dp, content = content) }

/** 同 App SettingsGroup: 小标题 13 次要色在外 (右边可带 48 的图标钮), 卡里是行。 */
@Composable
internal fun AdminGroup(title: String? = null, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(if (action != null) 0.dp else 8.dp)) {
        title?.let { Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.weight(1f)) { Text(it, Aioa.colors.textSecondary, 13, weight = FontWeight.Medium) }; action?.invoke() } }
        ListGroup(content = content)
    }
}

@Composable
internal fun DangerRow(title: String) = KitRow(title, titleColor = Aioa.colors.danger, lead = { GlassGlyph("trash-2", Aioa.colors.danger) })

@Composable
internal fun Ellipsis() = Icon("ellipsis", Aioa.colors.textSecondary, 18.dp)

/** 同 App Sheet 打开时: 页面上铺遮罩, 底部一块琉璃弹层 (Dialog 窗口画不进场景, 这里同窗口摆)。 */
@Composable
internal fun ShotSheet(page: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize()) {
        page()
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.SCRIM)))
        val shape = RoundedCornerShape(Liuli.radius)
        SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).liuliShadow(shape, float = true).liuli(shape, OverlayTier.sheet), content = content)
    }
}

/** 同 App GlassDialog 打开时: 遮罩 0.36, 居中的对话框卡 (限宽 360)。 */
@Composable
internal fun ShotDialog(page: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize()) {
        page()
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)))
        val shape = RoundedCornerShape(Liuli.radius)
        Column(Modifier.align(Alignment.Center).padding(horizontal = 24.dp).widthIn(max = 360.dp).fillMaxWidth().overlayGlass(shape, OverlayTier.dialog)) {
            OverlayContent { Column { content() } }
        }
    }
}

/** 同 App ProjectSettingsPage: 基本 (名称 → 对话框, 图标 → 换图标弹层, 可见性菜单), 域 (+ 新建, 行 ⋯ 菜单, 移动群一行), 成员 (+ 开弹层, 行 ⋯ 菜单), 删除危险行。 */
@Composable
fun ProjectSettingsShot() {
    val p = ADMIN_VIEW.project(ADMIN_PROJECT)!!
    AdminFrame("项目设置") {
        AdminGroup("基本") {
            KitRow("名称", status = p.name, end = { MetaChevron() })
            KitRow("图标", status = if (p.icon == null) "默认" else "自选", lead = { WsFace(p.icon.orEmpty(), p.name, META_LEAD) }, end = { MetaChevron() })
            MenuRow("可见性", accessLabel(p.access), meta = accessHint(p.access)) {}
        }
        AdminGroup("域 ${p.domains.size}", action = { TopBarSquare("plus", {}) }) {
            p.domains.forEach { d -> KitRow(d.name, "${p.chatCount(d.id)} 个群", lead = { WsFace(d.icon.orEmpty(), d.name, META_LEAD, PlaceKind.DOMAIN) }, end = { Ellipsis() }) }
            KitRow("新建群", "在本项目里建群, 可直接放进域", lead = { GlassGlyph("message-square-plus") }, end = { MetaChevron() })
            KitRow("移动群", "把本项目的群放进另一个域", lead = { GlassGlyph("arrow-left-right") }, end = { MetaChevron() })
        }
        AdminGroup("成员 ${MEMBERS.size}", action = { TopBarSquare("plus", {}) }) {
            MEMBERS.forEach { m -> KitRow(NAMES[m.uid]!!.name, NAMES[m.uid]!!.handle, status = roleLabel(m.role), lead = { AdminFace(m.uid) }, end = { Ellipsis() }) }
        }
        AdminGroup("邀请") {
            KitRow("项目邀请码", "生成码发给要加入的人, 邀请制只能凭码进", lead = { GlassGlyph("key-round") }, end = { MetaChevron() })
        }
        AdminGroup { DangerRow("删除项目") }
    }
}

/** 同 App AddMemberSheet: 项目设置上弹起的找人弹层, 搜 "同学", 选了一个。 */
@Composable
fun AddMemberSheetShot() = ShotSheet({ ProjectSettingsShot() }) {
    val existing = MEMBERS.map { it.uid }.toSet()
    KitPeoplePicker("添加成员", PEOPLE.filter { it.id !in existing }, "同学", {}, setOf("u_chen"), {}, face = { AdminFace(it.id) }) {
        MenuRow("身份", roleLabel(ProjectRole.MEMBER)) {}
        HxButton("添加 1 人", {}, Modifier.fillMaxWidth().padding(horizontal = 20.dp), size = HxButtonSize.Lg)
    }
}

/** 同 App MoveChatSheet: 只列本项目的群 (单选, 次行现在的位置), 菜单选目标域, 一个主键; 选了前端群, 目标后端。 */
@Composable
fun MoveChatSheetShot() = ShotSheet({ ProjectSettingsShot() }) {
    val p = ADMIN_VIEW.project(ADMIN_PROJECT)!!
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        SheetHeader("移动群")
        SheetLabel("选群")
        p.chats.sortedWith(compareBy({ it.domain != null }, { it.ord })).forEach { c ->
            val on = c.channel == MOVE_PICK
            KitRow(
                c.channel, p.placeLabel(c.channel), lead = { ChatFace(c.channel) }, selected = on,
                end = { Box(Modifier.padding(end = 4.dp)) { if (on) Icon("check", Aioa.colors.accent, 18.dp) } },
            )
        }
        MenuRow("移到", p.domains.firstOrNull { it.id == "d:be" }?.name ?: FLAT_LABEL, lead = { GlassGlyph("tag") }) {}
        HxButton("移动", {}, Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), size = HxButtonSize.Lg)
    }
}

