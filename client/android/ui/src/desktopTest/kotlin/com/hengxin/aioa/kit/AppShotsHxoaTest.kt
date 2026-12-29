package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import com.hengxin.aioa.ui.cloudagent.CA_GATEWAY_DROP_NOTE
import com.hengxin.aioa.ui.cloudagent.CaGateway
import com.hengxin.aioa.ui.cloudagent.GatewaysBody
import com.hengxin.aioa.ui.cloudagent.DispatchStatsBody
import com.hengxin.aioa.ui.cloudagent.DispatchStatsUi
import com.hengxin.aioa.proto.DispatchStatsRoom
import com.hengxin.aioa.proto.QuantLine
import com.hengxin.aioa.proto.RoomDispatchStats
import com.hengxin.aioa.proto.ReceiptAgentStats
import com.hengxin.aioa.proto.ReceiptListener
import com.hengxin.aioa.proto.ReceiptStatsData
import com.hengxin.aioa.ui.cloudagent.ReceiptStatsBody
import com.hengxin.aioa.ui.cloudagent.CaRawBody
import com.hengxin.aioa.ui.cloudagent.CaRawUi
import com.hengxin.aioa.proto.CaRawLogs
import org.json.JSONObject
import com.hengxin.aioa.ui.cloudagent.ReceiptStatsUi
import com.hengxin.aioa.ui.cloudagent.GatewaysView
import com.hengxin.aioa.ui.cloudagent.caGatewayDropTitle
import com.hengxin.aioa.ui.hxoa.HxoaAgentWs
import com.hengxin.aioa.ui.hxoa.HxoaAgentWsRead
import com.hengxin.aioa.ui.hxoa.HxoaCand
import com.hengxin.aioa.ui.hxoa.HxoaGrantBody
import com.hengxin.aioa.ui.hxoa.HxoaGrantView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 云 Agent 对话页 + 号托盘的 "工作区" 授权浮层 (#749) 与 "管理接入" 叠加层 (#626 #630): 渲染 App 的真画法 HxoaGrantBody / GatewaysBody (app/src/pages), 状态是假的; 出图参数同 AppShotsCtxTest
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

private fun cand(host: String, conn: String, path: String, online: Boolean = true) = HxoaCand(conn, host, "$conn-w", path.substringAfterLast('/'), path, online)
private val AIOA_LOCAL = cand("本机", "h1", "/home/loli/code/HX-AIOA")
private val AIOA = HxoaAgentWs("github.com/hengxin666/hx-aioa", "HX-AIOA", AIOA_LOCAL, listOf(AIOA_LOCAL, cand("VPS", "h2", "/root/ws/HX-AIOA")), on = true, mapped = false)
private val HOME = cand("本机", "h1", "/home/loli/code/HX-Home").let { HxoaAgentWs("github.com/hengxin666/hx-home", "HX-Home", it, listOf(it), on = false, mapped = true) }
private val NOTES = cand("VPS", "h2", "/root/ws/notes").let { HxoaAgentWs("github.com/hengxin666/notes", "notes", it, listOf(it), on = false, mapped = false) }
private const val GUIDE = "我给你授权了这些工作区 (同一个仓库在几台机器上时由 AIOA 按机器顺序挑在线的那台):\n- HX-AIOA (https://github.com/HengXin666/HX-AIOA.git)\n- HX-Home\n\n用 `hxaioa workspaces` 拿最新列表与每个工作区的登录命令 (每项一个 HXOA_PROFILE), 按它连。"
private val DATA = HxoaAgentWsRead(listOf("g1"), listOf("本机", "VPS"), listOf(AIOA, HOME, NOTES), GUIDE)
private val OPEN = HxoaGrantView("主力号", DATA)
private val GATEWAYS = listOf(
    CaGateway("g1", "公司云 Agent", "https://agent.example.com", "v1.8.2", null, true),
    CaGateway("g2", "家里 NAS", "https://nas.example.com:8443", null, "连不上: 连接超时", true),
)

/** 同 App HxoaSheet: 对话页上的底部琉璃浮层 (ShotSheet 同窗口摆), 内容是 App 真画法。 */
@Composable
private fun HxoaShot(v: HxoaGrantView) {
    ShotSheet({}) {
        Column(Modifier.padding(horizontal = 14.dp).padding(top = 14.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            HxoaGrantBody(v)
        }
    }
}

// hxoa 插件页的机器顺序一段 (#749 切片 2): 服务端 order.ts orderSection 拼的 views 形状, 两端用通用插件界面渲染器画
private object NoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = ""
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}
private fun orderRow(id: String, name: String, i: Int, n: Int) = PvRow(
    "o:$id", name, value = "第 ${i + 1} 优先", pin = true,
    actions = listOfNotNull(
        PvAction("orderMove", "上移", mapOf("conn" to id, "by" to -1), icon = "arrow-up").takeIf { i > 0 },
        PvAction("orderMove", "下移", mapOf("conn" to id, "by" to 1), icon = "arrow-down").takeIf { i < n - 1 },
    ),
)
private val ORDER_VIEW = PluginView(
    null, listOf(
        PvNode.Section(
            "机器顺序",
            listOf(
                PvNode.Text("同一个仓库在几台机器上时, Agent 连在线的里最靠前的那台, 靠前的不在线就回落下一台。全局一份, 不按工作区单设。"),
                PvNode.Rows(listOf(orderRow("a1", "本机", 0, 2), orderRow("b2", "VPS", 1, 2))),
            ),
            "本机 > VPS",
        ),
    ),
)

/** 同 App KitConfirm 打开时: 遮罩 + 居中确认卡 (Dialog 窗口画不进场景, 用 KitConfirmPreview 同窗口摆)。 */
@Composable
private fun ConfirmOver(page: @Composable () -> Unit, title: String, note: String) {
    Box(Modifier.fillMaxSize()) {
        page()
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)))
        Box(Modifier.align(Alignment.Center).padding(horizontal = 24.dp)) { KitConfirmPreview(title, note, "删除", danger = true) }
    }
}

