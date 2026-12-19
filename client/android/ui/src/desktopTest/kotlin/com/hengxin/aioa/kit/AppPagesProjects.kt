package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import java.io.File
import com.hengxin.aioa.proto.CreateOption
import com.hengxin.aioa.proto.DM_PROJECT_ID
import com.hengxin.aioa.proto.DM_PROJECT_NAME
import com.hengxin.aioa.proto.DomainView
import com.hengxin.aioa.proto.PlaceView
import com.hengxin.aioa.proto.ProjectAccess
import com.hengxin.aioa.proto.ProjectRole
import com.hengxin.aioa.proto.ProjectStatus
import com.hengxin.aioa.proto.ProjectView
import com.hengxin.aioa.proto.ProjectsView
import com.hengxin.aioa.proto.StarKind
import com.hengxin.aioa.proto.StarRef
import com.hengxin.aioa.proto.WorkspaceView
import com.hengxin.aioa.proto.sections
import com.hengxin.aioa.proto.switchTree

// 复刻 app/.../ui/bus/ProjectSwitch.kt 与 ProjectHome.kt 的排法 (#309), 数据是假的 ProjectsView; 群的 channel 就是 CONVS 的标题, 单聊是 "dm:" + 标题
// 项目之间绝对隔离 (#334): 每个群只在一个项目里, Agent 只在私聊
const val SHOT_PROJECT = "j:ai"
val TREE_WORKSPACES = setOf("w:hxoa", "w:home")

private fun ws(id: String, name: String, ord: Int, manage: Boolean = false, icon: String? = null) = WorkspaceView(id, name, false, ord, true, manage, CreateOption.DIRECT, icon = icon)

// HX-AIOA 换过图标 (上传了 Web 端的应用图标), 家里没换 (吉祥物)
const val SHOT_WS_ICON = "img:hxaioa-icon"
private val wsIcon by lazy { File("../../web/public/icon-192.png").takeIf { it.exists() }?.let { org.jetbrains.skia.Image.makeFromEncoded(it.readBytes()).toComposeImageBitmap() } }

/** 截图里的自选图标: 只认 HX-AIOA 那一张。 */
val shotIconImage: @Composable (String) -> ImageBitmap? = { ref -> if (ref == SHOT_WS_ICON) wsIcon else null }

private fun proj(
    id: String, ws: String, name: String, ord: Int, chats: List<PlaceView> = emptyList(), domains: List<DomainView> = emptyList(),
    role: ProjectRole? = ProjectRole.MEMBER, access: ProjectAccess = ProjectAccess.WORKSPACE, status: ProjectStatus = ProjectStatus.ACTIVE,
) = ProjectView(id, ws, name, access, status, "u_me", 0, ord, role = role, manage = role == ProjectRole.ADMIN, domains = domains, chats = chats)

val SHOT_PROJECTS = ProjectsView(
    listOf(ws("w:hxoa", "HX-AIOA", 1, manage = true, icon = SHOT_WS_ICON), ws("w:home", "家里", 2, manage = true)),
    listOf(
        ProjectView(DM_PROJECT_ID, "", DM_PROJECT_NAME, ProjectAccess.INVITE, ProjectStatus.ACTIVE, "", 0, 0, "dm", ProjectRole.MEMBER, false, emptyList(), emptyList()),
        proj(
            "j:pd", "w:hxoa", "产品研发", 1,
            listOf(PlaceView("产品周会", null, 0), PlaceView("需求评审", "d:req", 0), PlaceView("需求池", "d:req", 1), PlaceView("设计讨论组", "d:design", 0)),
            listOf(DomainView("d:req", "需求", 0), DomainView("d:design", "设计", 1)),
            role = null, access = ProjectAccess.PUBLIC,
        ),
        proj(
            SHOT_PROJECT, "w:hxoa", "AI开发", 2,
            listOf(
                PlaceView("AI开发 总群", null, 0), PlaceView("前端群", "d:fe", 0), PlaceView("组件库", "d:fe", 1),
                PlaceView("后端群", "d:be", 0), PlaceView("发布群", "d:rel", 0),
            ),
            listOf(DomainView("d:fe", "前端", 0), DomainView("d:be", "后端", 1), DomainView("d:rel", "发布", 2)),
            role = ProjectRole.ADMIN,
        ),
        // 邀请制只有成员看得到 (服务端 canSee): 测试组是我提交待审批的, 我是它的管理员; 公开的产品研发我没加入, 次行写 "未加入"
        proj("j:qa", "w:hxoa", "测试组", 3, status = ProjectStatus.PENDING, role = ProjectRole.ADMIN, access = ProjectAccess.INVITE),
        // 树收起时 HX-AIOA 只露 星标 + 当前 + 最近 3 个, 这两个进 "更多"
        proj("j:doc", "w:hxoa", "文档组", 4),
        proj("j:ops", "w:hxoa", "运维组", 5),
        proj("j:design", "w:hxoa", "设计组", 6),
        proj("j:nas", "w:home", "家里服务器", 1, listOf(PlaceView("巡检", null, 0), PlaceView("下载", null, 1))),
    ),
    listOf(StarRef(StarKind.PROJECT, SHOT_PROJECT), StarRef(StarKind.PROJECT, "j:nas")),
)

