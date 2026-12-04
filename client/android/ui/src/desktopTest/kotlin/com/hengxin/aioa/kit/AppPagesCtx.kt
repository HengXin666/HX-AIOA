package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable

// 外接令牌页 (App ui/ctx) 的复刻: 同一批 kit 件, 同样的排法, 假数据
private val TABS = listOf(KitTab("tokens", "令牌"), KitTab("filters", "过滤器"))
private const val ICON = "key-round"

@Composable
private fun AddButton(label: String) = HxButton(label, {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "plus")

@Composable
fun CtxTokensShot() {
    KitPage("外接令牌", subtitle = "给外部 Agent 读群聊上下文, 被 @ 时开工", icon = ICON, onBack = {}, actions = { AddButton("颁发") }) {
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
        KitNotice("明文令牌只显示这一次, 关掉后不能再看。复制接入语交给外部 Agent, 它会装好 CLI 并在后台监听。", KitTone.Warning, title = "只显示一次")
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

@Composable
fun CtxFilterShot() {
    KitPage("不给外人看的", subtitle = "过滤器 · 规则按顺序执行, 去掉 / 屏蔽命中即停", onBack = {}) {
        KitForm(listOf(KitField("name", "名称")), mapOf("name" to "不给外人看的"), { _, _ -> })
        KitBlock("规则 1 · 打码", icon = "sliders-horizontal", action = "删除") {
            KitForm(
                listOf(
                    KitField("do", "动作", KitFieldType.Select, options = listOf("drop" to "去掉", "mask" to "屏蔽正文", "redact" to "打码", "alias" to "换别名")),
                    KitField("from", "发送人", placeholder = "账号 id, 空为任何人"),
                    KitField("pattern", "要遮住的"), KitField("with", "换成", placeholder = "***"),
                ),
                mapOf("do" to "redact", "from" to "", "pattern" to "1\\d{10}", "with" to ""), { _, _ -> },
            )
        }
        KitBlock("规则 2 · 换别名", icon = "sliders-horizontal", action = "删除") {
            KitForm(
                listOf(KitField("do", "动作", KitFieldType.Select, options = listOf("drop" to "去掉", "mask" to "屏蔽正文", "redact" to "打码", "alias" to "换别名")), KitField("from", "发送人"), KitField("as", "别名")),
                mapOf("do" to "alias", "from" to "u_li4", "as" to "同事A"), { _, _ -> },
            )
        }
        KitBlock("预览", icon = "eye") {
            CodeBlock(
                "#4510 00:59 小明: 帮我看下 #230 的 CI 为什么挂了\n#4512 01:02 恒心 ↩#4510「帮我看下 #230 的 CI 为什么挂了」: @Codex 你来看看\n#4513 01:03 同事A: 我手机 ***, 有事打我\n#4515 01:04 Codex [bot]: 看过了, 是缓存键写错",
                title = "过滤后 4 / 5 条", lineNumbers = false, wrap = true,
            )
        }
        KitActions(listOf(KitButton("保存", KitTone.Primary, icon = "check") { it() }, KitButton("删除", KitTone.Danger, icon = "trash-2") { it() }))
    }
}