// 调度统计 (#1159): 三个群, 一个有排队; 2026-12-24 12:20 (UTC+8)
private val STATS = RoomDispatchStats(0L, 1798086000000L, 259_200_000L, listOf(
    DispatchStatsRoom("r1", "UI/UX产研大群", 41, 33, 3, 2, 3, 0),
    DispatchStatsRoom("r2", "HX-AIOA 开发", 17, 15, 1, 0, 1, 1),
    DispatchStatsRoom("r3", "羊毛情报", 6, 6, 0, 0, 0, 0),
), quant = listOf(
    // 可比结论 (#1736): 服务端按样例算好的两句 (上一期还没有同口径汇总, 写明哪天起有对照)
    QuantLine("doneRate", "完成率 84.4%, 上一期没有同口径记录 (每日汇总 2026-12-27 起记), 2027-01-02 起有对照", "none"),
    QuantLine("missRate", "没接成率 9.4%, 上一期没有同口径记录 (每日汇总 2026-12-27 起记), 2027-01-02 起有对照", "none"),
))

@Composable
private fun StatsShot(v: DispatchStatsUi) { ShotSheet({}) { DispatchStatsBody(v) } }

// 回执监听 (#1222): 三个桥接 Agent, 一个有在线订阅与漏发, 一个没人听; 2026-12-24 14:50 (UTC+8)
private val RECEIPTS = ReceiptStatsData(1798093481000L, 1798095000000L, 259_200_000L, listOf(
    ReceiptAgentStats("ctx:a", "Codex 桥", "r2", "HX-AIOA 开发", 5, 4, listOf(812L), 4_470_000L, 1,
        listOf(ReceiptListener("u1", "衡笙", "receipt", 4), ReceiptListener("ctx:pm", "PM", "sub", 0))),
    ReceiptAgentStats("ctx:b", "Claude 桥", "r1", "UI/UX产研大群", 3, 3, emptyList(), 1_260_000L, 0, listOf(ReceiptListener("u1", "衡笙", "receipt", 3))),
    ReceiptAgentStats("ctx:c", "羊毛巡群", "r3", "羊毛情报", 0, 0, emptyList(), 0L, 0, emptyList()),
), quant = listOf(
    QuantLine("coverage", "回执覆盖率 87.5%, 应回执全收到 100.0%, 低 12.5 个点, 变差", "bad"),
    QuantLine("saved", "省下等待 1.6 小时, 上一期没有同口径记录 (每日汇总 2026-12-27 起记), 2027-01-02 起有对照", "none"),
))

