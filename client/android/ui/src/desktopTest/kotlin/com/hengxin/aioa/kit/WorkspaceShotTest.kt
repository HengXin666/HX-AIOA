package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.ChatWorkspace
import com.hengxin.aioa.proto.ManualPaste
import com.hengxin.aioa.proto.MappedAgent
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.MappingRead
import com.hengxin.aioa.proto.MappingStatus
import com.hengxin.aioa.proto.RowAct
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.proto.WsCkpt
import com.hengxin.aioa.proto.WsBind
import com.hengxin.aioa.proto.WsBindStatus
import com.hengxin.aioa.proto.WsMapping
import com.hengxin.aioa.ui.groupinfo.ConnItems
import com.hengxin.aioa.ui.groupinfo.MappingActions
import com.hengxin.aioa.ui.groupinfo.MappingEntryRow
import com.hengxin.aioa.ui.groupinfo.MappingPick
import com.hengxin.aioa.ui.groupinfo.MappingSheetBody
import com.hengxin.aioa.ui.groupinfo.PickItem
import com.hengxin.aioa.ui.groupinfo.WorkspaceShow
import com.hengxin.aioa.ui.groupinfo.WsItems
import com.hengxin.aioa.ui.groupinfo.WorkspaceView
import com.hengxin.aioa.ui.groupinfo.WsManual
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 只出深色 (安卓只做暗色), 铺内置壁纸并按壁纸取色
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f
private const val NOW = 1_765_500_000_000L
private const val MIN = 60_000L

// 假数据照需求的例子: 项目 HX-AIOA 映射到 hxoa 工作区 HX-AIOA, 群 后端开发 继承; 主人的 Codex 在做 #612, Hark 只在自己对话里派活
private val PROJECT_MAP = WsMapping("m1", MappingLevel.PROJECT, "j:aioa", "c1", "0a1b2c3d4e5f", "u_hx", NOW)
private val ROOM_MAP = WsMapping("m2", MappingLevel.ROOM, "后端开发", "c1", "9f8e7d6c5b4a", "u_hx", NOW)
private val CODEX = MappedAgent(
    "t1", "Codex", "working", "ctx_1", 3, 7, WsCkpt("verify", "WorkspaceTest 通过", null, ""), "hxoa/oa_2-612-p6", NOW - 2 * MIN, true, "ready", 2,
)
private val CLAUDE = MappedAgent("t2", "Claude Code", "waiting", "ctx_2", 5, 5, WsCkpt("ship", "PR #640 等评审", null, ""), "hxoa/oa_3-612-p5", NOW - 14 * MIN, true, "stale", 1)
private val HARK = MappedAgent("t3", "Hark", "idle", "ctx_3", null, null, null, "hxoa/oa_4-618", NOW - 3 * 60 * MIN, false, "ready", 1)
private val LOCAL = MappedAgent("t4", "本机终端", "ended", null, null, null, null, "hxoa/hx-local", NOW - 26 * 60 * MIN, false)
private val ALL = setOf("t1", "t2", "t3", "t4")

private fun ws(m: WsMapping, online: Boolean, agents: List<MappedAgent>, wsName: String? = null, ownerGone: Boolean = false) =
    ChatWorkspace(m, m.level, MappingStatus(online, NOW, agents), wsName, ownerGone)

private val INHERIT = WorkspaceShow(ws(PROJECT_MAP, true, listOf(CODEX, CLAUDE, HARK, LOCAL)), place = "HX-AIOA", wsLabel = "HX-AIOA", connLabel = "家里 NAS", acts = ALL, now = NOW)
// 重置后新一轮还没初始化: 次行写 "新一轮, 还没有计划", 不挂上一件活的步骤
private val CODEX_RESET = CODEX.copy(gen = 3, last = NOW, session = "pending")
private val AFTER_RESET = INHERIT.copy(ws = ws(PROJECT_MAP, true, listOf(CODEX_RESET, CLAUDE, HARK, LOCAL)))

