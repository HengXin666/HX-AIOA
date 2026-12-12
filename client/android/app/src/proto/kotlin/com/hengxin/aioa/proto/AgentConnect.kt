package com.hengxin.aioa.proto

// 接入弹窗的名称与高级设置 (#586), 照协议 agent-connect.ts 一张表移植; 加一项设置只动表与 tokenAsk / pollAsk, 单测 AgentConnectTest 逐字核对协议
object AgentConnect {
    const val NAME_MAX = 32
    const val NAME_LABEL = "名称"
    const val NAME_EMPTY = "名称不能为空"
    const val NAME_LONG = "名称最多 $NAME_MAX 字"
    const val NAME_TAKEN = "群里已有同名的 Agent"
    const val ADVANCED = "高级设置"
    const val MAKE = "生成一句话"
    const val TTL_FOLLOW = "default"
    private const val OTHER = "other"
    private val TTL_DAYS = listOf(1, 7, 30, 90, 365)
    val PERM_LABEL = linkedMapOf("read" to "读消息", "listen" to "被 @ 时开工", "send" to "发消息")
    val MENTION_LABEL = linkedMapOf("self" to "只有我", "all" to "群里所有人", "list" to "指定成员")
    val MODE_LABEL = linkedMapOf("full" to "完整接入", "push" to "仅推送")

    /** multi: 多选且至少一项; 否则单选。choices 是 (值, 名字), initial 是默认取值。 */
    data class Option(val id: String, val label: String, val multi: Boolean, val choices: List<Pair<String, String>>, val initial: List<String>)

    private fun perms(k: AgentKind) = Option("perms", "权限", true, k.perms.map { it to PERM_LABEL.getValue(it) }, k.perms)
    private val MENTION = Option("mention", "谁能 @ 它", false, listOf("self", "all").map { it to MENTION_LABEL.getValue(it) }, listOf("self"))
    private val TTL = Option("ttl", "有效期", false, listOf(TTL_FOLLOW to "默认") + TTL_DAYS.map { "$it" to "$it 天" }, listOf(TTL_FOLLOW))
    private val MODE = Option("mode", "接法", false, MODE_LABEL.map { (k, v) -> k to v }, listOf("full"))

    fun options(k: AgentKind): List<Option> = if (k.token) listOf(perms(k), MENTION, TTL) else listOf(MODE)

    /** 同协议 connectOptionsOf: 接工作区时去掉有效期, Hark 再去掉权限 (只读); Hark 不接也去掉谁能 @, 权限里去掉被 @ 时开工 (#635)。 */
    fun options(k: AgentKind, product: AgentProduct?, workspace: Boolean): List<Option> {
        val manual = ConnectWs.manual(product)
        val drop = (if (workspace) setOf("ttl") else emptySet()) + (if (manual) setOf("mention") else emptySet()) + (if (manual && workspace) setOf("perms") else emptySet())
        if (drop.isEmpty()) return options(k)
        return options(k).filterNot { it.id in drop }.map { o -> if (manual && o.id == "perms") o.copy(choices = o.choices.filter { it.first != "listen" }, initial = o.initial.filter { it != "listen" }) else o }
    }

    /** 重名比较的键 (同协议 agentNameKey): 去首尾空白, 不分大小写。 */
    fun nameKey(name: String): String = name.trim().lowercase()

    fun nameTaken(name: String, taken: Collection<String>): Boolean = nameKey(name).let { k -> taken.any { nameKey(it) == k } }

    /** 名称校验: 去首尾空白后非空, 按字形不超过 NAME_MAX, 不与 taken (群里已有的 Agent) 重名; 通过返回空串。 */
    fun nameError(name: String, taken: Collection<String> = emptyList()): String {
        val n = name.trim()
        return when {
            n.isEmpty() -> NAME_EMPTY
            n.codePointCount(0, n.length) > NAME_MAX -> NAME_LONG
            nameTaken(n, taken) -> NAME_TAKEN
            else -> ""
        }
    }

