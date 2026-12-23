package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentGroups
import com.hengxin.aioa.proto.AgentLine
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.CtxAgentGroup
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.NOTIFY_INHERIT_LABEL
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.notifyLabel

// 复刻 app/.../ui 的非资源类内部页 (AgentPage, cloudagent/CaAccountList + CaAccountInfo, todo/TodoBoard, groupinfo/*) 的排法, 假数据
private val ROW_INSET = 68.dp

/** 成员头像: 同 App 的 ChatAvatar, 没图时 kit 的中性人形。 */
@Composable
internal fun PersonLead(name: String) = KitAvatar(name, META_LEAD, Face.Person(null))

private data class Reader(val name: String, val kind: AgentKind?, val issuer: String, val brand: AgentBrand?, val at: Boolean = true)
private val READERS = listOf(
    Reader("恒心的 Hark", AgentKind.CLOUD_USER, "恒心", AgentBrand.HARK),
    Reader("小红的 Hark 2", AgentKind.CLOUD_USER, "小红", AgentBrand.HARK),
    Reader("小明的 Claude Code", AgentKind.LOCAL, "小明", AgentBrand.CLAUDE),
    // 没单独展示的产品画通用图形 (#589 #590)
    Reader("小雨的 Gemini", AgentKind.LOCAL, "小雨", null, at = false),
)
// 自助接入的分组 (#877): 两个 Hark 一组展开, Claude Code 一组折叠, Gemini 与定时巡群 Codex 早报收进最后一组 "未分组 (2)"
private val READER_GROUPS = mapOf(
    "恒心的 Hark" to CtxAgentGroup("HX-AIOA", "写代码", "主账号"),
    "小红的 Hark 2" to CtxAgentGroup("HX-AIOA", "写代码", "主账号"),
    "小明的 Claude Code" to CtxAgentGroup("HX-OA", "评审", "未注明"),
)
private val READER_FOLDED = setOf(READER_GROUPS.getValue("小明的 Claude Code").key)

/** 小标题 + KitRowGroup (App 里的 GiSection / 搜索结果分组)。 */
@Composable
internal fun ShotSection(title: String, count: Int = 0, action: String = "", content: @Composable ColumnScope.() -> Unit) {
    if (title.isNotEmpty()) SectionTitle(title, count, action = action) else Spacer(Modifier.height(16.dp))
    KitRowGroup(content = content)
}

/** Agent 页: 任务概况活动卡 + 电脑 + 进行中任务卡。 */
@Composable
fun AgentTasksShot() {
    val c = Aioa.colors
    PageFrame("Agent", {}) {
        Card {
            BigReadout("任务", "9", unit = "个", note = "1 个等你确认")
            TickMeter(listOf(TickPart(1 / 9f, c.warning, "等我确认"), TickPart(2 / 9f, c.accent, "运行中"), TickPart(6 / 9f, c.textSecondary, "已结束")))
            Readouts(listOf(Readout("等我确认", "1"), Readout("运行中", "2"), Readout("已结束", "6")), Modifier.padding(top = 4.dp))
        }
        Column {
            SectionTitle("电脑", 2)
            KitRowGroup {
                KitRow("hx-desktop", status = "在线", statusColor = c.success, lead = { GlassGlyph("monitor") })
                KitRow("nas-01", status = "在线", statusColor = c.success, lead = { GlassGlyph("monitor") })
                KitRow("old-laptop", status = "离线", lead = { GlassGlyph("monitor") })
            }
        }
        SectionTitle("进行中", 3, strong = true)
        TaskCard(
            TaskCardData(
                "1", "Codex", "重构 MailList", TaskPhase.Waiting, "2 分钟前", question = "运行 npm test?",
                options = listOf(TaskOption("y", "批准一次", ButtonStyle.Primary), TaskOption("n", "拒绝")),
            ),
            CardState.Ready, onOption = {},
        )
        TaskCard(TaskCardData("2", "Claude", "审 PR #231", TaskPhase.Running, "刚刚", progress = 0.35f, step = "读第 4 个文件"), CardState.Ready)
    }
}