// 映射弹层的假数据: 我的两台 hxoa (公司那台离线), 家里 NAS 上三个工作区 (HX-Home 没开 workers)
private val CONNS = listOf(PickItem("c1", "家里 NAS", "", true), PickItem("c2", "公司 hxoad", Workspace.OFFLINE, false))
private val WSS = listOf(
    PickItem("0a1b2c3d4e5f", "HX-AIOA", "", true),
    PickItem("9f8e7d6c5b4a", "HX-AIOA-后端", "", true),
    PickItem("w3", "HX-Home", Workspace.NO_WORKERS, false),
)
// 弹层 (PICK, 上面两个已绑定的工作区, 添加区展开) 里两行菜单行的位置 (dp, 自上, 按 CI 出图量的): 接入 528-584, 用途输入框之后工作区 686-742;
// GlassMenu 右对齐行尾, 下面放得下贴下沿 (两个菜单下面都放得下), 放不下才翻到上方
private val CONN_ROW_BOTTOM = 584.dp
private val WS_ROW_BOTTOM = 742.dp
private val PROJECT_TITLE = Workspace.sheetTitle(MappingLevel.PROJECT, "HX-AIOA")
// #700 一层多个工作区: 家里 NAS 上的主仓与公司 hxoad 上的跨仓规则, 正在加第三个 (点了 添加工作区, 填了用途, 选中工作区即加入)
private val BINDS = listOf(WsBind("c1", "0a1b2c3d4e5f", "主仓", "HX-AIOA", "家里 NAS"), WsBind("c2", "w9", "跨仓规则", "HX-Home", "公司 hxoad"))
// 设置行的值按 App 同一个 Workspace.entryValue 算: 项目存了两个 ("已映射 2 个工作区"), 群继承它 ("继承自项目 HX-AIOA · 2 个"), 只存一个时写名字
private val TWO = PROJECT_MAP.copy(binds = BINDS)
private fun placeOf(l: MappingLevel) = if (l == MappingLevel.PROJECT) "HX-AIOA" else null
private val PROJECT_VALUE = Workspace.entryValue(MappingRead(TWO, TWO, MappingLevel.PROJECT), null, ::placeOf)
private val PROJECT_SINGLE = Workspace.entryValue(PROJECT_MAP.copy(binds = BINDS.take(1)).let { MappingRead(it, it, MappingLevel.PROJECT) }, null, ::placeOf)
private val GROUP_VALUE = Workspace.entryValue(MappingRead(null, TWO, MappingLevel.PROJECT), null, ::placeOf)
// 群信息按工作区分组: Codex 与 Claude Code 在主仓, Hark 在公司那台 (离线)
private val MULTI = INHERIT.copy(
    ws = ChatWorkspace(
        PROJECT_MAP.copy(binds = BINDS), MappingLevel.PROJECT,
        MappingStatus(
            true, NOW,
            listOf(CODEX.copy(conn = "c1", ws = "0a1b2c3d4e5f"), CLAUDE.copy(conn = "c1", ws = "0a1b2c3d4e5f"), HARK.copy(conn = "c2", ws = "w9")),
            listOf(WsBindStatus("c1", "0a1b2c3d4e5f", "HX-AIOA", "家里 NAS", "主仓", true), WsBindStatus("c2", "w9", "HX-Home", "公司 hxoad", "跨仓规则", false)),
        ),
    ),
)
private val PICK = MappingPick(BINDS, CONNS, WSS.drop(1), conn = "c1", bindNote = "后端拆分", adding = true, changed = true, title = PROJECT_TITLE)
// 打开时添加区收起, 底部只有 保存 与 取消; 列表删空后 保存 换成 删除项目映射
private val PICK_OWN = PICK.copy(own = true, changed = false, adding = false, bindNote = "")
private val PICK_EMPTIED = PICK_OWN.copy(binds = emptyList(), changed = true)
// 第一次建映射: 列表空, 保存停用, 没有删除行
private val PICK_EMPTY = MappingPick(conns = CONNS, wss = emptyList(), title = PROJECT_TITLE)
// 从域 ⋯ 与群管理打开 (继承中): 标题写层级, 首行写继承自谁, 列表从空开始 (存了就是本层覆盖)
private val PICK_DOMAIN = MappingPick(conns = CONNS, wss = WSS, conn = "c1", title = Workspace.sheetTitle(MappingLevel.DOMAIN, "前端"), note = Workspace.inheritNote(MappingLevel.PROJECT, "HX-AIOA"), level = MappingLevel.DOMAIN)
private val PICK_GROUP = MappingPick(conns = CONNS, wss = WSS, conn = "c1", title = Workspace.sheetTitle(MappingLevel.ROOM, null), note = Workspace.inheritNote(MappingLevel.PROJECT, "HX-AIOA"), level = MappingLevel.ROOM)

