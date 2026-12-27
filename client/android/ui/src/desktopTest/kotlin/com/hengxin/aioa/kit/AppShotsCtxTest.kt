package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentFeatured
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CloudProduct
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.protocolFeatured
import com.hengxin.aioa.ui.groupinfo.AgentConnectView
import com.hengxin.aioa.ui.groupinfo.AgentReplaceData
import com.hengxin.aioa.ui.groupinfo.AgentReplaceTarget
import com.hengxin.aioa.ui.groupinfo.AgentReplaceView
import com.hengxin.aioa.ui.groupinfo.ConnectView
import com.hengxin.aioa.ui.groupinfo.CtxBotManageData
import com.hengxin.aioa.ui.groupinfo.CtxBotManageView
import com.hengxin.aioa.ui.groupinfo.CtxPermsData
import com.hengxin.aioa.proto.CtxReplace
import com.hengxin.aioa.proto.ReplacePhase
import com.hengxin.aioa.proto.ReplaceSide
import com.hengxin.aioa.proto.ReplaceWait
import com.hengxin.aioa.proto.PermsLogRow
import com.hengxin.aioa.ui.groupinfo.FeedReplyRow
import com.hengxin.aioa.proto.ConnectAgent
import com.hengxin.aioa.proto.ConnectGrantState
import com.hengxin.aioa.proto.ConnectProgress
import com.hengxin.aioa.proto.ConnectRoutes
import com.hengxin.aioa.proto.ConnectQuota
import com.hengxin.aioa.proto.ConnectStep
import com.hengxin.aioa.ui.cloudagent.CloudAccountAvatar
import com.hengxin.aioa.ui.groupinfo.ConnectLiveData
import com.hengxin.aioa.ui.groupinfo.ConnectLiveView
import com.hengxin.aioa.proto.ConnectGateway
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.proto.ConnectWorkspace
import com.hengxin.aioa.proto.ConnectWs
import com.hengxin.aioa.proto.ConnectWsReport
import com.hengxin.aioa.proto.CtxWsItem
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
private const val TALL = 1240
// 范围截图要看到高级设置里的范围与下面那一句
private const val SCOPE_H = 1900
private val SCOPE_PLACE = com.hengxin.aioa.proto.AgentConnect.Place(
    domain = "d:d_fe", project = "j:dev", workspace = "w:hxoa",
    names = mapOf("domain" to "前端", "project" to "开发组", "workspace" to "HX-OA"), rooms = mapOf("domain" to 3, "project" to 6, "workspace" to 14),
)