    /** 默认名的底: 点了产品用产品名, 兜底的 其他 用种类名。 */
    fun baseName(k: AgentKind, product: AgentProduct?): String =
        product?.takeIf { it.wire != OTHER && it in k.family.products }?.title ?: k.family.label

    /** 没被占用的默认名: 底名, 重名时加序号 (Hark 2); 按 nameKey 比较。 */
    fun defaultName(base: String, taken: Collection<String>): String {
        if (!nameTaken(base, taken)) return base
        return generateSequence(2) { it + 1 }.map { "$base $it" }.first { !nameTaken(it, taken) }
    }

    /** 群里所有 Agent 的名字 (含别人接入的, 同协议 roomAgentNames): 在读的令牌名与本群定时巡群的 Agent; 新建, 改名与默认名都只看本群。 */
    fun roomNames(botLabels: List<String>, agents: List<String>): List<String> = botLabels + agents

    /** 高级设置取值: 没动过的取默认, 不认识的值丢掉, 多选至少留一项。 */
    fun values(k: AgentKind, v: Map<String, List<String>> = emptyMap()): Map<String, List<String>> = options(k).associate { o ->
        val ok = v[o.id].orEmpty().filter { x -> o.choices.any { it.first == x } }.distinct()
        o.id to if (ok.isNotEmpty() && (o.multi || ok.size == 1)) ok else o.initial
    }

    /** 收起时 "高级设置" 次行的一句。 */
    fun summary(k: AgentKind, v: Map<String, List<String>> = emptyMap(), product: AgentProduct? = null, workspace: Boolean = false): String {
        val all = values(k, v)
        return options(k, product, workspace).joinToString(" · ") { o -> "${o.label} " + all.getValue(o.id).mapNotNull { x -> o.choices.firstOrNull { it.first == x }?.second }.joinToString(" ") }
    }

    /** 外接令牌颁发要带的: 名称, 权限 (按 read listen send 排), 谁能 @, 有效期天数 (null 跟随设置), 是否同时接工作区。 */
    data class TokenAsk(val name: String, val perms: List<String>, val mention: String, val ttlDays: Int?, val workspace: Boolean = false)

    /** 同协议 connectTokenBody: workspace 只对用户触发生效, 这时不带有效期, Hark 只读。 */
    fun tokenAsk(k: AgentKind, name: String, v: Map<String, List<String>> = emptyMap(), product: AgentProduct? = null, workspace: Boolean = false): TokenAsk {
        val all = values(k, v)
        val ws = workspace && ConnectWs.offers(k, ConnectWorkspace.ONLINE)
        val manual = k == AgentKind.CLOUD_USER && ConnectWs.manual(product)
        val perms = if (manual && ws) ConnectWs.MANUAL_PERMS else PERM_LABEL.keys.filter { it in all.getValue("perms") && !(manual && it == "listen") }
        return TokenAsk(name.trim(), perms, if (manual) "self" else all.getValue("mention").first(), if (ws) null else all.getValue("ttl").first().toIntOrNull(), ws)
    }

    data class PollAsk(val name: String, val mode: String, val task: String)

    fun pollAsk(name: String, task: String, v: Map<String, List<String>> = emptyMap()): PollAsk =
        PollAsk(name.trim(), values(AgentKind.CLOUD_POLL, v).getValue("mode").first(), task.trim())
}

/** 群的工作区映射对接入窗口的三种样子 (#612 P8, 同协议 ConnectWorkspace): 没有 / 在线 / 离线; 读不到按没有。 */
enum class ConnectWorkspace { NONE, ONLINE, OFFLINE }

