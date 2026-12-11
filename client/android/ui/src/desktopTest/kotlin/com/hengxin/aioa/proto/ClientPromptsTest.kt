package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** GET client-prompts 的解码与复制前提示的判断 (#313 P2): 默认任务与任务段标记都来自服务端。 */
class ClientPromptsTest {
    private val body = """{"tasks":[{"key":"answer","label":"回答提问","task":"回答我。"},{"key":"bad","task":"x"},{"key":"watch","label":"盯一个来源","task":"盯着。"}],
        "issue":"处理 issue #{{number}}","marks":{"mark":"要你做的事","fill":"发出前把这一行换成你的任务","keep":"原来定时任务里写的任务, 原样保留"}}"""

    @Test
    fun decodesTasksAndDropsBadRows() {
        val p = ClientPromptsDecode.decode(JSONObject(body))!!
        assertEquals(listOf("回答提问", "盯一个来源"), p.tasks.map { it.label })
        assertEquals("回答我。", p.tasks[0].task)
        assertEquals("处理 issue #{{number}}", p.issue)
        assertEquals("要你做的事", p.marks.mark)
    }

    @Test
    fun missingMarksIsNull() {
        assertNull(ClientPromptsDecode.decode(JSONObject("""{"tasks":[],"issue":""}""")))
    }

    @Test
    fun hintFollowsWebOrder() {
        val m = ClientPromptsDecode.decode(JSONObject(body))!!.marks
        assertEquals(TaskHintKind.FILL, ClientPromptsDecode.hintOf("== 要你做的事 ==\n<发出前把这一行换成你的任务, 例如>", m))
        assertEquals(TaskHintKind.KEEP, ClientPromptsDecode.hintOf("每轮任务: <原来定时任务里写的任务, 原样保留>", m))
        assertEquals(TaskHintKind.SET, ClientPromptsDecode.hintOf("== 要你做的事 ==\n整理帖子", m))
        assertNull(ClientPromptsDecode.hintOf("插件群的接入语", m))
    }
}