// 接入 Agent (#534 #571 #572 #586): 渲染 App 的真页面 AgentConnectView (app/src/pages), 产品与图标直接读协议表与 kit, 不另抄清单
const val AGENT_LINE = "帮我按照 https://oa.example.com/agent-setup/hxc_7Qm2xxxxxxxxxxxxxxxxxxxx 严格操作"
private const val POLL_TASK = "看 linux.do 最新帖子, 挑出福利和开源项目发到本群; 没有新的就不出声"
// 服务端随本群在读下发的单独展示清单, 截图用协议默认
private val FEATURED = protocolFeatured()
// 任务模板 (#705): 协议 agent-templates.json 原样当服务端回的数据; 选中后任务, 草稿与干活方式照 App 的 onTemplate (协议 pickTemplate)
private val TEMPLATES = com.hengxin.aioa.proto.protocolTemplates()
private const val TPL_H = 1500
private const val ROOM_TITLE = "羊毛群"
private const val OWN_TASK = "我自己写的: 群里有人问部署时先读前文再答"
private const val TPL_FAIL = "读取实例设置超时 (connectTemplates)"
private fun withTemplate(v: ConnectView, id: String, list: List<com.hengxin.aioa.proto.AgentTemplate> = TEMPLATES): ConnectView {
    val fits = com.hengxin.aioa.proto.ConnectTemplates.fits(list, v.kind)
    val s = com.hengxin.aioa.proto.ConnectTemplates.pick(com.hengxin.aioa.proto.TemplatePick(null, v.task, ""), fits, id, v.kind, ROOM_TITLE)
    val t = fits.first { it.id == id }
    return v.copy(templates = list, template = s.id, task = s.task, draft = s.draft, values = com.hengxin.aioa.proto.ConnectTemplates.values(t, v.kind, v.values))
}
// 插件按群改过的清单 (切点 agent.connect.templates, 同 Web &tpls=custom): 到货提醒提到最前, 只留三个, 加一个本群自己的
private val CUSTOM_TEMPLATES = listOf(
    TEMPLATES.first { it.id == "restock" },
    com.hengxin.aioa.proto.AgentTemplate(
        "oncall", "值班巡检", "看本群的告警与报错, 有要人处理的才 @ 值班的人", listOf("cloud-poll", "cloud-user", "local"),
        "看本群新到的告警与报错, 合并同一个根因, 有要人处理的写清影响和下一步并 @ 值班的人; 都已恢复就不出声", "每 30 分钟",
        "帮我看一下本群最近的告警与报错, 合并同一个根因, 写清影响和下一步", null,
        org.json.JSONObject("""{"source":"告警","items":[{"id":"tpl-oncall-1","site":"grafana.com","title":"api 5xx 比例升到 3.2%, 持续 12 分钟","kind":"news","status":"go","summary":"同一个根因: 数据库连接池打满; 已影响下单接口。","url":"https://example.com/oncall/5xx","verdict":{"text":"要处理","tone":"danger","note":"超过 1% 的告警线"}}]}"""),
    ),
    TEMPLATES.first { it.id == "deals" },
)
private val TARGETS = ConnectWs.targetsOf(
    listOf(
        // 与 Web ?mock=onboard 同一份: Hark 在 工作 组, Grok 没绑账号 (无邮箱, 额度取不到), Muse 额度只剩 8%
        ConnectGateway("gw_home", "家里", listOf(ConnectAgent("a_hark", "Hark", "acc_hark", "working", accountName = "Hark 账号", accountEmail = "hark@example.com", groupName = "工作"), ConnectAgent("a_grok", "Grok", null, "unread"))),
        ConnectGateway("gw_office", "公司", listOf(ConnectAgent("a_muse", "Muse", "acc_muse", null, accountName = "Muse 账号", accountEmail = "muse@example.com"))),
    ),
)
private val MANY_TARGETS = ConnectWs.targetsOf(
    listOf(
        ConnectGateway("gw_home", "家里", listOf(ConnectAgent("a_hark", "Hark", "acc_hark", "working", "额度剩 80%", "Hark 账号", "hark@example.com")) + (0 until 99).map { i ->
            ConnectAgent("a_${i}", "账号 ${i + 1}", "acc_${i}", "working", "额度未知", "账号 ${i + 1}", "user${i + 1}@example.com")
        }),
    ),
)
// 额度徽标 (#653, 同 Web): 正常 (今日 28% 与周期 41% 已用, 剩 59%), 取不到 (没绑账号), 偏低 (剩 8%); 多账号里没取到的是读中
private val QUOTAS = mapOf("gw_home/a_hark" to ConnectQuota.of(null, listOf(28.0, 41.0)), "gw_home/a_grok" to ConnectQuota.MISSING, "gw_office/a_muse" to ConnectQuota.of(null, listOf(92.0)))
private val PUSH = mapOf("mode" to listOf("push"))
private val MANY_QUOTAS = MANY_TARGETS.mapIndexedNotNull { i, t -> if (i % 4 == 3) null else t.value to listOf(ConnectQuota.of(null, listOf(35.0)), ConnectQuota.of(null, listOf(78.0)), ConnectQuota.of(null, listOf(95.0)))[i % 3] }.toMap()
private val CLOUD_USER = ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS)
private val POLL_SEND = ConnectView(featured = FEATURED, mode = CloudMode.POLL, product = CloudProduct.HARK, name = "Hark 2", task = POLL_TASK, targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS)
// 接入进度 (#653): 截图用固定的此刻
private const val NOW = 1_765_600_000_000L
private val GRANT = ConnectGrantState("ctx_demo", NOW - 45_000, CtxGrantTarget("gw_home", "a_hark", "acc_hark", "p_demo"), delivered = NOW - 40_000)
private val OPENED = GRANT.copy(opened = NOW - 20_000)
private const val DELIVER_FAIL = "网关没送到: Hark 拒绝了请求 (403)"
private fun hm(ms: Long): String = java.util.Calendar.getInstance().apply { timeInMillis = ms }.let { "%02d:%02d".format(it.get(java.util.Calendar.HOUR_OF_DAY), it.get(java.util.Calendar.MINUTE)) }
private val ME_WHO = Who("me", "恒心", WhoKind.Me, Color(0xFF9DB4FF))
private val HARK_WHO = Who("acc_hark", "Hark 账号", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")

/** 接入对话 (#654): App 嵌云 Agent 插件的 CloudAgentChat (kit ChatRoom, 不画页头), 截图用同一个 ChatRoom 与假消息; 时间与授权对齐 (送达 -40 秒, 回复 -30 秒, 打开链接 -20 秒后才说已打开)。 */
@Composable
private fun ConnectChatShot(m: Modifier, opened: Boolean) {
    val room = remember {
        ChatRoomState(ME_WHO) { hm(NOW) }.apply {
            listOfNotNull(
                ChatMsg("m1", ME_WHO, "请按下面的说明接入群聊 (接入说明已由网关送达)。", hm(NOW - 40_000)),
                ChatMsg("m2", HARK_WHO, "收到, 正在读取接入说明并登录群聊…", hm(NOW - 30_000)),
                if (opened) ChatMsg("m3", HARK_WHO, "已打开接入链接, 正在用令牌登录。", hm(NOW - 15_000)) else null,
            ).forEach { append(it, animate = false) }
            names = false
            hint = "发给 Hark 账号"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> if (who.kind == WhoKind.Me) KitAvatar(who.name, size, Face.Person(samplePhoto(2))) else CloudAccountAvatar(who.id, size) }
        }
    }
    ChatRoom(room, handler, HARK_WHO.name, modifier = m, header = false)
}

