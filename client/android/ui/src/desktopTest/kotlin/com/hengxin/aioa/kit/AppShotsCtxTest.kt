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
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CloudProduct
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.protocolFeatured
import com.hengxin.aioa.ui.groupinfo.AgentConnectView
import com.hengxin.aioa.ui.groupinfo.ConnectView
import com.hengxin.aioa.ui.groupinfo.CtxBotManageData
import com.hengxin.aioa.ui.groupinfo.CtxBotManageView
import com.hengxin.aioa.proto.ConnectAgent
import com.hengxin.aioa.proto.ConnectGrantState
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.ui.groupinfo.ConnectProgressView
import com.hengxin.aioa.proto.ConnectGateway
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWorkspace
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.CtxGrantTarget
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 只出深色, 铺内置壁纸并按壁纸取色
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

// 接入 Agent (#534 #571 #572 #586): 渲染 App 的真页面 AgentConnectView (app/src/pages), 产品与图标直接读协议表与 kit, 不另抄清单
const val AGENT_LINE = "帮我按照 https://oa.example.com/agent-setup/hxc_7Qm2xxxxxxxxxxxxxxxxxxxx 严格操作"
private const val POLL_TASK = "看 linux.do 最新帖子, 挑出福利和开源项目发到本群; 没有新的就不出声"
// 服务端随本群在读下发的单独展示清单, 截图用协议默认
private val FEATURED = protocolFeatured()
private val TARGETS = ConnectWs.targetsOf(
    listOf(
        ConnectGateway("gw_home", "家里", listOf(ConnectAgent("a_hark", "Hark", "acc_hark", "working", "额度剩 80%", "Hark 账号", "hark@example.com"), ConnectAgent("a_grok", "Grok", null, "unread", "额度未知", "Grok 账号", "grok@example.com"))),
        ConnectGateway("gw_office", "公司", listOf(ConnectAgent("a_muse", "Muse", null, null, "额度未知", "Muse 账号", "muse@example.com"))),
    ),
)
private val MANY_TARGETS = ConnectWs.targetsOf(
    listOf(
        ConnectGateway("gw_home", "家里", listOf(ConnectAgent("a_hark", "Hark", "acc_hark", "working", "额度剩 80%", "Hark 账号", "hark@example.com")) + (0 until 99).map { i ->
            ConnectAgent("a_${i}", "账号 ${i + 1}", "acc_${i}", "working", "额度未知", "账号 ${i + 1}", "user${i + 1}@example.com")
        }),
    ),
)
// 额度徽标四态 (#653): 正常, 取不到 (没绑账号), 出错; 多账号里没取到的是读中
private val QUOTAS = mapOf("gw_home/a_hark" to ConnectQuota.of(null, listOf(28.0)), "gw_home/a_grok" to ConnectQuota.MISSING, "gw_office/a_muse" to ConnectQuota.of("Hark 拒绝了请求 (403)", emptyList()))
private val MANY_QUOTAS = MANY_TARGETS.mapIndexedNotNull { i, t -> if (i % 4 == 3) null else t.value to listOf(ConnectQuota.of(null, listOf(35.0)), ConnectQuota.of(null, listOf(78.0)), ConnectQuota.of(null, listOf(95.0)))[i % 3] }.toMap()
private val CLOUD_USER = ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", line = AGENT_LINE, targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS)
// 接入进度 (#653): 截图用固定的此刻
private const val NOW = 1_765_600_000_000L
private val GRANT = ConnectGrantState("ctx_demo", NOW - 45_000, CtxGrantTarget("gw_home", "a_hark", "acc_hark", "p_demo"), delivered = NOW - 40_000)
private val BOT_MANAGE = CtxBotManageData("恒心的 Hark", "云 Agent · 用户触发", "恒心", true, TARGETS, TARGETS[0].target, true)

/** 点复制 (#549): copy 拿到复制框的位置, FeedbackShotTest 点它。 */
@Composable
fun AgentConnectCopyShot(copy: Modifier) = AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", line = AGENT_LINE), copyModifier = copy)

/** 我 → 外接令牌 (#311): 令牌列表, 过滤器编辑; 群成员 + 接入 Agent (#534 #571): 菜单 (复刻在 AppPagesCtx.kt), 接入页是 App 真页面 AgentConnectView: 未选, 云 Agent 用户触发 / 高级设置展开 / 名称为空 / 定时巡群, 本地 Agent, 等待, 完成; 令牌页在 App 的 ui/ctx, 结构改了同步 AppPagesCtx.kt。 */
class AppShotsCtxTest {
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

