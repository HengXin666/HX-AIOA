package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable

// 外接令牌页 (App ui/ctx) 的复刻: 同一批 kit 件, 同样的排法, 假数据
private val TABS = listOf(KitTab("tokens", "令牌"), KitTab("filters", "过滤器"))
private const val ICON = "key-round"

@Composable
private fun AddButton(label: String) = HxButton(label, {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "plus")

@Composable
fun CtxTokensShot() {
    KitPage("外接令牌", subtitle = "让 Codex, Claude Code 等本地 Agent 读群聊上下文, 被 @ 时开工并回帖", icon = ICON, onBack = {}, actions = { AddButton("颁发") }) {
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

@Composable
fun CtxIssueShot() {
    KitPage("颁发令牌", subtitle = "外接令牌", onBack = {}) {
        KitForm(
            listOf(
                KitField("name", "名称", placeholder = "如 Codex", hint = "群里 @ 它时用这个名字"),
                KitField("kind", "范围", KitFieldType.Select, options = listOf("workspace" to "工作区", "project" to "项目", "domain" to "域", "room" to "单群")),
            ),
            mapOf("name" to "Codex", "kind" to "project"), { _, _ -> },
        )
        KitRowGroup {
            KitRow("HX-AIOA", "工作区 个人", value = "已选", valueTone = KitTone.Primary, onClick = {})
            KitRow("HX-Home", "工作区 个人", divider = true, onClick = {})
            KitRow("新手村大厅", "工作区 新手村", divider = true, onClick = {})
        }
        KitForm(
            listOf(
                KitField("read", "读取", KitFieldType.Switch), KitField("listen", "监听 @", KitFieldType.Switch), KitField("send", "回帖", KitFieldType.Switch),
                KitField("filter", "过滤器", KitFieldType.Select, options = listOf("" to "不过滤", "f1" to "不给外人看的")),
                KitField("ttl", "有效期 (天)", KitFieldType.Number, placeholder = "90", hint = "留空按默认 90 天, 最长 365"),
            ),
            mapOf("read" to true, "listen" to true, "send" to true, "filter" to "f1", "ttl" to ""), { _, _ -> },
        )
        KitForm(
            listOf(KitField("mention", "谁能 @", KitFieldType.Select, options = listOf("self" to "仅自己", "all" to "所有人", "list" to "指定成员"), hint = "别人 @ 它不在允许内时不触发")),
            mapOf("mention" to "self"), { _, _ -> },
        )
        KitNotice("发到公开项目的群会让你自动加入该项目。", KitTone.Warning, title = "回帖")
        KitActions(listOf(KitButton("颁发", KitTone.Primary, icon = ICON) { it() }))
    }
}

@Composable
fun CtxIssuedShot() {
    KitPage("令牌已颁发", subtitle = "Codex", onBack = {}) {
        KitNotice("明文令牌只显示这一次, 关掉后不能再看。复制接入语交给本地 Agent, 它会装好 CLI 并在后台监听。", KitTone.Warning, title = "只显示一次")
        KitBlock("接入语", icon = "terminal") {
            CodeBlock(
                "安装 hxaioa (npm i -g hxaioa), 然后:\nhxaioa ctx login --server https://oa.example.com --token hxc_7Qm2xxxxxxxxxxxxxxxxxxxx\n后台循环 hxaioa ctx listen, 被 @ 时按触发包干活, 用 hxaioa ctx send 回帖。",
                lineNumbers = false, wrap = true,
            )
            KitActions(listOf(KitButton("复制接入语", KitTone.Primary, icon = "copy") { it() }), small = true)
        }
        KitBlock("令牌", icon = ICON) {
            CodeBlock("hxc_7Qm2xxxxxxxxxxxxxxxxxxxx", lineNumbers = false, wrap = true)
            KitActions(listOf(KitButton("复制令牌", icon = "copy") { it() }), small = true)
        }
        KitActions(listOf(KitButton("完成") { it() }))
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
