package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// 外接令牌页 (App ui/ctx) 的复刻: 同一批 kit 件, 同样的排法, 假数据
private val TABS = listOf(KitTab("tokens", "令牌"), KitTab("filters", "过滤器"))
private const val ICON = "key-round"

@Composable
fun CtxTokensShot() {
    KitPage("外接令牌", subtitle = "让 Codex, Claude Code 等本地 Agent 读群聊上下文, 被 @ 时开工并回帖", icon = ICON, onBack = {}) {
        KitTabs(TABS, "tokens", {}) {
            KitRowGroup {
                KitRow(
                    "Codex", "项目 HX-AIOA", open = true, onClick = {},
                    facts = listOf(KitFact("权限", "读取 监听 @ 回帖"), KitFact("到期", "2027-03-05 到期")),
                ) {
                    KitFacts(
                        listOf(
                            KitFact("过滤器", "不给外人看的"), KitFact("颁发", "2026-12-05"), KitFact("最近使用", "00:41"),
                            KitFact("客户端", "hxaioa-ctx 0.7.0"), KitFact("令牌", "hxc_7Qm2..."), KitFact("谁能 @", "指定成员 2 人"),
                        ),
                    )
                    KitForm(
                        listOf(
                            KitField("mention", "谁能 @", KitFieldType.Select, options = listOf("self" to "仅自己", "all" to "所有人", "list" to "指定成员"), hint = "别人 @ 它不在允许内时不触发"),
                            KitField("users", "指定成员", placeholder = "账号 id, 逗号分隔", hint = "你自己总能 @"),
                        ),
                        mapOf("mention" to "list", "users" to "u_li4, u_wang5"), { _, _ -> },
                    )
                    KitActions(listOf(KitButton("吊销", KitTone.Danger, confirm = "吊销后它的 CLI 立刻失效 (401), 不能恢复。", icon = "trash-2") { it() }), small = true)
                }
                KitRow(
                    "Claude Code", "单群 后端开发", open = false, onClick = {},
                    facts = listOf(KitFact("权限", "读取 监听 @"), KitFact("到期", "2026-12-20 到期")),
                )
                KitRow(
                    "周报助手", "域 运维", dim = true, open = false, onClick = {},
                    tags = listOf(KitTag("已过期", KitTone.Danger)),
                    facts = listOf(KitFact("权限", "读取"), KitFact("到期", "已过期 2026-11-30", KitTone.Danger)),
                )
            }
        }
        // 同 App CtxInstanceBlock (#474): 只有主人看得到, 开关原地改, 有效期菜单选
        KitBlock("实例设置", icon = "sliders-horizontal") {
            KitRow(
                "本地 Agent 名字带颁发者前缀", "开: \"小明的助手\"; 关: 只显示 \"助手\", 别人更难看出是谁的 Agent; 已发出的消息保留原名", subLines = 3,
                lead = { GlassGlyph("user") }, end = { FlatSwitch(true) },
            )
            MenuRow("新令牌默认有效期", "90 天", meta = "颁发时不填有效期就用它; 已颁发的令牌到期时间不变", lead = { GlassGlyph("clock") }) { }
        }
    }
}

/** 群信息成员横排末尾的 + 点开 (#534, 同 App groupinfo/GiParts.kt AddTile): 邀请成员 / 接入 Agent。 */
@Composable
fun AgentAddMenuShot() {
    val c = Aioa.colors
    KitPage("群信息", onBack = {}) {
        ShotSection("群成员", 4, action = "全部") {
            Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                listOf("H", "王", "林").forEach { PersonLead(it) }
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    GlassGlyph("plus")
                    Text("添加", c.textSecondary, 12)
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            GlassMenuPreview {
                GlassMenuItem("邀请成员", {}, icon = "user-plus")
                GlassMenuItem("接入 Agent", {}, icon = "agent")
            }
        }
    }
}