/** 云 Agent 看板列表: 搜索井 + 最近的回复 + 分组账号 (KitRow + 细额度刻度条)。 */
@Composable
fun CloudBoardShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().padding(horizontal = PAGE_MARGIN, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) { Chip("主网关", true) {}; Chip("备用", false) {} }
            TopBarRound("refresh-cw", false) {}
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Field("", {}, Modifier.weight(1f), placeholder = "搜索 12 个账号", lead = { Icon("search", c.textSecondary, 16.dp) })
            TopBarRound("folder", false) {}
        }
        SectionTitle("最近的回复", 1)
        KitRowGroup {
            KitRow("小克", "把周报里的图换成新组件", lead = { PersonLead("克") }, end = { SoftTag("回复中", c.accent) })
            KitRow("阿博", "测试全部通过", lead = { PersonLead("博") }, end = { SoftTag("已回复", c.success) })
        }
        // #906 三级分组树 (同 App CaAccountList.GroupBranch): 一级三类正文色, 下级缩进一级, 计数是子孙账号数, 账号带平台徽标
        TreeHead("AIOA使用中", 2, 1, 0)
        TreeHead("Hark", 1, 1, 1)
        TreeHead("调度中", 1, 1, 2)
        Indented(2) { KitRowGroup { Account("小克", "思考中 · 调用工具 read_file", "62%", c.text, "", 0.38f, c.success, working = true, platform = "hark") } }
        TreeHead("待命", 1, 0, 1)
        Indented(1) { KitRowGroup { Account("阿博", "HX-AIOA 重构 · bo@example.com", "18%", c.danger, "14:20", 0.82f, c.danger, platform = "hark") } }
        TreeHead("本地使用中", 0, 0, 0)
        KitRowGroup { Text("空分组", c.textSecondary, 12, Modifier.padding(14.dp)) }
        TreeHead("未使用", 1, 0, 0)
        TreeHead("满额度", 1, 0, 1)
        Indented(1) { KitRowGroup { Account("小七", "空闲", "91%", c.text, "昨天", 0.09f, c.success, platform = "hark") } }
    }
}

private val TREE_INDENT = 14.dp

@Composable
private fun Indented(depth: Int, body: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().padding(start = TREE_INDENT * depth)) { body() }
}

/** 分组组头 (同 App GroupHeader): 展开箭头, 名字, 子孙计数, N 工作中; depth 0 是一级三类。 */
@Composable
private fun TreeHead(name: String, count: Int, busy: Int, depth: Int) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = TREE_INDENT * depth + 4.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon("chevron-down", c.textSecondary, 14.dp)
        Text(name, if (depth == 0) c.text else c.textSecondary, 13, weight = if (depth == 0) FontWeight.SemiBold else FontWeight.Medium)
        SoftTag("$count", c.textSecondary)
        if (busy > 0) SoftTag("$busy 工作中", c.accent)
    }
}

@Composable
private fun Account(name: String, meta: String, left: String, tone: androidx.compose.ui.graphics.Color, time: String, used: Float, band: androidx.compose.ui.graphics.Color, working: Boolean = false, platform: String? = null) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth()) {
        KitRow(name, meta, value = left, valueColor = tone, status = time, subColor = if (working) c.accent else c.textSecondary, lead = { PersonLead(name) }, tags = listOfNotNull(platform?.let { KitTag(it, KitTone.Muted) }))
        TickMeter(listOf(TickPart(used, band)), Modifier.padding(start = ROW_INSET, end = 16.dp, bottom = 10.dp), ticks = 40, height = 6.dp)
    }
}

/** 账号信息抽屉的 "套餐与额度": 每项一块大读数 + 刻度条。 */
@Composable
fun CloudQuotaShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().background(c.page).padding(horizontal = 14.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PersonLead("克")
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("小克", c.text, 17, weight = FontWeight.SemiBold)
                        SoftTag("working", c.accent)
                    }
                    Text("当前会话: 周报重做", c.textSecondary, 12)
                }
            }
            Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GlassGlyph("at-sign")
                Text("ke@example.com", c.text, 15, Modifier.weight(1f))
                Icon("copy", c.textSecondary, 16.dp)
            }
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("套餐与额度", c.textSecondary, 13, Modifier.weight(1f), weight = FontWeight.Medium)
                TopBarRound("refresh-cw", false) {}
            }
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Quota("5 小时", "38", "已用 62% · 16:30 重置", 0.62f, c.text)
                Quota("每周", "12", "已用 88% · 12-08 08:00 重置", 0.88f, c.warning)
                Quota("Opus", "4", "1.9M / 2M · 已用 96%", 0.96f, c.danger)
            }
        }
    }
}

@Composable
private fun Quota(label: String, left: String, note: String, used: Float, tone: androidx.compose.ui.graphics.Color) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BigReadout(label, left, unit = "% 剩余", note = note, sizeSp = 28)
        TickMeter(listOf(TickPart(used, tone)), ticks = 40, height = 14.dp)
    }
}