/** 群信息 "工作区" 段与映射设置 (#612 P6): 渲染 App 的真画法 WorkspaceView / WorkspaceMappingView (app/src/pages); 弹层, 菜单与确认框 (Dialog / Popup 窗口画不进场景) 同窗口叠在页面上, 遮罩与居中同 App。 */
class WorkspaceShotTest {
    private fun shot(name: String, toast: String? = null, page: @Composable () -> Unit) {
        // toast 是进程内的全局状态: 只在要它的那张出, 出完清掉, 不漏到别的截图
        KitToastState.current = null
        toast?.let { kitToast(it, long = true) }
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
        KitToastState.current = null
    }

    @Composable
    private fun group(s: WorkspaceShow, manage: Boolean = true) = KitPage("群信息", onBack = {}) { WorkspaceView(s, onMapping = if (manage) ({}) else null) }

    private fun page(name: String, s: WorkspaceShow, manage: Boolean = true) = shot(name) { group(s, manage) }

    private fun confirm(name: String, s: WorkspaceShow, title: String, note: String, action: String, danger: Boolean) = shot(name) {
        ShotDialog({ group(s) }) { ConfirmCard(title, note, action, danger, busy = false, error = "", onCancel = {}, onConfirm = {}) }
    }

    /** 同 App ProjectSettingsPage 的上半: 基本, 域 (行尾 ⋯), "工作区" 组的映射行。 */
    @Composable
    private fun project(mapped: String = PROJECT_VALUE, domainMenu: Boolean = false) = AdminFrame("项目设置") {
        AdminGroup("基本") {
            KitRow("名称", status = "HX-AIOA", end = { MetaChevron() })
            KitRow("可见性", status = "邀请制", end = { MetaChevron() })
        }
        AdminGroup("域 2", action = { TopBarSquare("plus", {}) }) {
            KitRow("前端", "3 个群" + if (domainMenu) " · ${Workspace.DOMAIN_OVERRIDE}" else "", lead = { GlassGlyph("tag") }, end = { Ellipsis() })
            KitRow("后端", "2 个群", lead = { GlassGlyph("tag") }, end = { Ellipsis() })
            KitRow("移动群", "把本项目的群放进另一个域", lead = { GlassGlyph("arrow-left-right") }, end = { MetaChevron() })
        }
        AdminGroup(Workspace.TITLE) { MappingEntryRow(mapped, {}) }
        AdminGroup("成员 3", action = { TopBarSquare("plus", {}) }) {
            KitRow("恒心", "hengxin", status = "管理员", lead = { GlassGlyph("user") }, end = { Ellipsis() })
        }
    }

    /** 同 App GroupSettingsPage 的群管理段: 群主与管理员才有, 末行是本群的映射 (这里继承项目)。 */
    @Composable
    private fun groupAdmin() = KitPage("群信息", onBack = {}) {
        WorkspaceView(INHERIT.copy(ws = ws(PROJECT_MAP, true, listOf(CODEX))), onMapping = {})
        SectionTitle("群管理")
        KitRowGroup {
            KitRow("群类型", status = "普通", end = { MetaChevron() })
            KitRow("显示 \"正在输入\"", end = { FlatSwitch(true) })
            MappingEntryRow(GROUP_VALUE, {})
        }
    }

    private fun sheet(name: String, p: MappingPick, at: Alignment? = null, pad: Modifier = Modifier, under: @Composable () -> Unit = { project() }, items: @Composable () -> Unit = {}) = shot(name) {
        Box(Modifier.fillMaxSize()) {
            ShotSheet(under) { MappingSheetBody(p, MappingActions()) }
            // 菜单卡 (App 里是 GlassMenu 弹窗) 按 GlassMenu 的摆法放在所点的菜单行旁
            at?.let { a -> Box(Modifier.align(a).then(pad)) { GlassMenuPreview(width = 280.dp) { items() } } }
        }
    }