// 接入 Agent 页 (#534 #571, 同 App groupinfo/AgentConnect.kt): 顶部 云 Agent | 本地 Agent, 只有右上的关闭; 两边都先点用的是哪个; 只有定时巡群写每轮任务
const val AGENT_LINE = "帮我按照 https://oa.example.com/agent-setup/hxc_7Qm2xxxxxxxxxxxxxxxxxxxx 严格操作"
private const val LINE = AGENT_LINE
private val CONNECT_TABS = listOf(KitTab("cloud", "云 Agent"), KitTab("local", "本地 Agent"))
// 与协议 CTX_PRODUCT_TITLE 同序 (App 用 proto CtxProduct, 这里没有 App 模块); 品牌按名字认, DSH 是 DeepSeek
private val PRODUCTS = listOf(
    "Claude Code", "Codex", "Gemini CLI", "Antigravity CLI", "Copilot CLI", "Cursor CLI", "OpenCode", "Qwen Code", "Kimi Code", "DSH", "Mistral Vibe", "OMP", "Kiro CLI", "Amp",
    "Factory Droid", "Goose", "Crush", "Aider", "Cline CLI", "Kilo CLI", "Hermes Agent", "Auggie", "OpenHands", "iFlow CLI", "CodeBuddy Code", "Qoder CLI", "TRAE Agent", "其他 Agent",
)
// 与协议 CLOUD_PRODUCT_TITLE 同序; 品牌按名字认 (ChatGPT 是 OpenAI 的标, Meta Muse 是 Meta 的标)
private val CLOUD_PRODUCTS = listOf(
    "Hark", "Manus", "ChatGPT", "Claude", "Gemini", "Devin", "Genspark", "扣子", "OpenClaw", "Kimi", "MiniMax Agent", "Grok Bot", "Meta Muse", "Perplexity Computer", "Hermes Agent", "其他云 Agent",
)

/** "你用的是哪个" 一排可换行的品牌 tag (图标 + 名字), 两个 tab 同一个件。 */
@Composable
private fun ProductPick(items: List<String>, on: String) {
    KitText("你用的是哪个", color = Aioa.colors.textSecondary)
    KitChips(
        items, { it == on }, { it }, {}, wrap = true,
        icon = { if (brandOf(it.replace("DSH", "DeepSeek")) == null) "square-terminal" else null },
        lead = { p -> brandOf(p.replace("DSH", "DeepSeek"))?.let { b -> @Composable { BrandAvatar(b, 18.dp) } } },
    )
}

@Composable
private fun ConnectPage(title: String, content: @Composable ColumnScope.() -> Unit) =
    KitPage(title, actions = { HxButton(onClick = {}, variant = HxButtonVariant.Ghost, icon = "x") }, content = content)

@Composable
private fun Waiting(c: AioaColors) = Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
    Spinner()
    Text("正在等待接入", c.textSecondary, 14)
}

/** 云 Agent: 先点用的是哪个; 用户触发点了就给那句话 (下面一行灰字), 定时巡群写了每轮任务才有 生成一句话。 */
@Composable
private fun CloudStep(poll: Boolean, wait: Boolean, copy: Modifier = Modifier) {
    val c = Aioa.colors
    ConnectPage("接入 Agent") {
        KitTabs(CONNECT_TABS, "cloud", {}) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                KitSegment(listOf("用户触发", "定时巡群"), if (poll) "定时巡群" else "用户触发", { it }, {})
                if (poll) {
                    KitText("长期定时看群, 自己接活处理", color = c.textSecondary)
                    ProductPick(CLOUD_PRODUCTS, "Hark")
                    Field("看 linux.do 最新帖子, 挑出福利和开源项目发到本群; 没有新的就不出声", {}, Modifier.fillMaxWidth(), label = "每轮做什么", singleLine = false, minLines = 3, maxLines = 6)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HxButton("生成一句话", onClick = {}) }
                } else {
                    KitText("临时帮你干一件事, 用完就失效", color = c.textSecondary)
                    ProductPick(CLOUD_PRODUCTS, "Hark")
                    KitCopy(LINE, copy, label = "复制", field = true, multiline = true)
                    if (wait) Waiting(c)
                    Text("接入后在群里 @ 它下指令", c.textSecondary, 12)
                }
            }
        }
    }
}