/** 接入后整窗 (#654 盲审): 账号条 + 接入进度 + 内嵌对话, 完成时标题 "<名称> 已接入" 与底部 完成。 */
@Composable
private fun LiveShot(steps: List<ConnectStep>, joined: String = "", quota: ConnectQuota = QUOTAS.getValue("gw_home/a_hark"), opened: Boolean = false) =
    AgentConnectView(CLOUD_USER.copy(line = null, copied = true, joined = joined), now = NOW, live = { m ->
        ConnectLiveView(ConnectLiveData("Hark", "acc_hark", "hark@example.com", steps, GRANT.created, quota), NOW, {}, m) { cm -> ConnectChatShot(cm, opened) }
    })

/** 定时巡群 (如早报, 含网关直送接入的) 设置页 "基本" 一段的同一行 FeedReplyRow (#710): 页面外壳在 App, 这里只摆这一段。 */
@Composable
private fun PollFeedSection(on: Boolean) = androidx.compose.foundation.layout.Column(Modifier.padding(16.dp), verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)) {
    Text("Codex 早报 · 定时巡群 设置", Aioa.colors.text, 17, weight = androidx.compose.ui.text.font.FontWeight.SemiBold)
    Text("基本", Aioa.colors.textSecondary, 13)
    KitRowGroup {
        KitRow("名字", value = "Codex 早报")
        KitRow("可读的群", value = "本群")
        FeedReplyRow(on, true) {}
    }
}

private const val POLL_FEED_H = 420
// #882: 权限编辑 (本地 Agent 允许集五项, 勾了读 / 被 @ / 发, 改成去掉发消息未保存) 与变更记录
private const val PERMS_H = 1250
private const val PERMS_AT = 1_766_300_000_000L
private val PERMS = CtxPermsData(
    allowed = listOf("read", "listen", "send", "dispatch", "register"),
    picked = listOf("read", "listen"),
    saved = listOf("read", "listen", "send"),
    log = listOf(
        PermsLogRow("恒心", PERMS_AT, listOf("read", "listen"), listOf("read", "listen", "send")),
        PermsLogRow("恒心", PERMS_AT + 3_600_000, listOf("read", "listen", "send", "dispatch"), listOf("read", "listen", "send")),
    ),
    logOpen = true,
)
private val BOT_MANAGE = CtxBotManageData("恒心的 Hark", "云 Agent · 用户触发", "恒心", true, TARGETS, TARGETS[0].target, true)

