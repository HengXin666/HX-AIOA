package com.hengxin.aioa.proto

import org.json.JSONObject

/** 默认任务一条: 按钮名与填进任务框的一句话 (服务端 task-templates, #313)。 */
data class TaskTemplate(val key: String, val label: String, val task: String)

/** 接入语任务段的标题与两种占位 (#165); 服务端仍下发, 两端不再据此提示 (#693 起任务来自面板)。 */
data class SetupMarks(val mark: String, val fill: String, val keep: String)

/** GET client-prompts: 客户端替主人发给 Agent 的文字, 两端都按服务端给的画。 */
data class ClientPrompts(val tasks: List<TaskTemplate>, val issue: String, val marks: SetupMarks)

object ClientPromptsDecode {
    /** 形状不对返回 null; 缺字段的任务条目丢掉。 */
    fun decode(o: JSONObject): ClientPrompts? {
        val m = o.optJSONObject("marks") ?: return null
        val marks = SetupMarks(m.optString("mark"), m.optString("fill"), m.optString("keep"))
        if (marks.mark.isEmpty() || marks.fill.isEmpty() || marks.keep.isEmpty()) return null
        val arr = o.optJSONArray("tasks") ?: return null
        val tasks = (0 until arr.length()).mapNotNull { i ->
            val t = arr.optJSONObject(i) ?: return@mapNotNull null
            val key = t.optString("key")
            val label = t.optString("label")
            if (key.isEmpty() || label.isEmpty()) null else TaskTemplate(key, label, t.optString("task"))
        }
        return ClientPrompts(tasks, o.optString("issue"), marks)
    }
}