/** 待办看板: 维度分段 + 筛选芯片 (带图标) + 进度刻度条 + 分区卡。 */
@Composable
fun TodoBoardShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        // 同 App AxisSwitch (#1100): 分段 接下来 / 派活方 / 看板 / 列表, 列表下一排标签选 分区 / 截止 / 日期 / 仓库
        KitSegment(listOf("接下来", "派活方", "看板", "列表"), "列表", { it }, {}, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), fill = true)
        KitChips(listOf("分区" to "layers", "截止" to "alarm-clock", "日期" to "calendar-days", "仓库" to "folder"), { it.first == "分区" }, { it.first }, {}, Modifier.padding(horizontal = 16.dp).padding(bottom = 4.dp), icon = { it.second })
        Row(Modifier.padding(horizontal = 16.dp).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("全部分区", false, "layers") {}
            Chip("重点", true, "star") {}
            Chip("已完成 隐藏", false, "eye-off") {}
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            TickMeter(listOf(TickPart(0.45f, c.success), TickPart(0.2f, c.accent), TickPart(0.05f, c.warning)), Modifier.weight(1f), ticks = 40, height = 10.dp)
            Text("完成 9 / 20", c.textSecondary, 12)
        }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("开发", c.text, 15, weight = FontWeight.SemiBold)
            KitRowGroup {
                KitRow("安卓内部页换新 kit", "HX-AIOA · 今天截止", status = "进行中", statusColor = c.accent, lead = { GlassGlyph("github") })
                KitRow("CF 额度图换 TrendChart", "HX-AIOA", status = "待办", lead = { GlassGlyph("github") })
                KitRow("截图测试", "HX-AIOA · 明天", status = "搁置", statusColor = c.warning, lead = { GlassGlyph("github") })
            }
            Text("生活", c.text, 15, weight = FontWeight.SemiBold)
            KitRowGroup {
                KitRow("交水电费", "12-05 截止", status = "待办", lead = { GlassGlyph("list-checks") })
                KitRow("给猫约体检", "周六", status = "待办", lead = { GlassGlyph("list-checks") })
            }
        }
    }
}

/** 群信息 (#506, 同 App GroupSettingsPage): 头部不放计数, 快捷 查找聊天记录 / 群文件 / 精选, 消息 (置顶聊天, 提醒) 就地改, 群管理只给群主与管理员, 底部 解散群聊 / 退出群聊。 */
@Composable
fun GroupSettingsShot(owner: Boolean = true, listening: Boolean = true, scopeRead: Boolean = true, grouped: Boolean = false, fold: Boolean = true) {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("群信息", {}, sub = "")
        Column(Modifier.padding(horizontal = PAGE_MARGIN)) {
            KitEntityHead("HX-AIOA 开发", Modifier.padding(top = 12.dp), sub = if (owner) "hx-dev · 点头像更换" else "hx-dev", size = KitEntitySize.Page) {
                KitAvatar("H", KitEntitySize.Page.face, Face.Place(PlaceKind.GROUP))
            }
            // 成员横排末尾的 + (#534): 邀请成员与接入 Agent 的唯一入口
            ShotSection("群成员", 4, action = "全部") {
                Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    listOf("H", "王", "林", "周").forEach { PersonLead(it) }
                    GlassGlyph("plus")
                }
            }
            // App 的真画法 (#691): 快捷格 + 紧贴下面一行群相册入口
            com.hengxin.aioa.ui.groupinfo.ChatRecordsNav(7, Modifier.padding(top = 18.dp), {}, {}, {}) {}
            // 同 App ui/ctx/CtxGroup.kt GroupAgentsSection (#534 #586 #591): 群里的 Agent 一段, 定时巡群在前 (群主可点进, 行尾 ›; 成员按服务端的只读名单列, 只看, 不在听不标, #601), 外接令牌的在后; 我接入的行尾 "结束" (群主是恒心, 成员视角是小红)
            val me = if (owner) "恒心" else "小红"
            ShotSection(AgentKinds.BOTS_TITLE, READERS.size + 1) {
                // 次行同 App (切点 ui.chat.agents.line): 接入人 · 类型 · 触发方式; 行尾一个状态胶囊 (#877 盲审)
                val pollRow: @Composable () -> Unit = {
                    KitRow(
                        "Codex 早报", AgentLine.of(AgentLine.OWNER, AgentKind.CLOUD_POLL, AgentLine.pollTrigger(false)), lead = { KitAvatar("codex", META_LEAD, Face.Agent(AgentBrand.CODEX)) },
                        end = { if (listening) KitTagChip(KitTag(AgentKinds.HEARD, KitTone.Success), c.success); if (owner) MetaChevron() }, onClick = if (owner) ({}) else null,
                    )
                }
                val readerRow: @Composable (Reader, String) -> Unit = { (name, kind, issuer, brand, at), more ->
                    KitRow(
                        name, com.hengxin.aioa.ui.chat.keepWords(listOf(AgentLine.of(if (issuer == me) AgentLine.ME else issuer, kind, AgentLine.botTrigger(null, at)), more).filter { it.isNotEmpty() }.joinToString(AgentLine.SEP)), subLines = 2,
                        tags = listOf(com.hengxin.aioa.ui.chat.railStateTag(com.hengxin.aioa.proto.RailState.OFFLINE)),
                        lead = { KitAvatar(name, META_LEAD, Face.Agent(brand)) },
                        end = if (issuer == me) ({ HxButton("结束", {}, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm) }) else null,
                    )
                }
                // 同 App CtxGroup.kt: 按分组折叠 (#877, 切点 ui.chat.agents.group), 定时巡群算列表外的未分组; 组头是 AgentGroupHeadRow (次级色小一号)
                val g = AgentGroups.of(READERS, outside = 1) { if (grouped) READER_GROUPS[it.name] else null }
                if (g.groups.isEmpty()) pollRow()
                g.groups.forEach { b ->
                    val open = !fold || b.key !in READER_FOLDED
                    com.hengxin.aioa.ui.chat.AgentGroupHeadRow(b.head, open) {}
                    if (open && b.rest) pollRow()
                    if (open) b.items.forEach { readerRow(it, b.more) }
                }
                g.rest.forEach { readerRow(it, "") }
            }
            ShotSection("资料") {
                KitRow("群名称", status = "HX-AIOA 开发", end = if (owner) ({ MetaChevron() }) else null)
                KitRow("群公告", "周五前把 #535 收尾, 合完统一部署; 有问题在群里 @我。", subLines = Int.MAX_VALUE, end = if (owner) ({ MetaChevron() }) else null)
                KitRow("所属项目", status = "HX-OA · 开发组")
            }
            ShotSection("消息") {
                KitRow("置顶聊天", end = { FlatSwitch(true) })
                // 同 App GroupSettingsPage: 提醒三态 + 跟随上一级, 文案与长按菜单, Web 同 (notifyLabel)
                KitRow("提醒", status = notifyLabel(NotifyMode.DEFAULT) + " ($NOTIFY_INHERIT_LABEL)", end = { MetaChevron() })
            }
            if (owner) ShotSection("群管理") {
                KitRow("群类型", status = "普通", end = { MetaChevron() })
                KitRow("展示方式", status = "聊天", end = { MetaChevron() })
                KitRow("显示 \"正在输入\"", end = { FlatSwitch(true) })
                KitRow("显示云 Agent 正在监听", end = { FlatSwitch(true) })
                KitRow(AgentKinds.CTX_TOGGLE, AgentKinds.CTX_TOGGLE_SUB, subLines = 2, end = { FlatSwitch(true) })
                KitRow(AgentKinds.SCOPE_READ_TOGGLE, AgentKinds.SCOPE_READ_TOGGLE_SUB, subLines = 3, end = { FlatSwitch(scopeRead) })
            }
            ShotSection("") {
                if (owner) {
                    KitRow("清空聊天记录", titleColor = c.danger)
                    KitRow("解散群聊", titleColor = c.danger)
                } else KitRow("退出群聊", titleColor = c.danger)
            }
        }
    }
}