// 无损替换 (#2153): 选账号 / 第 4 步等报到 / 宽限可撤回
private val REPLACE_TARGETS = TARGETS.filter { it.target.agentId != "a_hark" }.map { AgentReplaceTarget(it.value, "${it.gatewayName} / ${it.label}", it.target) }
private val REPLACE_SIDE = ReplaceSide(CtxGrantTarget("gw_home", "a_hark", "acc_hark", "p1"), "hark")
private val REPLACE_TO = ReplaceSide(CtxGrantTarget("gw_home", "a_spare", "acc_spare"), "hark")
private val REPLACE_PICK = AgentReplaceData("恒心的 Hark", "Hark · 恒心的 Hark", REPLACE_TARGETS, products = CloudProduct.entries.take(3), product = "hark", pick = REPLACE_TARGETS.firstOrNull()?.value.orEmpty())
private val REPLACE_JOINING = REPLACE_PICK.copy(st = CtxReplace(ReplacePhase.JOINING, 4, 1_766_000_000_000L, 1_766_000_180_000L, "ctx_shadow", ReplaceWait.TURN, REPLACE_SIDE, REPLACE_TO))
private val REPLACE_GRACE = REPLACE_PICK.copy(st = CtxReplace(ReplacePhase.GRACE, 6, 1_766_000_000_000L, 1_766_000_600_000L, "ctx_shadow", ReplaceWait.TURN, REPLACE_SIDE, REPLACE_TO, switched = 1_766_000_000_000L), now = 1_766_000_060_000L)

/** 点复制 (#549): copy 拿到复制框的位置, FeedbackShotTest 点它。 */
@Composable
fun AgentConnectCopyShot(copy: Modifier) = AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", line = AGENT_LINE), copyModifier = copy)

