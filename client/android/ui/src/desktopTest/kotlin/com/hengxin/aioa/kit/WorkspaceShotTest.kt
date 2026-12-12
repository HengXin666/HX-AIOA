package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ChatWorkspace
import com.hengxin.aioa.proto.ManualPaste
import com.hengxin.aioa.proto.MappedAgent
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.MappingStatus
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.proto.WsCkpt
import com.hengxin.aioa.proto.WsMapping
import com.hengxin.aioa.ui.groupinfo.WorkspaceShow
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

/** 群信息 "工作区" 段 (#612 P6): 渲染 App 的真画法 WorkspaceView (app/src/pages), 继承 / 覆盖, 在线 / 离线, 待初始化, 重置后, 吊销待收回, 非管理员, 建映射的人已走, 读取中与失败, 重置确认。 */
class WorkspaceShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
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
    }

    private fun page(name: String, s: WorkspaceShow, manage: Boolean = true) = shot(name) {
        KitPage("群信息", onBack = {}) { WorkspaceView(s, onMapping = if (manage) ({}) else null) }
    }

    @Test fun 继承项目_在线() = page("45-ws-inherit-online", INHERIT)
    @Test fun 本群覆盖_离线() = page("45-ws-override-offline", WorkspaceShow(ws(ROOM_MAP, false, listOf(CODEX.copy(online = false, state = "idle"), LOCAL)), wsLabel = "HX-AIOA-后端", connLabel = "公司 hxoad", acts = ALL, now = NOW))
    @Test fun 待初始化() = page(
        "45-ws-pending-init",
        WorkspaceShow(
            ws(PROJECT_MAP.copy(level = MappingLevel.DOMAIN), true, listOf(CODEX.copy(session = "pending", gen = null, planStep = null, planTotal = null, ckpt = null, state = "idle"), CLAUDE)),
            place = "前端", wsLabel = "HX-AIOA", connLabel = "家里 NAS", acts = ALL, now = NOW,
        ),
    )
    @Test fun 重置后_Hark贴初始化提示() = page(
        "45-ws-after-reset",
        INHERIT.copy(
            ws = ws(PROJECT_MAP, true, listOf(CODEX, HARK.copy(session = "pending", gen = 2))),
            manual = WsManual("Hark", 2, ManualPaste(Workspace.MANUAL_LINE.getValue("reset"), "你接入了 AIOA 群 后端开发 与 hxoa 工作区 HX-AIOA。\n1. ctx 登录: hxaioa ctx login hxc_7Qm2...\n2. hxoa 登录: hxoa --base https://fs.example.com --login hx_...\n3. 每步 hxoa ckpt --step N 回报, 走 issue / PR")),
        ),
    )
    @Test fun 吊销待收回() = page("45-ws-revoke-pending", INHERIT.copy(ws = ws(PROJECT_MAP, false, listOf(CODEX.copy(online = false))), pending = listOf(CLAUDE)))
    @Test fun 非管理员() = page("45-ws-member", WorkspaceShow(ws(PROJECT_MAP, true, listOf(CODEX, CLAUDE, HARK)), place = "HX-AIOA", now = NOW), manage = false)
    @Test fun 非管理员_服务端给了工作区名() = page("45-ws-member-name", WorkspaceShow(ws(PROJECT_MAP, true, listOf(CODEX), wsName = "HX-AIOA"), place = "HX-AIOA", acts = setOf("t1"), now = NOW), manage = false)
    @Test fun 建映射的人已不在() = page("45-ws-owner-gone", WorkspaceShow(ws(PROJECT_MAP, false, emptyList(), wsName = "HX-AIOA", ownerGone = true), place = "HX-AIOA", now = NOW))
    @Test fun 没有Agent() = page("45-ws-empty", WorkspaceShow(ws(PROJECT_MAP, true, emptyList()), place = "HX-AIOA", wsLabel = "HX-AIOA", connLabel = "家里 NAS", now = NOW))
    @Test fun 读取中() = page("45-ws-loading", WorkspaceShow())
    @Test fun 读取失败() = page("45-ws-error", WorkspaceShow(error = "hxoa 502: 连不上 hxoad"))
    @Test fun 重置确认() = shot("45-ws-reset-confirm") {
        Box(Modifier.fillMaxSize()) { KitConfirmPreview(Workspace.resetTitle("Codex"), Workspace.RESET_NOTE, Workspace.RESET_ACTION, false) }
    }
    @Test fun 吊销确认() = shot("45-ws-revoke-confirm") {
        Box(Modifier.fillMaxSize()) { KitConfirmPreview(Workspace.revokeTitle("Codex"), Workspace.REVOKE_LINKED, Workspace.REVOKE, true) }
    }
}