/** 群成员页: PageBar + 分段 + 搜索井 + 成员组。 */
@Composable
fun GroupMembersShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("成员与 Agent", {}, sub = "HX-AIOA 开发", actions = { TopBarRound("user-plus", false) {} })
        Column(Modifier.padding(horizontal = PAGE_MARGIN)) {
            Tabs(listOf(TabItem("m", "成员", badge = 4), TabItem("a", "Agent", badge = 2)), "m", {}, Modifier.fillMaxWidth().padding(vertical = 8.dp))
            Field("", {}, Modifier.padding(top = 4.dp).fillMaxWidth(), placeholder = "搜索成员", lead = { Icon("search", c.textSecondary, 17.dp) })
            ShotSection("群主 · 管理员", 2) {
                KitRow("HengXin (我)", "@hengxin", lead = { PersonLead("H") }, end = { SoftTag("群主", c.warning) })
                KitRow("小王", "@wang · 11-02 入群", status = "3 分钟前", lead = { PersonLead("王") }, end = { SoftTag("管理员", chartPalette().teal) })
            }
            ShotSection("成员", 2) {
                KitRow("阿博", "@bo · 11-20 入群", status = "昨天", lead = { PersonLead("博") })
                KitRow("小七", "@seven · 11-28 入群", status = "2 天前", lead = { PersonLead("七") })
            }
            ShotSection("邀请") {
                KitRow("邀请链接", "生成一条链接发给对方, 注册或登录后进群", lead = { GlassGlyph("user-plus") }, end = { Icon("link", c.textSecondary, 16.dp) })
            }
        }
    }
}

/** 空 / 加载 / 错误三态 (kit StateBody, 加载用静态的空态代替骨架动画)。 */
@Composable
internal fun StatesBlock() {
    KitRowGroup {
        Box(Modifier.padding(16.dp)) { StateBody(CardState.Empty, "没有进行中的任务") {} }
        Box(Modifier.padding(16.dp)) { StateBody(CardState.Error("连不上服务端: 超时"), onRetry = {}) {} }
    }
}