/** 我 → 外接令牌 (#311): 令牌列表, 过滤器编辑; 群成员 + 接入 Agent (#534 #571): 菜单 (复刻在 AppPagesCtx.kt), 接入页是 App 真页面 AgentConnectView: 未选, 云 Agent 用户触发 / 高级设置展开 / 名称为空 / 定时巡群, 本地 Agent, 等待, 完成; 令牌页在 App 的 ui/ctx, 结构改了同步 AppPagesCtx.kt。 */
class AppShotsCtxTest {
    // h: 长图 (整页一屏放下, 看列表下面的提醒)
    private fun shot(name: String, dark: Boolean = true, h: Int = H, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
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

    @Test fun 外接令牌列表() = shot("40-ctx-tokens") { CtxTokensShot() }
    @Test fun 群成员加号菜单() = shot("41-agent-add-menu") { AgentAddMenuShot() }
    @Test fun 接入未选云() = shot("41-agent-connect-pick") { AgentConnectView(ConnectView(featured = FEATURED)) }
    @Test fun 接入清单未读到() = shot("41-agent-connect-featured-wait") { AgentConnectView(ConnectView(featured = null)) }
    @Test fun 接入主人改过清单() = shot("41-agent-connect-featured-mine") { AgentConnectView(ConnectView(featured = AgentFeatured(listOf("gemini"), listOf("manus", "hark")))) }
    @Test fun 接入未选本地() = shot("41-agent-connect-local-pick") { AgentConnectView(ConnectView(featured = FEATURED, family = AgentFamily.LOCAL)) }
    @Test fun 接入云Agent用户触发() = shot("41-agent-connect-cloud") { AgentConnectView(CLOUD_USER) }
    @Test fun 接入云Agent用户触发浅色() = shot("41-agent-connect-cloud", dark = false) { AgentConnectView(CLOUD_USER) }
    // 范围 (#723): 群在开发组的前端域里, 高级设置最前是 范围; 群不在域里不列本域
    // 范围 (#723): 群在开发组的前端域里, 高级设置最前是 范围 (层级名与群数); 选了非本群下面一句后果, 本工作区是警告条; 群不在域里不列本域; 不在任何项目里不出范围; 收起时摘要以 "范围 本群" 开头
    private fun scopeShots(name: String, v: ConnectView) { shot(name, h = SCOPE_H) { AgentConnectView(v) }; shot(name, dark = false, h = SCOPE_H) { AgentConnectView(v) } }
    private fun scoped(pick: String) = CLOUD_USER.copy(place = SCOPE_PLACE, advanced = true, values = CLOUD_USER.values + ("scope" to listOf(pick)))
    @Test fun 接入范围() = scopeShots("41-agent-connect-scope", CLOUD_USER.copy(place = SCOPE_PLACE, advanced = true))
    @Test fun 接入范围本域() = scopeShots("41-agent-connect-scope-domain", scoped("domain"))
    @Test fun 接入范围本项目() = scopeShots("41-agent-connect-scope-project-pick", scoped("project"))
    @Test fun 接入范围本工作区() = scopeShots("41-agent-connect-scope-workspace", scoped("workspace"))
    @Test fun 接入范围不在域里() = scopeShots("41-agent-connect-scope-project", CLOUD_USER.copy(place = SCOPE_PLACE.copy(domain = null), advanced = true))
    @Test fun 接入范围不在项目里() = scopeShots("41-agent-connect-scope-none", CLOUD_USER.copy(advanced = true))
    // 从议题里打开 (#844, 同 Web): 不给定时巡群 (App 传 canPoll = false), 范围最前多 本议题 (带议题名) 并选中, 下面一句说清只读这个议题; 名称上方写在议题里 @ 它
    @Test fun 接入范围本议题() = scopeShots(
        "41-agent-connect-scope-topic",
        CLOUD_USER.copy(
            canPoll = false, product = CloudProduct.GROK, name = "Grok Bot", via = ConnectRoutes.VIA_COPY, target = null,
            place = SCOPE_PLACE.copy(topic = com.hengxin.aioa.proto.AgentConnect.Topic(42, "登录页白屏")), advanced = true, values = CLOUD_USER.values + ("scope" to listOf("topic")),
        ),
    )
    @Test fun 接入范围收起() = scopeShots("41-agent-connect-scope-collapsed", CLOUD_USER.copy(place = SCOPE_PLACE))
    @Test fun 接入用户触发复制提示词() = shot("41-agent-connect-cloud-copy") { AgentConnectView(CLOUD_USER.copy(via = ConnectRoutes.VIA_COPY, target = null)) }
    @Test fun 接入用户触发已生成() = shot("41-agent-connect-cloud-copy-line") { AgentConnectView(CLOUD_USER.copy(via = ConnectRoutes.VIA_COPY, target = null, line = AGENT_LINE)) }
    @Test fun 接入仅推送直接发送() = shot("41-agent-connect-push-send") { AgentConnectView(POLL_SEND.copy(values = PUSH, advanced = true)) }
    @Test fun 接入仅推送复制提示词() = shot("41-agent-connect-push-copy") { AgentConnectView(POLL_SEND.copy(values = PUSH, via = ConnectRoutes.VIA_COPY, target = null, line = AGENT_LINE)) }
    @Test fun 接入额度偏低提醒() = shot("43-agent-connect-quota-low", h = TALL) { AgentConnectView(CLOUD_USER.copy(target = "gw_office/a_muse", name = "Muse")) }
    @Test fun 接入云Agent定时巡群() = shot("41-agent-connect-poll") { AgentConnectView(ConnectView(featured = FEATURED, mode = CloudMode.POLL, product = CloudProduct.HARK, name = "Hark 2", task = POLL_TASK, advanced = true)) }
    // 定时巡群也能经网关直送 (#693): 直接发送选了账号; 复制提示词时不画账号列表, 给一句话
    @Test fun 接入定时巡群直接发送() = shot("41-agent-connect-poll-send") { AgentConnectView(POLL_SEND) }
    @Test fun 接入定时巡群复制提示词() = shot("41-agent-connect-poll-copy") { AgentConnectView(POLL_SEND.copy(via = ConnectRoutes.VIA_COPY, target = null, line = AGENT_LINE)) }
    @Test fun 接入本地Agent() = shot("41-agent-connect-local") { AgentConnectView(ConnectView(featured = FEATURED, family = AgentFamily.LOCAL, product = CtxProduct.CLAUDE, name = "Claude Code", line = AGENT_LINE)) }
    @Test fun 接入高级设置() = shot("41-agent-connect-advanced") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", advanced = true, targets = TARGETS, target = "gw_home/a_hark")) }
    @Test fun 接入接哪个账号() = shot("41-agent-connect-target") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark")) }
    @Test fun 接入接哪个账号多账号() = shot("41-agent-connect-target-many") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = MANY_TARGETS, target = "gw_home/a_hark", quotas = MANY_QUOTAS)) }
    // 第三个页签 消息推送 (#747): 已有一把 (打码), 刚生成 (明文只给一次), 还没有; 亮暗
    private fun pushShot(name: String, k: com.hengxin.aioa.ui.groupinfo.PushKeyState) = listOf(true, false).forEach { d ->
        shot(name, dark = d) { AgentConnectView(ConnectView(featured = FEATURED, push = true), pushKey = k, origin = "https://aioa.example.com") }
    }
    @Test fun 接入消息推送已有() = pushShot("47-agent-connect-push-key", com.hengxin.aioa.ui.groupinfo.PushKeyState(false, "ak_3f9c"))
    @Test fun 接入消息推送刚生成() = pushShot("47-agent-connect-push-new", com.hengxin.aioa.ui.groupinfo.PushKeyState(false, "ak_3f9c", "ak_3f9c2b7e11d04a8c9f6e"))
    @Test fun 接入消息推送还没有() = pushShot("47-agent-connect-push-none", com.hengxin.aioa.ui.groupinfo.PushKeyState(false))
    // 账号列表 (#747): 框, 标题总数, 组头文件夹与数量, 空分组 备用; 长按行的菜单
    private val edit = com.hengxin.aioa.ui.groupinfo.TargetEdit(
        groups = mapOf("gw_home" to listOf(com.hengxin.aioa.ui.groupinfo.TargetGroup("g1", "工作"), com.hengxin.aioa.ui.groupinfo.TargetGroup("g9", "备用"))),
        groupOf = mapOf("gw_home/acc_hark" to "g1"),
    )
    @Test fun 接入账号列表分组() = listOf(true, false).forEach { d -> shot("47-agent-connect-target-groups", dark = d, h = TALL) { AgentConnectView(CLOUD_USER, edit = edit) } }
    @Test fun 接入账号列表多账号框() = listOf(true, false).forEach { d -> shot("47-agent-connect-target-frame", dark = d, h = TALL) { AgentConnectView(CLOUD_USER.copy(targets = MANY_TARGETS, quotas = MANY_QUOTAS), edit = edit) } }
    @Test fun 接入账号长按菜单() = shot("47-agent-connect-target-menu", h = TALL) { AgentConnectView(CLOUD_USER, edit = edit, menuOf = "gw_home/a_hark") }
    @Test fun 接入没有网关() = shot("41-agent-connect-target-none") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark", targets = emptyList())) }
    @Test fun 接入任务模板未选() = shot("44-agent-connect-templates") { AgentConnectView(POLL_SEND.copy(task = "", templates = TEMPLATES)) }
    @Test fun 接入任务模板在读() = shot("44-agent-connect-templates-loading") { AgentConnectView(POLL_SEND.copy(task = "", templates = null)) }
    @Test fun 接入任务模板没取到() = shot("44-agent-connect-templates-error") { AgentConnectView(POLL_SEND.copy(task = "", templates = null, templatesErr = TPL_FAIL)) }
    @Test fun 接入任务模板插件改过() = shot("44-agent-connect-templates-custom") { AgentConnectView(POLL_SEND.copy(task = "", templates = CUSTOM_TEMPLATES)) }
    @Test fun 接入任务模板羊毛优惠() = shot("44-agent-connect-template-deals", h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = ""), "deals")) }
    @Test fun 接入任务模板羊毛优惠浅色() = shot("44-agent-connect-template-deals", dark = false, h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = ""), "deals")) }
    // #710: 示例卡按新字段 (与你有关, 金句, 打断) 重写后的两种: 盯动态 (打断卡), 每日简报 (带金句的一眼卡)
    @Test fun 接入任务模板盯动态() = shot("44-agent-connect-template-watch", h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = ""), "watch")) }
    @Test fun 接入任务模板每日简报() = shot("44-agent-connect-template-daily", h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = ""), "daily")) }
    @Test fun 接入任务模板到货提醒() = shot("44-agent-connect-template-restock", h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = ""), "restock")) }
    // #789: 只有定时巡群有任务框与模板; 本地与用户触发即使服务端给了模板也只写 "接入后在群里 @ 它下指令"
    @Test fun 接入本地无任务框() = shot("48-agent-connect-notask-local") { AgentConnectView(ConnectView(featured = FEATURED, family = AgentFamily.LOCAL, product = CtxProduct.CODEX, name = "Codex", templates = TEMPLATES)) }
    @Test fun 接入用户触发无任务框() = shot("48-agent-connect-notask-user") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.GROK, name = "Grok", templates = TEMPLATES, targets = emptyList())) }
    @Test fun 接入定时巡群仍有任务框() = shot("48-agent-connect-notask-poll", h = TPL_H) { AgentConnectView(ConnectView(featured = FEATURED, mode = CloudMode.POLL, product = CloudProduct.HARK, name = "早报", templates = TEMPLATES, targets = emptyList())) }
    @Test fun 接入任务模板换掉自己写的() = shot("44-agent-connect-template-draft", h = TPL_H) { AgentConnectView(withTemplate(POLL_SEND.copy(task = OWN_TASK), "deals")) }
    // #711: 没设图画产品品牌, 没有 "头像恢复默认"; 设过图画这张 (与 04-group-*-custom 同一张), 底部多 "头像恢复默认"
    @Test fun 群资料Agent管理() = shot("41-ctx-bot-manage") { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), onAvatar = {}, onUnface = null) }
    @Test fun 群资料Agent管理_设过图() = shot("41-ctx-bot-manage-custom") { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK, samplePhoto(HARK_PHOTO)), onAvatar = {}, onUnface = {}) }
    // #710: 回复按信息流展示关掉 (归档仍开)
    @Test fun 群资料Agent管理信息流关() = shot("41-ctx-bot-manage-feed-off") { CtxBotManageView(BOT_MANAGE.copy(feed = false), onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), onAvatar = {}) }
    // #710 二轮: 定时巡群也有同一个开关 (开 / 关)
    @Test fun 定时巡群信息流开关() = shot("41-poll-feed-on", h = POLL_FEED_H) { PollFeedSection(true) }
    @Test fun 定时巡群信息流开关关() = shot("41-poll-feed-off", h = POLL_FEED_H) { PollFeedSection(false) }
    @Test fun 定时巡群信息流开关浅色() = shot("41-poll-feed-on", dark = false, h = POLL_FEED_H) { PollFeedSection(true) }
    // #1252: 点自己接入的 Agent 头像直接进的设置, 名称框可就地改
    @Test fun 点头像进设置() = shot("41-ctx-bot-manage-avatar") { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), onAvatar = {}, onRename = {}) }
    @Test fun 点头像进设置浅色() = shot("41-ctx-bot-manage-avatar", dark = false) { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), onAvatar = {}, onRename = {}) }
    @Test fun 群资料Agent管理浅色() = shot("41-ctx-bot-manage", dark = false) { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), onAvatar = {}) }
    // #2153: 替换为… 弹窗 (选账号 / 第 4 步等报到 / 宽限可撤回)
    @Test fun 替换为() = shot("42-agent-replace", h = SCOPE_H) { AgentReplaceView(REPLACE_PICK, onClose = {}) }
    @Test fun 替换为等报到() = shot("42-agent-replace-joining", h = TALL) { AgentReplaceView(REPLACE_JOINING, onClose = {}) }
    @Test fun 替换为宽限() = shot("42-agent-replace-grace", h = TALL) { AgentReplaceView(REPLACE_GRACE, onClose = {}) }
    @Test fun 群资料Agent管理权限() = shot("41-ctx-bot-manage-perms", h = PERMS_H) { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), perms = PERMS) }
    @Test fun 群资料Agent管理权限浅色() = shot("41-ctx-bot-manage-perms", dark = false, h = PERMS_H) { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), perms = PERMS) }
    @Test fun 群资料Agent管理权限全取消() = shot("41-ctx-bot-manage-perms-empty", h = PERMS_H) { CtxBotManageView(BOT_MANAGE, onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), perms = PERMS.copy(picked = emptyList(), log = emptyList())) }
    @Test fun 群资料Agent管理权限保存失败() = shot("41-ctx-bot-manage-perms-400", h = PERMS_H) { CtxBotManageView(BOT_MANAGE, err = "这个 Agent 不能有这些权限", onClose = {}, onPick = {}, onFlip = {}, face = Face.Agent(AgentBrand.HARK), perms = PERMS) }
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
    // #926: 颁发后有工作区项没接上, 开关下逐项警示 (同 Web)
    @Test fun 接入工作区部分跳过() = shot("41-agent-connect-workspace-partial") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.ONLINE, wsReport = ConnectWsReport.text(listOf(CtxWsItem("主仓", true), CtxWsItem("HX-Home", false, "建不了连接令牌: 工作区不在了"))))) }
    @Test fun 接入工作区关掉() = shot("41-agent-connect-workspace-off") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", workspace = ConnectWorkspace.ONLINE, wsOn = false)) }
    @Test fun 接入额度四态() = shot("43-agent-connect-quota") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS)) }
    @Test fun 接入进度颁发中() = shot("43-agent-connect-progress-issuing") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS, busy = true, progress = ConnectProgress.steps(null, issuing = true)), now = NOW) }
    @Test fun 接入进度送达失败() = shot("43-agent-connect-progress-fail") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS, err = DELIVER_FAIL, rotating = false, progress = ConnectProgress.steps(null, err = DELIVER_FAIL)), now = NOW) }
    // 换 IP 也没成: 按钮留着能再试, 原话在它下面
    @Test fun 接入换IP失败() = shot("43-agent-connect-progress-rotate-fail") { AgentConnectView(ConnectView(featured = FEATURED, product = CloudProduct.HARK, name = "Hark 2", targets = TARGETS, target = "gw_home/a_hark", quotas = QUOTAS, err = DELIVER_FAIL, rotating = false, rotateErr = "代理池里没有可用的 IP", progress = ConnectProgress.steps(null, err = DELIVER_FAIL)), now = NOW) }
    // 接入后整窗 (#654): 进行中 (已回复, 等打开链接), 完成, 账号没有额度数据
    @Test fun 接入实时进行中() = shot("43-agent-connect-live-active") { LiveShot(ConnectProgress.steps(GRANT, replies = listOf(NOW - 30_000))) }
    @Test fun 接入实时完成() = shot("43-agent-connect-live-done") { LiveShot(ConnectProgress.steps(OPENED, replies = listOf(NOW - 30_000), joinedAt = NOW - 5_000), joined = "Hark 2", opened = true) }
    @Test fun 接入实时无额度数据() = shot("43-agent-connect-live-noquota") { LiveShot(ConnectProgress.steps(GRANT, replies = listOf(NOW - 30_000)), quota = ConnectQuota.of(null, emptyList())) }
    @Test fun 接入等待() = shot("42-agent-connect-wait") { AgentConnectView(CLOUD_USER.copy(via = ConnectRoutes.VIA_COPY, target = null, line = AGENT_LINE, copied = true)) }
    @Test fun 接入完成() = shot("42-agent-connect-done") { AgentConnectView(ConnectView(featured = FEATURED, joined = "恒心的云 Agent")) }
    @Test fun 外接过滤器() = shot("43-ctx-filter") { CtxFilterShot() }
    @Test fun 外接过滤器规则弹层() = shot("44-ctx-rule-sheet") { CtxRuleSheetShot() }
}
