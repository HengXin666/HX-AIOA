package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ClientPrompts
import com.hengxin.aioa.proto.ClientPromptsDecode
import com.hengxin.aioa.proto.TaskHintKind
import org.json.JSONObject

// 复刻 app/.../ui/groupinfo/AgentConnect.kt 的定时巡群 tab (ui/agents/PollForm.kt) 与 AgentSend.kt 的任务提示: 默认任务与任务段标记都按 GET client-prompts 的回包画 (#313 P2 #534)
private const val CLIENT_PROMPTS = """{"tasks":[
{"key":"answer","label":"回答提问","task":"我在群里问你的问题或让你做的事, 读完上下文后做完, 引用那条回复结论; 做不到就说原因和我能做的下一步。别人之间的闲聊不用回。"},
{"key":"todo","label":"整理待办","task":"我在群里说的要做的事整理成待办, 每条引用回复一句确认; 我说做完了就标完成。没有新的事就不出声。"},
{"key":"digest","label":"定时汇总","task":"每天把群里上次汇总之后的新消息总结成一条简报 (结论, 待我决定的事, 链接) 发到本群; 没有新消息就不发。"},
{"key":"watch","label":"盯一个来源","task":"盯着 <网址或仓库>, 出现 <什么情况> 时在群里发一条: 一句结论加链接, 要我马上处理的标成需要我; 没变化就不出声。"}],
"issue":"处理 issue #{{number}}: {{title}}","marks":{"mark":"要你做的事","fill":"发出前把这一行换成你的任务","keep":"原来定时任务里写的任务, 原样保留"}}"""
private const val PROMPT = "帮我接入 HX-AIOA 群 \"福利羊毛\"。\n\n========== 要你做的事 (发出前看一眼) ==========\n\n<发出前把这一行换成你的任务, 例如: 看 linux.do 最新帖子>\n\n=============================="
private const val CUSTOM = "自定义"
private const val SMALL_SP = 12

private fun texts(): ClientPrompts = ClientPromptsDecode.decode(JSONObject(CLIENT_PROMPTS))!!

/** 群成员 + → 接入云 Agent → 定时巡群 tab (#534): 一行说明, 名字, 服务端给的默认任务 + 自定义 (选中第一条), 任务怎么写, 接法。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AgentOnboardShot() {
    val c = Aioa.colors
    val tasks = texts().tasks
    KitPage("接入云 Agent", subtitle = "云端容器里的个人助理, 发消息指挥它", onBack = {}) {
        KitTabs(listOf(KitTab("user", "用户触发"), KitTab("poll", "定时巡群")), "poll", {}) {
            KitText("它定时看群消息, 自己接活处理", color = c.textSecondary)
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Field("羊毛助手", {}, Modifier.fillMaxWidth(), label = "叫什么", placeholder = "如 整理员")
                Text("让它做什么", c.textSecondary, 13, weight = FontWeight.Medium)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    tasks.forEachIndexed { i, t -> Chip(t.label, i == 0) {} }
                    Chip(CUSTOM, false) {}
                }
                Field(tasks[0].task, {}, Modifier.fillMaxWidth(), label = "任务 (可以留空, 之后在群里跟它说)", singleLine = false, minLines = 3)
                ListGroup { HomeRow("任务怎么写", end = { Text("看写法", c.accent, SMALL_SP) }) }
                Text("接法", c.textSecondary, 13, weight = FontWeight.Medium)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Chip("完整接入 (推荐)", true) {}
                    Chip("仅推送", false) {}
                }
            }
        }
        KitActions(listOf(KitButton("生成一句话接入", KitTone.Primary, icon = "sparkles") { it() }))
    }
}

/** 第三步顶上的任务提示: 接入语里还是占位时, 按服务端给的任务段标题指路。 */
@Composable
fun AgentSendHintShot() {
    val c = Aioa.colors
    val marks = texts().marks
    PageFrame("发给 羊毛助手", {}) {
        if (ClientPromptsDecode.hintOf(PROMPT, marks) == TaskHintKind.FILL) {
            ListGroup {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("先填任务再发", c.danger, 14, weight = FontWeight.Medium)
                    Paragraph("复制后先找到 \"${marks.mark}\" 那一段 (两条 === 线中间), 把尖括号那一行换成你的任务再发。别加在最后, 不然它会当成一句普通的话。", c.text, 13)
                }
            }
        }
        CodeBlock(PROMPT, lineNumbers = false, wrap = true)
    }
}