// 我的会话最近时间: 越靠前越新
private val LATEST = CONVS.mapIndexed { i, c -> c.channel to (100L - i) }.toMap()
private val UNREAD = CONVS.associate { it.channel to if (it.muted) 0 else it.unread }

private val PLUGINS = listOf(
    WsPlugin("widgets:github", "GitHub", "git-branch", "2 个面板"),
    WsPlugin("widgets:metro", "地铁通勤", "gauge", "1 个面板"),
    WsPlugin("widgets:todo", "点子待办", "list-checks", "3 个面板"),
)

/**
 * 同 App SwitchSheet: 标题下 GitHub 额度行卡 (#766); 顶部一行 左 KitTabs 项目 | 插件, 右 筛选 (项目页签); 项目页签 工作区 → 项目 的树 (closed 收起的工作区, expanded 点开了更多的);
 * long 把名字换成超长的, 看截断。
 */
@Composable
fun ColumnScope.SwitchSheetBody(
    tab: WsTab, current: String, closed: Set<String> = emptySet(), expanded: Set<String> = emptySet(), filter: WsFilter = WsFilter.ALL, long: Boolean = false,
) {
    SheetHeader(SWITCH_TITLE, action = if (tab == WsTab.PROJECTS) ({ TopBarSquare("key-round", {}) }) else null)
    GhQuotaEntryShot(Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
    KitTabs(
        WsTab.entries.map { KitTab(it.name, it.label) }, tab.name, {}, Modifier.padding(horizontal = 20.dp),
        trailing = { if (tab == WsTab.PROJECTS) KitSegment(WsFilter.entries, filter, { it.label }, {}) },
    ) {}
    val tree = SHOT_PROJECTS.switchTree(LATEST, current, UNREAD).let { if (long) it.longNames() else it }
    when (tab) {
        WsTab.PROJECTS -> WorkspaceTree(tree, {}, {}, {}, {}, closed, expanded, filter)
        WsTab.PLUGINS -> PluginSpaces(PLUGINS) {}
    }
    Box(Modifier.padding(bottom = 16.dp))
}

private const val LONG_TAIL = "这个名字特别特别长一直写到行尾都放不下"

/** 截断截图: 工作区与项目名都接一段长尾巴。 */
private fun WsTree.longNames() = WsTree(
    fixed,
    groups.map { g -> g.copy(name = g.name + LONG_TAIL, projects = g.projects.map { it.copy(name = it.name + LONG_TAIL) }) },
)

/** 同 App WorkspaceIconSheet: 仓库头像 12 张 + 上传 / 恢复默认 (设过图标才有)。 */
@Composable
fun IconPickerBody(workspace: String) {
    val w = SHOT_PROJECTS.workspaces.first { it.id == workspace }
    WsIconPicker(w.name, w.icon.orEmpty(), (0 until 12).map { WsIconChoice("$it", samplePhoto(it)) }, null, null, {}, {}, if (w.icon != null) ({}) else null)
}

/** 同 App projectSections: 先平铺的群, 再每个域一段; 只有这个项目的 chats。 */
fun LazyListScope.projectHome(id: String, row: @Composable (String, Int) -> Unit) {
    var i = 0
    SHOT_PROJECTS.project(id)!!.sections().forEach { s ->
        val d = s.domain
        if (d != null) item(key = "dom:${d.id}") { LiuliHeading("${d.name} · ${s.chats.size}", true, {}, Modifier.padding(horizontal = PAGE_MARGIN), lead = { WsFace(d.icon.orEmpty(), d.name, 16.dp, PlaceKind.DOMAIN) }) }
        s.chats.forEach { p -> val n = i++; item(key = "c:${p.channel}") { row(p.channel, n) } }
    }
}
