package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
                    "Claude Code", "单群 后端开发", divider = true, open = false, onClick = {},
                    facts = listOf(KitFact("权限", "读取 监听 @"), KitFact("到期", "2026-12-20 到期")),
                )
                KitRow(
                    "周报助手", "域 运维", divider = true, dim = true, open = false, onClick = {},
                    tags = listOf(KitTag("已过期", KitTone.Danger)),
                    facts = listOf(KitFact("权限", "读取"), KitFact("到期", "已过期 2026-11-30", KitTone.Danger)),
                )
            }
        }
        // 同 App CtxInstanceBlock (#474): 只有主人看得到, 开关原地改, 有效期菜单选
        KitBlock("实例设置", icon = "sliders-horizontal") {
            MetaRow(
                "本地 Agent 名字带颁发者前缀", "开: \"小明的助手\"; 关: 只显示 \"助手\", 别人更难看出是谁的 Agent; 已发出的消息保留原名", metaLines = 3,
                lead = { GlassGlyph("user") }, end = { FlatSwitch(true) },
            )
            MenuRow("新令牌默认有效期", "90 天", meta = "颁发时不填有效期就用它; 已颁发的令牌到期时间不变", lead = { GlassGlyph("clock") }) { }
        }
    }
}

/** 群信息成员横排末尾的 + 点开 (#534, 同 App groupinfo/GiParts.kt AddTile): 邀请成员 / 接入本地 Agent / 接入云 Agent。 */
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
                GlassMenuItem("接入本地 Agent", {}, icon = "key-round")
                GlassMenuItem("接入云 Agent", {}, icon = "bot")
            }
        }
    }
}

/** 接入本地 Agent (#534, 同 App groupinfo/AgentConnect.kt): 一行说明, 选产品, 名字默认产品名, 生成一句话接入。 */
@Composable
fun AgentConnectLocalShot() {
    val products = listOf(
        "Claude Code" to "Anthropic 的命令行编程 Agent", "Codex" to "OpenAI 的命令行编程 Agent", "DSH" to "DeepSeek Harness",
        "OMP" to "oh-my-pi, pi 的分支", "其他 Agent" to "能跑命令行的任意 Agent",
    )
    KitPage("接入本地 Agent", subtitle = "你电脑上的 Claude Code, Codex 等", onBack = {}) {
        KitText("被 @ 时干活, 用你电脑上的命令行", color = Aioa.colors.textSecondary)
        KitBlock("产品", icon = "terminal") {
            KitRowGroup {
                products.forEachIndexed { i, (t, h) -> KitRow(t, h, divider = i > 0, value = if (i == 1) "已选" else null, valueTone = KitTone.Primary, onClick = {}) }
            }
        }
        KitForm(listOf(KitField("name", "叫什么", placeholder = "在群里显示的名字", hint = "群里 @ 它时用这个名字")), mapOf("name" to "Codex"), { _, _ -> })
        KitActions(listOf(KitButton("生成一句话接入", KitTone.Primary, icon = "sparkles") { it() }))
    }
}

/** 接入云 Agent 的用户触发 tab (#534): 两个 tab, tab 下一行说明, 只填名字。 */
@Composable
fun AgentConnectCloudShot() {
    KitPage("接入云 Agent", subtitle = "云端容器里的个人助理, 发消息指挥它", onBack = {}) {
        KitTabs(listOf(KitTab("user", "用户触发"), KitTab("poll", "定时巡群")), "user", {}) {
            KitText("你发话它才动, 只用我们给的工具", color = Aioa.colors.textSecondary)
            KitForm(listOf(KitField("name", "叫什么", placeholder = "在群里显示的名字", hint = "群里 @ 它时用这个名字")), mapOf("name" to "Hark"), { _, _ -> })
        }
        KitActions(listOf(KitButton("生成一句话接入", KitTone.Primary, icon = "sparkles") { it() }))
    }
}

/** 生成后 (#534, 同 App ctx/CtxIssued.kt): 只剩那一句话和复制。 */
@Composable
fun AgentConnectedShot() {
    KitPage("已生成: Hark", subtitle = "云 Agent · 用户触发", onBack = {}) {
        CodeBlock("严格按照 https://oa.example.com/agent-setup/hxc_7Qm2xxxxxxxxxxxxxxxxxxxx 把我配置", lineNumbers = false, wrap = true)
        KitActions(listOf(KitButton("复制", KitTone.Primary, icon = "copy") { it() }))
    }
}

/** 同 App CtxFilterEditor (#387): 名称一行, 规则一行一条 (次行写条件与参数), 点开弹层改; 预览的群是菜单行; 页头保存, 底部删除。 */
@Composable
fun CtxFilterShot() {
    val c = Aioa.colors
    KitPage("不给外人看的", subtitle = "过滤器 · 规则按顺序执行, 去掉 / 屏蔽命中即停", onBack = {}, actions = {
        HxButton("保存", {}, size = HxButtonSize.Sm, icon = "check")
    }) {
        KitBlock(null) { MetaRow("名称", status = "不给外人看的", lead = { GlassGlyph("sliders-horizontal") }, end = { MetaChevron() }) }
        KitBlock("规则", icon = "sliders-horizontal", count = 2, action = "添加") {
            MetaRow("1 · 打码", "遮住 /1\\d{10}/", end = { MetaChevron() })
            MetaRow("2 · 换别名", "发送人 u_li4 · 叫 同事A", end = { MetaChevron() })
        }
        KitBlock("预览", icon = "eye") {
            MetaRow("群", status = "HX-AIOA 开发", end = { MetaChevron() })
            CodeBlock(
                "#4510 00:59 小明: 帮我看下 #230 的 CI 为什么挂了\n#4512 01:02 恒心 ↩#4510「帮我看下 #230 的 CI 为什么挂了」: @Codex 你来看看\n#4513 01:03 同事A: 我手机 ***, 有事打我\n#4515 01:04 Codex [bot]: 看过了, 是缓存键写错",
                title = "过滤后 4 / 5 条", lineNumbers = false, wrap = true,
            )
        }
        KitBlock(null) { MetaRow("删除过滤器", titleColor = c.danger, lead = { GlassGlyph("trash-2", c.danger) }) }
    }
}