    @Test fun 继承项目_在线() = page("45-ws-inherit-online", INHERIT)
    @Test fun 本群覆盖_离线() = page("45-ws-override-offline", WorkspaceShow(ws(ROOM_MAP, false, listOf(CODEX.copy(state = "idle"), LOCAL)), wsLabel = "HX-AIOA-后端", connLabel = "公司 hxoad", acts = ALL, now = NOW))
    @Test fun 待初始化() = page(
        "45-ws-pending-init",
        WorkspaceShow(
            ws(PROJECT_MAP.copy(level = MappingLevel.DOMAIN), true, listOf(CODEX.copy(session = "pending", gen = null, planStep = null, planTotal = null, ckpt = null, state = "idle"), CLAUDE)),
            place = "前端", wsLabel = "HX-AIOA", connLabel = "家里 NAS", acts = ALL, now = NOW,
        ),
    )
    @Test fun 重置确认() = confirm("45-ws-reset-confirm", INHERIT, Workspace.resetTitle("Codex"), Workspace.RESET_NOTE, Workspace.RESET_ACTION, false)
    @Test fun 重置后_第3轮() {
        shot("45-ws-after-reset", toast = "已重置, 第 3 轮") { Box(Modifier.fillMaxSize()) { group(AFTER_RESET); KitToastHost() } }
    }
    @Test fun Hark重置确认() = confirm("45-ws-hark-reset-confirm", INHERIT, Workspace.resetTitle("Hark"), Workspace.resetNote(HARK), Workspace.RESET_ACTION, false)
    @Test fun Hark重置后_贴初始化提示() = page(
        "45-ws-hark-after-reset",
        INHERIT.copy(
            ws = ws(PROJECT_MAP, true, listOf(CODEX, CLAUDE, HARK.copy(session = "pending", gen = 2), LOCAL)),
            manual = WsManual("Hark", 2, ManualPaste(Workspace.MANUAL_LINE.getValue("reset"), "你接入了 AIOA 群 后端开发 与 hxoa 工作区 HX-AIOA。\n1. ctx 登录: hxaioa ctx login hxc_7Qm2...\n2. hxoa 登录: hxoa --base https://fs.example.com --login hx_...\n3. 每步 hxoa ckpt --step N 回报, 走 issue / PR")),
        ),
    )
    @Test fun 吊销确认() = confirm("45-ws-revoke-confirm", INHERIT, Workspace.revokeTitle("Codex"), Workspace.REVOKE_LINKED, Workspace.REVOKE, true)
    @Test fun 吊销待收回() = page("45-ws-revoke-pending", INHERIT.copy(ws = ws(PROJECT_MAP, false, listOf(CODEX)), pending = listOf(CLAUDE)))
    @Test fun 非管理员() = page("45-ws-member", WorkspaceShow(ws(PROJECT_MAP, true, listOf(CODEX, CLAUDE, HARK)), place = "HX-AIOA", now = NOW), manage = false)
    @Test fun 非管理员_服务端给了工作区名() = page("45-ws-member-name", WorkspaceShow(ws(PROJECT_MAP, true, listOf(CODEX), wsName = "HX-AIOA"), place = "HX-AIOA", acts = setOf("t1"), now = NOW), manage = false)
    @Test fun 建映射的人已不在() = page("45-ws-owner-gone", WorkspaceShow(ws(PROJECT_MAP, false, emptyList(), wsName = "HX-AIOA", ownerGone = true), place = "HX-AIOA", now = NOW))
    @Test fun 多个工作区_按工作区分组() = page("45-ws-multi", MULTI)
    @Test fun 没有Agent() = page("45-ws-empty", WorkspaceShow(ws(PROJECT_MAP, true, emptyList()), place = "HX-AIOA", wsLabel = "HX-AIOA", connLabel = "家里 NAS", now = NOW))
    @Test fun 读取中() = page("45-ws-loading", WorkspaceShow())
    @Test fun 读取失败() = page("45-ws-error", WorkspaceShow(error = "网络连接失败, 没连上 AIOA"))

