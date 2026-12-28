package com.hengxin.aioa.proto

import org.json.JSONObject

/**
 * 无损替换 (#2153, 同协议 protocol/src/v1/agent-replace.ts): 换的是钥匙和后面接的账号, 授权 id 不变, 所以名字, @ 句柄, 群成员身份,
 * 待办指派, 工作区直授与排队的 @ 都原样留着; 新的接上并确认之前旧的一点不动, 切换后宽限 10 分钟可撤回。
 */
object AgentReplaces {
    const val MENU_LABEL = "替换为…"
    const val GRACE_MS = 10 * 60_000L
    const val HANDOFF_TURNS = 5
    const val JOIN_TIMEOUT_MS = 3 * 60_000L
    const val TURN_CLIP = 160
    const val POLL_MS = 3_000L
    val STEPS = listOf("预检", "影子颁发", "送达接入语与续接摘要", "等新的报到", "切换", "宽限", "收尾")
    val STEP_COUNT = STEPS.size
    fun stepText(step: Int): String = "替换中 · 第 $step/$STEP_COUNT 步 ${STEPS.getOrNull(step - 1) ?: ""}".trim()

    /** 弹窗写死的两份清单 (同 Web AgentReplace): 让人在点替换前就知道不会丢什么。 */
    val KEEP = listOf(
        "名字与头像, @ 句柄, 群里历史消息仍算它的",
        "范围与议题成员身份",
        "手上的活: 待办, repo#issue 指派, 排队中的 @",
        "回复归档到群, 回复按信息流展示 两个开关",
        "主人写的任务原话, 过滤规则",
        "工作区授权转到新令牌",
        "续接摘要: 最近 $HANDOFF_TURNS 回合要点 + 未完成待办, 随接入语发给新的",
        "旧对话: 保留只读, 旧回合卡的 看对话 仍指向它",
    )
    const val KEEP_TITLE = "保留 (替换前后不变)"
    const val CHANGE_TITLE = "会变"
    const val RUNNING_TITLE = "它正在跑一回合时"
    const val UNDO = "撤回替换"
    const val SUBTITLE = "换成别的产品或账号; 它在群里的身份和手上的活都不动"
    fun title(name: String): String = "替换 $name"
    fun changes(from: String, to: String): List<String> = listOf(
        "上游: $from → $to",
        "新开一个上游对话; 外接令牌换新 (旧令牌宽限 ${GRACE_MS / 60_000} 分钟后吊销)",
    )
    fun doneLine(name: String, to: String): String = "$name 已替换为 $to"
    fun undoneLine(name: String): String = "$name 的替换已撤回, 换回原来的账号"
    fun graceLeft(until: Long, now: Long): String = "已切换; ${Math.max(0, Math.ceil((until - now) / 60_000.0).toLong())} 分钟内可撤回"

    /** 解析 POST /ctx-grants/{id}/replace 的 replace 对象; 缺必需字段当没有。 */
    fun parse(o: JSONObject?): CtxReplace? {
        val ob = o ?: return null
        val phase = ReplacePhase.of(ob.optString("phase")) ?: return null
        val shadow = ob.optString("shadow").ifEmpty { null } ?: return null
        val from = side(ob.optJSONObject("from")) ?: return null
        val to = side(ob.optJSONObject("to")) ?: return null
        return CtxReplace(
            phase = phase,
            step = ob.optInt("step"),
            at = ob.optLong("at"),
            deadline = ob.optLong("deadline"),
            shadow = shadow,
            wait = ReplaceWait.of(ob.optString("wait")) ?: ReplaceWait.TURN,
            from = from,
            to = to,
            switched = if (ob.has("switched") && !ob.isNull("switched")) ob.optLong("switched") else null,
            error = ob.optString("error").ifEmpty { null },
        )
    }

    private fun side(o: JSONObject?): ReplaceSide? {
        val ob = o ?: return null
        val target = ob.optJSONObject("target") ?: return null
        val gateway = target.optString("gateway").ifEmpty { null } ?: return null
        val agentId = target.optString("agentId").ifEmpty { null } ?: return null
        val sessions = ob.optJSONObject("sessions")?.let { s ->
            s.keys().asSequence().associateWith { k ->
                val v = s.optJSONObject(k) ?: return@associateWith ReplaceSession("", "")
                ReplaceSession(v.optString("accountId"), v.optString("projectId"))
            }
        }.orEmpty()
        return ReplaceSide(
            target = CtxGrantTarget(gateway, agentId, target.optString("accountId").ifEmpty { null }, target.optString("projectId").ifEmpty { null }),
            product = ob.optString("product").ifEmpty { null },
            sessions = sessions,
            anchor = ob.optString("anchor").ifEmpty { null },
            inits = ob.optJSONArray("inits")?.let { a -> (0 until a.length()).mapNotNull { a.optString(it).ifEmpty { null } } }.orEmpty(),
        )
    }

    fun live(r: CtxReplace?): Boolean = r != null && (r.phase == ReplacePhase.JOINING || r.phase == ReplacePhase.HOLDING || r.phase == ReplacePhase.GRACE)
}

enum class ReplaceWait(val wire: String, val label: String) {
    TURN("turn", "等这一回合结束再换 (默认)"),
    NOW("now", "立刻换");

    companion object {
        fun of(w: String?): ReplaceWait? = entries.firstOrNull { it.wire == w }
    }
}

enum class ReplacePhase(val wire: String) {
    JOINING("joining"), HOLDING("holding"), GRACE("grace"), DONE("done"), FAILED("failed"), UNDONE("undone");

    companion object {
        fun of(w: String?): ReplacePhase? = entries.firstOrNull { it.wire == w }
    }
}

/** 那一侧接入说明送到的对话与收过初始化的对话 (#2061 #2107), 撤回时放回。 */
data class ReplaceSession(val accountId: String, val projectId: String)
data class ReplaceSide(
    val target: CtxGrantTarget,
    val product: String? = null,
    val sessions: Map<String, ReplaceSession> = emptyMap(),
    val anchor: String? = null,
    val inits: List<String> = emptyList(),
)

/** 记在原授权上; shadow 是影子行 id (切换前拿新令牌, 切换后拿旧令牌); switched 是第 5 步的时刻。 */
data class CtxReplace(
    val phase: ReplacePhase,
    val step: Int,
    val at: Long,
    val deadline: Long,
    val shadow: String,
    val wait: ReplaceWait,
    val from: ReplaceSide,
    val to: ReplaceSide,
    val switched: Long? = null,
    val error: String? = null,
)

/** 请求体 (同协议 ReplaceReq): action 是 start / tick / undo / finish。 */
data class ReplaceReq(
    val action: String,
    val target: CtxGrantTarget? = null,
    val product: String? = null,
    val wait: ReplaceWait? = null,
) {
    fun toJson(): JSONObject = JSONObject().put("action", action).apply {
        target?.let { put("target", JSONObject().put("gateway", it.gateway).put("agentId", it.agentId).apply { it.accountId?.let { a -> put("accountId", a) } }) }
        product?.let { put("product", it) }
        wait?.let { put("wait", it.wire) }
    }
}
