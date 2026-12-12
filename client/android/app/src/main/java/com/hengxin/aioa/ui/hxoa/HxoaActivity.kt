package com.hengxin.aioa.ui.hxoa

import org.json.JSONArray
import org.json.JSONObject

// hxoa 实时活动, 形状同协议 protocol/src/v1/plugin-hxoa-activity.ts; 服务端已按契约校验, 这里照读, 老 hxoad 缺的字段给默认值

val HXOA_ATTN_KINDS = listOf("exec_failed", "gate_failed", "skip_check", "denied", "long_exec", "stalled")

data class HxoaRun(val op: String, val target: String, val since: String)
data class HxoaPlan(val steps: List<String>, val done: Int, val at: String) {
    /** 正在做的那一步 (done + 1), 都做完时为 null。 */
    val next get() = steps.getOrNull(done)
}
data class HxoaCkpt(val phase: String, val decision: String, val result: String?, val at: String)
// id: hxoad 2.14.5 起给, 跨 Agent 唯一, 一条记录存活期间不变
data class HxoaOp(val id: Long?, val at: String, val op: String, val act: String?, val target: String, val dur: Long?, val ok: Boolean?)
data class HxoaAttn(val kind: String, val at: String, val text: String)
data class HxoaAgentActivity(
    val id: String,
    val ws: String,
    val home: Boolean,
    val tok: String,
    val label: String,
    val agent: String,
    val state: String,
    val current: HxoaRun?,
    val plan: HxoaPlan?,
    val ckpt: HxoaCkpt?,
    val ops: Int,
    val writes: Int,
    val files: List<String>,
    val repos: List<String>,
    val started: String,
    val last: String,
    val recent: List<HxoaOp>,
    val spark: List<Int>,
    val ckpts: Int,
    val fails: Int,
    val attention: List<HxoaAttn>,
    val lastErr: HxoaAttn?,
) {
    /** 同 hxoa 面板: 有子 Agent 名时是 "身份名/子名"。 */
    val name get() = if (agent.isEmpty()) label else "$label/$agent"
}
data class HxoaActivity(val now: String, val agents: List<HxoaAgentActivity>)

private fun JSONObject.s(k: String) = if (isNull(k)) null else optString(k).ifEmpty { null }
private fun <T> JSONArray?.objs(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(f) }
// isNull 对缺的键也是 true
private fun JSONObject.long(k: String) = if (isNull(k)) null else optLong(k)
private fun JSONArray?.strs(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }
private fun JSONArray?.ints(): List<Int> = if (this == null) emptyList() else (0 until length()).map { optInt(it) }

// 认不出的 kind (更新的 hxoad) 丢掉, 同协议
private fun attn(o: JSONObject?): HxoaAttn? = o?.takeIf { it.optString("kind") in HXOA_ATTN_KINDS }?.let { HxoaAttn(it.optString("kind"), it.optString("at"), it.optString("text")) }

private fun op(o: JSONObject) = HxoaOp(
    o.long("id"),
    o.optString("at"), o.optString("op"), o.s("act"), o.optString("target"),
    o.long("dur"),
    if (o.isNull("ok")) null else o.optBoolean("ok"),
)

private fun agent(o: JSONObject) = HxoaAgentActivity(
    o.optString("id"), o.optString("ws"), o.optBoolean("home"), o.optString("tok"), o.optString("label"), o.optString("agent"), o.optString("state"),
    o.optJSONObject("current")?.let { HxoaRun(it.optString("op"), it.optString("target"), it.optString("since")) },
    o.optJSONObject("plan")?.let { HxoaPlan(it.optJSONArray("steps").strs(), it.optInt("done"), it.optString("at")) },
    o.optJSONObject("ckpt")?.let { HxoaCkpt(it.optString("phase"), it.optString("decision"), it.s("result"), it.optString("at")) },
    o.optInt("ops"), o.optInt("writes"), o.optJSONArray("files").strs(), o.optJSONArray("repos").strs(), o.optString("started"), o.optString("last"),
    o.optJSONArray("recent").objs(::op), o.optJSONArray("spark").ints(),
    o.optInt("ckpts"), o.optInt("fails"), o.optJSONArray("attention").objs(::attn).filterNotNull(), attn(o.optJSONObject("last_err")),
)

/** GET api/v1/hxoa/{id}/activity 的回应。 */
internal fun parseHxoaActivity(b: JSONObject) = HxoaActivity(b.optString("now"), b.optJSONArray("agents").objs(::agent))