    @Test fun 入口_群管理() = shot("46-map-entry-group") { groupAdmin() }
    @Test fun 入口_项目设置() = shot("46-map-entry-project") { project() }
    @Test fun 入口_项目设置_一个工作区() = shot("46-map-entry-project-single") { project(mapped = PROJECT_SINGLE) }
    @Test fun 入口_域菜单() = shot("46-map-entry-domain") {
        Box(Modifier.fillMaxSize()) {
            project(domainMenu = true)
            // 同 App ProjectDomainsGroup 域行 ⋯ 菜单 (右对齐弹在 "前端" 行下)
            Box(Modifier.align(Alignment.TopEnd).padding(top = 330.dp, end = 16.dp)) {
                GlassMenuPreview {
                    GlassMenuItem("在这里建群", {}, icon = "message-square-plus")
                    GlassMenuItem("重命名", {}, icon = "pencil")
                    GlassMenuItem(RowAct.FACE.label, {}, icon = RowAct.FACE.icon)
                    GlassMenuItem(Workspace.domainMenu(true), {}, icon = "folder")
                    GlassMenuDivider()
                    GlassMenuItem("删除域", {}, icon = "trash-2", danger = true)
                }
            }
        }
    }
    @Test fun 弹层_选好了() = sheet("46-map-sheet", PICK)
    @Test fun 弹层_接入菜单() = sheet("46-map-sheet-conn-menu", PICK, Alignment.TopEnd, Modifier.padding(top = CONN_ROW_BOTTOM, end = 8.dp)) { ConnItems(PICK) {} }
    @Test fun 弹层_工作区菜单_停用项() = sheet("46-map-sheet-ws-menu", PICK, Alignment.TopEnd, Modifier.padding(top = WS_ROW_BOTTOM, end = 8.dp)) { WsItems(PICK) {} }
    @Test fun 弹层_本层有映射() = sheet("46-map-sheet-own", PICK_OWN)
    @Test fun 弹层_列表删空() = sheet("46-map-sheet-emptied", PICK_EMPTIED)
    @Test fun 弹层_用途没加进列表() = sheet("46-map-sheet-note-pending", PICK.copy(error = Workspace.NOTE_PENDING))
    @Test fun 删除项目映射确认() = shot("46-map-drop-confirm") {
        ShotDialog({ ShotSheet({ project() }) { MappingSheetBody(PICK_EMPTIED, MappingActions()) } }) {
            ConfirmCard("${Workspace.drop(MappingLevel.PROJECT)}?", Workspace.dropNote(MappingLevel.PROJECT, null), Workspace.DROP_ACTION, true, busy = false, error = "", onCancel = {}, onConfirm = {})
        }
    }
    @Test fun 入口_项目设置_未设置() = shot("46-map-entry-project-none") { project(mapped = Workspace.NONE) }
    @Test fun 弹层_第一次建() = sheet("46-map-sheet-empty", PICK_EMPTY, under = { project(mapped = Workspace.NONE) })
    @Test fun 弹层_从域菜单打开() = sheet("46-map-sheet-domain", PICK_DOMAIN)
    @Test fun 弹层_从群管理打开() = sheet("46-map-sheet-group", PICK_GROUP, under = { groupAdmin() })
    @Test fun 删除本群映射确认() = shot("46-map-drop-confirm-group") {
        ShotDialog({ ShotSheet({ groupAdmin() }) { MappingSheetBody(PICK_GROUP.copy(note = null, own = true), MappingActions()) } }) {
            ConfirmCard("${Workspace.drop(MappingLevel.ROOM)}?", Workspace.dropNote(MappingLevel.ROOM, "项目 HX-AIOA"), Workspace.DROP_ACTION, true, busy = false, error = "", onCancel = {}, onConfirm = {})
        }
    }

    /** 群信息整页: "群里的 Agent" 段在上, "工作区" 段紧接其后 (同 App GroupInfo 的顺序)。 */
    @Test fun 群信息整页() = shot("45-ws-groupinfo-full") {
        KitPage("群信息", onBack = {}) {
            SectionTitle("群里的 Agent")
            KitRowGroup {
                KitRow("Codex", "云 Agent · 用户触发 · 恒心 接入", lead = { KitAvatar("t1", 40.dp, Face.Agent(null)) }, tags = listOf(KitTag(AgentKinds.railTag(true, true), KitTone.Muted)))
                KitRow("Hark", "云 Agent · 用户触发 · 恒心 接入", lead = { KitAvatar("t3", 40.dp, Face.Agent(null)) }, tags = listOf(KitTag(AgentKinds.railTag(true, true, "bridge"), KitTone.Muted)))
            }
            WorkspaceView(INHERIT.copy(ws = ws(PROJECT_MAP, true, listOf(CODEX, HARK))), onMapping = {})
        }
    }
}