// 同时接入工作区 (#612 P8): 照协议 agent-connect.ts 的 connectOptionsOf 等移植, 单测 AgentConnectTest 逐字核对
object ConnectWs {
    const val TITLE = "同时接入工作区"
    const val NOTE = "一句话里同时给两份登录: 读本群消息, 也进映射的代码工作区; 开着时不再用完就失效, 两把都不过期, 吊销一次一起收回"
    const val OFFLINE = "工作区现在离线 (hxoad 没连上), 生成会失败; 先启动 hxoad, 或关掉「同时接入工作区」"
    const val DEFAULT = true
    const val USER_NOTE = "接入后在群里 @ 它下指令"
    // 同协议 mapping.ts MANUAL_PRODUCTS / MANUAL_PERMS: 只在自己对话里派活, 接工作区时只读
    val MANUAL_PRODUCTS = setOf("hark")
    val MANUAL_PERMS = listOf("read")
    private val ERRORS = mapOf(
        502 to "工作区服务 (hxoad) 没连上, 连接令牌没建成, 什么也没留下; 启动 hxoad 后再生成, 或关掉「同时接入工作区」",
        409 to "这里已经没有工作区映射 (可能刚被删), 「同时接入工作区」已收起; 直接生成只接本群, 要接工作区先在项目, 域或群的设置里建一条映射",
    )

    fun manual(p: AgentProduct?): Boolean = p != null && p.wire in MANUAL_PRODUCTS
    fun manualLine(name: String): String = "只在 $name 对话里派活"

    /** 只有用户触发的云 Agent 经映射接工作区。 */
    fun offers(k: AgentKind, ws: ConnectWorkspace): Boolean = k == AgentKind.CLOUD_USER && ws != ConnectWorkspace.NONE

    /** 只在自己对话里派活的产品 (Hark): 说明画成名称上方的提示条 (同协议 connectNoteIsLimit, #630)。 */
    fun noteIsLimit(k: AgentKind, p: AgentProduct?): Boolean = k == AgentKind.CLOUD_USER && manual(p)

    /** 选中产品后紧跟的一句 (名称上方): Hark 写只在对话里派活, 其他用户触发写在群里 @ 它; 别的种类没有。 */
    fun noteOf(k: AgentKind, p: AgentProduct?): String = when {
        k != AgentKind.CLOUD_USER -> ""
        manual(p) -> manualLine(AgentConnect.baseName(k, p))
        else -> USER_NOTE
    }

    /** 接工作区时颁发失败的就地说明 (502 / 409); 别的状态照服务端原话。 */
    fun issueError(status: Int): String? = ERRORS[status]
}

/** 编辑框的状态行: 已存, 在存, 没存上。 */
enum class SaveLine { SAVED, SAVING, FAILED }

/**
 * 改了就存的状态 (#201 #586): saved 是服务端认了的值, sending 是最后一次发出的值, seq 是它的序号, failed / failedAt 是最后一次的失败原因与值。
 * 只认最后一次请求的回应 (#602): 快拨时先发的回应可能后到, 拨回原值的也是一次新请求, 按序号而不是按值认。
 */
data class AutoSave<T>(val saved: T, val sending: T? = null, val seq: Int = 0, val failed: String = "", val failedAt: T? = null) {
    /** 服务端最终会是的值: 有请求在路上就是最后发的那次; 拨回已存的值时它不等于 saved, 也要发一次盖掉在路上的。 */
    val target: T get() = sending ?: saved

    fun send(next: T): AutoSave<T> = copy(sending = next, seq = seq + 1, failed = "", failedAt = null)

    fun done(id: Int, err: String?): AutoSave<T> {
        val next = sending ?: return this
        if (id != seq) return this
        return if (err == null) AutoSave(next, seq = seq) else copy(sending = null, failed = err, failedAt = next)
    }

    fun line(now: T): SaveLine = when {
        failed.isNotEmpty() && now == failedAt -> SaveLine.FAILED
        now == saved && sending == null -> SaveLine.SAVED
        else -> SaveLine.SAVING
    }
}
