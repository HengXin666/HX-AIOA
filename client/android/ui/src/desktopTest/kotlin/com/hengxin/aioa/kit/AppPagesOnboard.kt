package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ClientPrompts
import com.hengxin.aioa.proto.ClientPromptsDecode
import com.hengxin.aioa.proto.TaskHintKind
import org.json.JSONObject

// 复刻 app/.../ui/agents/TaskGuide.kt 的任务提示 (定时巡群重新设置时): 任务段标记按 GET client-prompts 的回包画 (#313 P2)
private const val CLIENT_PROMPTS = """{"tasks":[
{"key":"answer","label":"回答提问","task":"我在群里问你的问题或让你做的事, 读完上下文后做完, 引用那条回复结论; 做不到就说原因和我能做的下一步。别人之间的闲聊不用回。"},
{"key":"todo","label":"整理待办","task":"我在群里说的要做的事整理成待办, 每条引用回复一句确认; 我说做完了就标完成。没有新的事就不出声。"},
{"key":"digest","label":"定时汇总","task":"每天把群里上次汇总之后的新消息总结成一条简报 (结论, 待我决定的事, 链接) 发到本群; 没有新消息就不发。"},
{"key":"watch","label":"盯一个来源","task":"盯着 <网址或仓库>, 出现 <什么情况> 时在群里发一条: 一句结论加链接, 要我马上处理的标成需要我; 没变化就不出声。"}],
"issue":"处理 issue #{{number}}: {{title}}","marks":{"mark":"要你做的事","fill":"发出前把这一行换成你的任务","keep":"原来定时任务里写的任务, 原样保留"}}"""
private const val PROMPT = "帮我接入 HX-AIOA 群 \"福利羊毛\"。\n\n========== 要你做的事 (发出前看一眼) ==========\n\n<发出前把这一行换成你的任务, 例如: 看 linux.do 最新帖子>\n\n=============================="

private fun texts(): ClientPrompts = ClientPromptsDecode.decode(JSONObject(CLIENT_PROMPTS))!!

/** 重新设置的接入语顶上的任务提示: 接入语里还是占位时, 按服务端给的任务段标题指路。 */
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