// 原始记录 (#2120 三): 一条用户, 一条带工具块与上游字段的回复, 一条对话页不画的空消息; 有更早一页
private val RAW_MSGS = """[{"id":"m1","role":"user","text":"帮我把云 Agent 页按账号重构一下","blocks":[],"createdAt":1798950000000},
{"id":"m2","role":"assistant","text":"好的, 先看接口","blocks":[{"type":"tool","name":"read_file","status":"done"}],"createdAt":1798950060000},
{"id":"m3","role":"assistant","text":"","blocks":[],"createdAt":1798950090000}]"""
private val RAW_UP = """[{"id":"m1","role":"user","content":"帮我把云 Agent 页按账号重构一下","token":"[已隐藏]"},
{"id":"m2","role":"assistant","content":[{"type":"text","text":"好的, 先看接口"},{"type":"tool_use","name":"read_file"}],"model":"gpt-5","finish":"tool_calls"},
{"id":"m3","role":"assistant","content":[{"type":"reasoning","summary":[]}]}]"""
private fun rawPage(raw: Boolean) = JSONObject("""{"messages":$RAW_MSGS,${if (raw) "\"raw\":$RAW_UP," else ""}"hasMore":true,"nextBefore":"c1"}""")

@Composable
private fun RawShot(v: CaRawUi, raw: Boolean = true) { ShotSheet({}) { CaRawBody(v, raw, {}, {}, {}) } }

@Composable
private fun ReceiptShot(v: ReceiptStatsUi) { ShotSheet({}) { ReceiptStatsBody(v) } }