/** 云 Agent · 用户触发: 一行说明, 点产品, 那一句话与复制, 灰字 "接入后在群里 @ 它下指令"。 */
@Composable
fun AgentConnectCloudShot() = CloudStep(poll = false, wait = false)

/** 云 Agent · 定时巡群 (只有群主看得到): 点产品, 唯一要写 "每轮做什么" 的地方。 */
@Composable
fun AgentConnectPollShot() = CloudStep(poll = true, wait = false)

/** 本地 Agent: "你用的是哪个" 一排可换行的品牌 tag (图标 + 名字), 点了就给那句话。 */
@Composable
fun AgentConnectLocalShot() {
    ConnectPage("接入 Agent") {
        KitTabs(CONNECT_TABS, "local", {}) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                ProductPick(PRODUCTS, "Claude Code")
                KitCopy(LINE, label = "复制", field = true, multiline = true)
            }
        }
    }
}

/** 点复制 (#549): copy 拿到复制框的位置, 截图测试点它。 */
@Composable
fun AgentConnectCopyShot(copy: Modifier) = CloudStep(poll = false, wait = false, copy = copy)

/** 复制之后: 正在等待接入。 */
@Composable
fun AgentConnectWaitShot() = CloudStep(poll = false, wait = true)

/** 收到 agent_joined: 已接入, 完成。 */
@Composable
fun AgentConnectDoneShot() {
    val c = Aioa.colors
    ConnectPage("接入成功") {
        Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon("circle-check", c.success, 48.dp)
            Text("恒心的云 Agent 已接入", c.text, 16)
        }
        KitActions(listOf(KitButton("完成", KitTone.Primary) { it() }))
    }
}

/** 同 App CtxFilterEditor (#387): 名称一行, 规则一行一条 (次行写条件与参数), 点开弹层改; 预览的群是菜单行; 页头保存, 底部删除。 */
@Composable
fun CtxFilterShot() {
    val c = Aioa.colors
    KitPage("不给外人看的", subtitle = "过滤器 · 规则按顺序执行, 去掉 / 屏蔽命中即停", onBack = {}, actions = {
        HxButton("保存", {}, size = HxButtonSize.Sm, icon = "check")
    }) {
        KitBlock(null) { KitRow("名称", status = "不给外人看的", lead = { GlassGlyph("sliders-horizontal") }, end = { MetaChevron() }) }
        KitBlock("规则", icon = "sliders-horizontal", count = 2, action = "添加") {
            KitRow("1 · 打码", "遮住 /1\\d{10}/", end = { MetaChevron() })
            KitRow("2 · 换别名", "发送人 u_li4 · 叫 同事A", end = { MetaChevron() })
        }
        KitBlock("预览", icon = "eye") {
            KitRow("群", status = "HX-AIOA 开发", end = { MetaChevron() })
            CodeBlock(
                "#4510 00:59 小明: 帮我看下 #230 的 CI 为什么挂了\n#4512 01:02 恒心 ↩#4510「帮我看下 #230 的 CI 为什么挂了」: @Codex 你来看看\n#4513 01:03 同事A: 我手机 ***, 有事打我\n#4515 01:04 Codex [bot]: 看过了, 是缓存键写错",
                title = "过滤后 4 / 5 条", lineNumbers = false, wrap = true,
            )
        }
        KitBlock(null) { KitRow("删除过滤器", titleColor = c.danger, lead = { GlassGlyph("trash-2", c.danger) }) }
    }
}