    @Test fun 外接令牌列表() = shot("40-ctx-tokens") { CtxTokensShot() }
    @Test fun 群成员加号菜单() = shot("41-agent-add-menu") { AgentAddMenuShot() }
    @Test fun 接入未选云() = shot("41-agent-connect-pick") { AgentConnectView(ConnectView(featured = FEATURED)) }
    @Test fun 接入清单未读到() = shot("41-agent-connect-featured-wait") { AgentConnectView(ConnectView(featured = null)) }
    @Test fun 接入主人改过清单() = shot("41-agent-connect-featured-mine") { AgentConnectView(ConnectView(featured = AgentFeatured(listOf("gemini"), listOf("manus", "hark")))) }
    @Test fun 接入未选本地() = shot("41-agent-connect-local-pick") { AgentConnectView(ConnectView(featured = FEATURED, family = AgentFamily.LOCAL)) }
    @Test fun 接入云Agent用户触发() = shot("41-agent-connect-cloud") { AgentConnectView(CLOUD_USER) }
    @Test fun 接入云Agent定时巡群() = shot("41-agent-connect-poll") { AgentConnectView(ConnectView(featured = FEATURED, mode = CloudMode.POLL, product = CloudProduct.HARK, name = "Hark", task = POLL_TASK, advanced = true)) }
    @Test fun 接入本地Agent() = shot("41-agent-connect-local") { AgentConnectView(ConnectView(featured = FEATURED, family = AgentFamily.LOCAL, product = CtxProduct.CLAUDE, name = "Claude Code", line = AGENT_LINE)) }
    @Test fun 接入高级设置() = shot("41-agent-connect-advanced") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", advanced = true, targets = TARGETS, target = "gw_home/a_hark")) }
    @Test fun 接入接哪个账号() = shot("41-agent-connect-target") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark")) }
    @Test fun 接入接哪个账号多账号() = shot("41-agent-connect-target-many") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = MANY_TARGETS, target = "gw_home/a_hark", quotas = MANY_QUOTAS)) }
    @Test fun 接入没有网关() = shot("41-agent-connect-target-none") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark", targets = emptyList())) }
    @Test fun 群资料Agent管理() = shot("41-ctx-bot-manage") { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}) }
    @Test fun 群资料改目标确认() = shot("41-ctx-bot-manage-confirm") { Box(Modifier.fillMaxSize(), contentAlignment = androidx.compose.ui.Alignment.Center) { KitConfirmPreview("重置 恒心的 Hark 的会话?", "改目标会重置它的会话; 旧对话保留, 不再继续。", "重置", true) } }
    @Test fun 接入名称为空() = shot("41-agent-connect-noname") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = " ")) }
    @Test fun 接入名称与群里重名() = shot("41-agent-connect-taken") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "hark ", taken = listOf("Hark", "早报"))) }
    // 同时接入工作区 (#612 P8): 群有映射, 映射离线, 接工作区时 hxoad 没连上 (502), 选了 Grok (不是 Hark, 高级设置只剩权限与谁能 @)
    @Test fun 接入同时接工作区() = shot("41-agent-connect-workspace") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.ONLINE)) }
    @Test fun 接入工作区离线() = shot("41-agent-connect-workspace-offline") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.OFFLINE)) }
    @Test fun 接入工作区出错() = shot("41-agent-connect-workspace-502") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.ONLINE, err = ConnectWs.issueError(502))) }
    @Test fun 接入工作区其他云Agent() = shot("41-agent-connect-workspace-grok") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.GROK, name = "Grok Bot", workspace = ConnectWorkspace.ONLINE, advanced = true)) }
    // 409: 映射刚被删, 重读后这一行收起, 只剩说明 (#630)
    @Test fun 接入工作区映射没了() = shot("41-agent-connect-workspace-409") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.NONE, err = ConnectWs.issueError(409))) }
    @Test fun 接入工作区关掉() = shot("41-agent-connect-workspace-off") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.ONLINE, wsOn = false)) }
    @Test fun 接入额度四态() = shot("43-agent-connect-quota") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS)) }
    @Test fun 接入进度颁发中() = shot("43-agent-connect-progress-issuing") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS, busy = true, progress = ConnectProgress.steps(null, issuing = true)), now = NOW) }
    @Test fun 接入进度送达失败() = shot("43-agent-connect-progress-fail") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS, err = "网关没送到: Hark 拒绝了请求 (403)", rotating = false, progress = ConnectProgress.steps(null, err = "网关没送到: Hark 拒绝了请求 (403)")), now = NOW) }
    @Test fun 接入进度进行中() = shot("43-agent-connect-progress-active") { ConnectProgressView(ConnectProgress.steps(GRANT, replies = listOf(NOW - 30_000)), NOW, since = GRANT.created) }
    @Test fun 接入进度完成() = shot("43-agent-connect-progress-done") { ConnectProgressView(ConnectProgress.steps(GRANT.copy(opened = NOW - 20_000), replies = listOf(NOW - 30_000), joinedAt = NOW - 5_000), NOW, since = GRANT.created) }
    @Test fun 接入等待() = shot("42-agent-connect-wait") { AgentConnectView(CLOUD_USER.copy(copied = true)) }
    @Test fun 接入完成() = shot("42-agent-connect-done") { AgentConnectView(ConnectView(featured = FEATURED, joined = "恒心的云 Agent")) }
    @Test fun 外接过滤器() = shot("43-ctx-filter") { CtxFilterShot() }
    @Test fun 外接过滤器规则弹层() = shot("44-ctx-rule-sheet") { CtxRuleSheetShot() }
}