class AppShotsHxoaTest {
    private fun shot(name: String, dark: Boolean = true, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    // 工作区授权 (#749 切片 2): 本机与 VPS 上的同一仓库合成一项, 经映射的锁住; 本机离线回落 VPS; 账号还没接入; 读失败 (重试)
    @Test fun 工作区授权() = shot("45-ca-hxoa-grant") { HxoaShot(OPEN) }
    @Test fun 工作区授权本机离线() = shot("45-ca-hxoa-grant-offline") {
        val vps = AIOA.candidates[1]
        HxoaShot(OPEN.copy(data = DATA.copy(order = listOf("本机 离线", "VPS"), workspaces = listOf(AIOA.copy(pick = vps, candidates = listOf(AIOA_LOCAL.copy(online = false), vps)), HOME.copy(pick = HOME.pick.copy(online = false), candidates = listOf(HOME.pick.copy(online = false))), NOTES))))
    }
    @Test fun 工作区授权未接入() = shot("45-ca-hxoa-grant-none") { HxoaShot(OPEN.copy(data = DATA.copy(grants = emptyList(), workspaces = DATA.workspaces.map { it.copy(on = false, mapped = false) }, guide = ""))) }
    @Test fun 工作区授权读失败() = shot("45-ca-hxoa-grant-error") { HxoaShot(HxoaGrantView("主力号", loadErr = "hxoad 没有回应 (502)")) }

    @Test fun hxoa页机器顺序() = shot("46-hxoa-order") { Column(Modifier.padding(16.dp)) { PluginViewBody(ORDER_VIEW, NoHost) } }

    // 管理接入: 两条接入 (一条连不上标红), 改名就地编辑, 删接入确认
    @Test fun 管理接入() = shot("46-ca-gateways") { ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS)) } }
    @Test fun 管理接入改名() = shot("46-ca-gateways-rename") { ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS, renaming = "g1")) } }
    @Test fun 管理接入删除确认() = shot("46-ca-gateways-drop") { ConfirmOver({ ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS)) } }, caGatewayDropTitle("家里 NAS"), CA_GATEWAY_DROP_NOTE) }

    // 调度统计 (#1159): 云 Agent 页右上 图表 打开; 表, 在跑按推送本地变 (r1 变 2), 空, 读失败, 在读
    @Test fun 调度统计() = shot("49-ca-dispatch-stats") { StatsShot(DispatchStatsUi(STATS)) }
    @Test fun 调度统计在跑本地变() = shot("49-ca-dispatch-stats-live") { StatsShot(DispatchStatsUi(STATS, busy = mapOf("r1" to 2))) }
    @Test fun 调度统计空() = shot("49-ca-dispatch-stats-empty") { StatsShot(DispatchStatsUi(STATS.copy(rooms = emptyList()))) }
    @Test fun 调度统计读失败() = shot("49-ca-dispatch-stats-error") { StatsShot(DispatchStatsUi(null, "服务端没有回应 (502)")) }
    @Test fun 调度统计在读() = shot("49-ca-dispatch-stats-loading") { StatsShot(DispatchStatsUi(null)) }
    // 多行 (#1735): 列表在弹层自身区域里滚, 不撑出屏幕
    @Test fun 调度统计多行() = shot("49-ca-dispatch-stats-many") { StatsShot(DispatchStatsUi(STATS.copy(rooms = List(30) { i -> STATS.rooms[i % STATS.rooms.size].copy(room = "r$i") }))) }

    // 回执监听 (#1222): 云 Agent 页右上 铃 打开; 表 (订阅中, 漏发, 没人听, 合计行), 空, 读失败, 在读; 深浅两套
    @Test fun 回执监听() { for (d in listOf(true, false)) shot("50-ca-receipt-stats", d) { ReceiptShot(ReceiptStatsUi(RECEIPTS)) } }
    @Test fun 回执监听空() { for (d in listOf(true, false)) shot("50-ca-receipt-stats-empty", d) { ReceiptShot(ReceiptStatsUi(RECEIPTS.copy(agents = emptyList()))) } }
    // #1736 二期: 判定刚上线, 窗口里只剩没判定的回合 (线上 2026-12-26 23:49 UTC 的真数 888)
    @Test fun 回执监听只剩未判定() { for (d in listOf(true, false)) shot("50-ca-receipt-stats-unjudged", d) { ReceiptShot(ReceiptStatsUi(RECEIPTS.copy(agents = emptyList(), totals = com.hengxin.aioa.proto.ReceiptTotals(0, 0, 0L, 0, 0, unjudged = 888)))) } }
    @Test fun 回执监听读失败() { for (d in listOf(true, false)) shot("50-ca-receipt-stats-error", d) { ReceiptShot(ReceiptStatsUi(null, "服务端没有回应 (502)")) } }
    @Test fun 回执监听在读() { for (d in listOf(true, false)) shot("50-ca-receipt-stats-loading", d) { ReceiptShot(ReceiptStatsUi(null)) } }
    // 原始记录 (#2120 三): 云 Agent 对话 ⋯ → 原始记录; 网关原文, 解析后, 旧服务端只有解析后, 读失败, 在读; 深浅两套
    @Test fun 原始记录() { for (d in listOf(true, false)) shot("51-ca-raw-log", d) { RawShot(CaRawUi(CaRawLogs.page(rawPage(true)))) } }
    @Test fun 原始记录解析后() = shot("51-ca-raw-log-parsed") { RawShot(CaRawUi(CaRawLogs.page(rawPage(true))), raw = false) }
    @Test fun 原始记录旧服务端() = shot("51-ca-raw-log-noraw", false) { RawShot(CaRawUi(CaRawLogs.page(rawPage(false)))) }
    @Test fun 原始记录读失败() = shot("51-ca-raw-log-error") { RawShot(CaRawUi(null, "服务端没有回应 (502)")) }
    @Test fun 原始记录在读() = shot("51-ca-raw-log-loading") { RawShot(CaRawUi(null)) }
    @Test fun 回执监听多行() = shot("50-ca-receipt-stats-many") { ReceiptShot(ReceiptStatsUi(RECEIPTS.copy(agents = List(30) { i -> RECEIPTS.agents[i % RECEIPTS.agents.size].copy(agent = "ctx:$i") }))) }
}
