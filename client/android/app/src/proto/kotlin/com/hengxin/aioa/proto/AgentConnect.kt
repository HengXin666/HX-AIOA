package com.hengxin.aioa.proto

/** 接哪个账号 (#640, 同协议 CtxGrantTarget): 网关里的云 Agent; 管理弹层改目标也用它 (#641)。 */
data class CtxGrantTarget(val gateway: String, val agentId: String, val accountId: String? = null, val projectId: String? = null)

/** 网关里的一个云 Agent (#640); status 是云端给的工作状态, 没有就不写。 */
data class ConnectAgent(val id: String, val name: String, val accountId: String? = null, val status: String? = null, val quota: String? = null, val accountName: String? = null, val accountEmail: String? = null, val groupName: String? = null)

/** 一个已接入的网关 (#640), 候选按它分组。 */
data class ConnectGateway(val id: String, val name: String, val agents: List<ConnectAgent>)

/** 接入窗口 "接哪个账号" 的一项 (#640, 同协议 ConnectTarget): value 是 网关/Agent, target 是颁发时带的形状。 */
data class ConnectTarget(
    val value: String, val gateway: String, val gatewayName: String, val label: String, val target: CtxGrantTarget, val status: String? = null, val quota: String? = null,
    val accountName: String? = null, val accountEmail: String? = null, val groupName: String? = null,
)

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
    val PERM_LABEL = linkedMapOf("read" to "读消息", "listen" to "被 @ 时开工", "send" to "发消息", "dispatch" to "调度网关 Agent", "register" to "可自助接入群", "provision" to "开通工作区")
    // 同协议 CTX_PERMS_OPT_IN (#861 #877): 颁发时显式勾选才给
    val PERMS_OPT_IN = setOf("dispatch", "register", "provision")
    val MENTION_LABEL = linkedMapOf("self" to "只有我", "all" to "群里所有人", "list" to "指定成员")
    val MODE_LABEL = linkedMapOf("full" to "完整接入", "push" to "仅推送")
    // 接入面板里定时巡群的干活方式 (同协议 CONNECT_MODE_CHOICE): 面向主人的说法, 不用内部的 "完整接入"
    val MODE_CHOICE = linkedMapOf("full" to "读群并发言", "push" to "仅推送")

    /** multi: 多选且至少一项; 否则单选。choices 是 (值, 名字), initial 是默认取值。 */
    data class Option(val id: String, val label: String, val multi: Boolean, val choices: List<Pair<String, String>>, val initial: List<String>, val notes: Map<String, String> = emptyMap(), val wrap: Boolean = false) {
        /** 同协议 connectChoiceText: 有说明时 "本项目 · 开发组 · 5 个群", 摘要只用名字。 */
        fun text(ch: Pair<String, String>): String = notes[ch.first]?.let { "${ch.second} · $it" } ?: ch.second
    }

    private fun perms(k: AgentKind) = Option("perms", "权限", true, k.perms.map { it to PERM_LABEL.getValue(it) }, k.perms.filter { it !in PERMS_OPT_IN })
    private val MENTION = Option("mention", "谁能 @ 它", false, listOf("self", "all").map { it to MENTION_LABEL.getValue(it) }, listOf("self"))
    private val TTL = Option("ttl", "有效期", false, listOf(TTL_FOLLOW to "默认") + TTL_DAYS.map { "$it" to "$it 天" }, listOf(TTL_FOLLOW))
    private val MODE = Option("mode", "干活方式", false, MODE_CHOICE.map { (k, v) -> k to v }, listOf("full"))
    // 接入范围 (#723, 同协议 CONNECT_SCOPE_CHOICE): 只列这个群所在的层级, 只有本群时不出; 本议题 (#844) 只在从议题里打开时列, 且默认选它
    val SCOPE_CHOICE = linkedMapOf("topic" to "本议题", "room" to "本群", "domain" to "本域", "project" to "本项目", "workspace" to "本工作区")
    private val SCOPE = Option("scope", "范围", false, SCOPE_CHOICE.map { (k, v) -> k to v }, listOf("room"))

    /** 从议题里打开时的那个议题 (#844, 同协议 ConnectTopic)。 */
    data class Topic(val id: Long, val title: String)

    /** 群所在的层级 (范围 id, 带前缀, 同协议 ConnectPlace); 不在任何项目里为空; topic 是从议题里打开时的议题 (#844)。 */
    data class Place(
        val domain: String? = null, val project: String? = null, val workspace: String? = null,
        val names: Map<String, String> = emptyMap(), val rooms: Map<String, Int> = emptyMap(), val topic: Topic? = null,
    ) {
        fun of(level: String): String? = when (level) { "domain" -> domain; "project" -> project; "workspace" -> workspace; "topic" -> topic?.id?.toString(); else -> null }
        /** 同协议 scopeNote: 层级名与群数; 本议题写议题名。 */
        fun note(level: String): String? = if (level == "topic") topic?.title else listOfNotNull(names[level], rooms[level]?.takeIf { it > 0 }?.let { "$it 个群" }).takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }

    /** 同协议 connectTopicValues: 从议题里打开时范围预选本议题。 */
    fun topicValues(place: Place): Map<String, List<String>> = if (place.topic != null) mapOf("scope" to listOf("topic")) else emptyMap()

    /** 同协议 connectPlaceOf: 私聊项目不算; 带各层名字与群数 (按我看得到的项目视图数)。 */
    fun placeOf(view: ProjectsView, group: String): Place {
        val p = view.projects.firstOrNull { it.builtin == null && it.chats.any { c -> c.channel == group } } ?: return Place()
        val d = p.chats.first { it.channel == group }.domain
        val names = buildMap {
            view.workspaces.firstOrNull { it.id == p.workspace }?.name?.let { put("workspace", it) }
            put("project", p.name)
            d?.let { id -> p.domains.firstOrNull { it.id == id }?.name?.let { put("domain", it) } }
        }
        val rooms = buildMap {
            put("project", p.chats.size)
            put("workspace", view.projects.filter { it.builtin == null && it.workspace == p.workspace }.sumOf { it.chats.size })
            d?.let { id -> put("domain", p.chats.count { it.domain == id }) }
        }
        return Place(d?.let { "d:$it" }, p.id, p.workspace, names, rooms)
    }

    /** 同协议 connectScopeHint: 选了域, 项目或工作区时选项下面的一句; 本工作区 warn (画成警告条)。 */
    data class ScopeHint(val text: String, val warn: Boolean)
    const val BRIDGE_SLOTS = 3
    fun scopeHint(pick: String?, place: Place = Place()): ScopeHint? {
        if (pick == "topic") return place.topic?.let { ScopeHint("只在议题「${it.title}」里被 @ 时开工, 只读这个议题的卡和消息, 回复进这个议题; 读不到群里别的消息", false) }
        if (pick !in listOf("domain", "project", "workspace") || place.of(pick!!) == null) return null
        val n = place.rooms[pick]?.takeIf { it > 0 }
        val where = SCOPE_CHOICE.getValue(pick) + (place.names[pick]?.let { "「$it」" } ?: "") + (n?.let { "的 $it 个群" } ?: "里的群")
        val text = "${where}都能 @ 它; 它会按需读范围内别的群 (各群群主可关, 也不会读给看不到那个群的人); 最多 $BRIDGE_SLOTS 个群同时干活, 其余排队"
        return if (pick == "workspace") ScopeHint("影响${n?.let { " $it 个群" } ?: "整个工作区"}: $text", true) else ScopeHint(text, false)
    }

    /** 同协议 connectScopeOf: 选的层级在这个群的位置里有才用, 否则本群; 结果是 (种类, id 或群)。 */
    fun scopeOf(pick: String?, group: String, place: Place = Place()): Pair<String, String> =
        pick?.takeIf { it != "room" }?.let { k -> place.of(k)?.let { k to it } } ?: ("room" to group)

    fun options(k: AgentKind): List<Option> = if (k.token) listOf(perms(k), MENTION, TTL) else listOf(MODE)

    /** 同协议 connectOptionsOf: 接工作区时去掉有效期; Hark 权限固定 (读与归档用的发), 接不接都去掉权限与谁能 @ (#635); 范围按群所在的层级 (#723)。 */
    fun options(k: AgentKind, product: AgentProduct?, workspace: Boolean, place: Place = Place()): List<Option> {
        val drop = (if (workspace) setOf("ttl") else emptySet()) + (if (ConnectWs.manual(product)) setOf("perms", "mention") else emptySet())
        val base = if (drop.isEmpty()) options(k) else options(k).filterNot { it.id in drop }
        val choices = SCOPE.choices.filter { it.first == "room" || place.of(it.first) != null }
        val notes = choices.mapNotNull { (k, _) -> place.note(k)?.takeIf { k != "room" }?.let { k to it } }.toMap()
        val initial = if (place.topic != null) listOf("topic") else SCOPE.initial
        return if (!k.token || choices.size < 2) base else listOf(SCOPE.copy(choices = choices, notes = notes, wrap = true, initial = initial)) + base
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
    fun values(k: AgentKind, v: Map<String, List<String>> = emptyMap()): Map<String, List<String>> = (if (k.token) listOf(SCOPE) + options(k) else options(k)).associate { o ->
        val ok = v[o.id].orEmpty().filter { x -> o.choices.any { it.first == x } }.distinct()
        o.id to if (ok.isNotEmpty() && (o.multi || ok.size == 1)) ok else o.initial
    }

    /** 收起时 "高级设置" 次行的一句。 */
    fun summary(k: AgentKind, v: Map<String, List<String>> = emptyMap(), product: AgentProduct? = null, workspace: Boolean = false, place: Place = Place()): String {
        val all = values(k, v)
        return options(k, product, workspace, place).joinToString(" · ") { o -> "${o.label} " + all.getValue(o.id).mapNotNull { x -> o.choices.firstOrNull { it.first == x }?.second }.joinToString(" ") }
    }

    /** 外接令牌颁发要带的: 名称, 权限 (按 read listen send 排), 谁能 @, 有效期天数 (null 跟随设置), 是否同时接工作区, 接哪个账号, 任务原话 (#693, 没写为 null)。 */
    data class TokenAsk(
        val name: String, val perms: List<String>, val mention: String, val ttlDays: Int?, val workspace: Boolean = false, val target: CtxGrantTarget? = null,
        val scope: String = "room",
    )

    /** 同协议 connectTokenBody: workspace 只对用户触发生效, 这时不带有效期, Hark 只读; 选了账号的 Hark 只留读 (回复由网关归档, #640 #641); 账号只给能直送的接法 (#693)。 */
    fun tokenAsk(
        k: AgentKind, name: String, v: Map<String, List<String>> = emptyMap(), product: AgentProduct? = null, workspace: Boolean = false,
        target: CtxGrantTarget? = null,
    ): TokenAsk {
        val all = values(k, v)
        val ws = workspace && ConnectWs.offers(k, ConnectWorkspace.ONLINE)
        val manual = k == AgentKind.CLOUD_USER && ConnectWs.manual(product)
        val tgt = target?.takeIf { ConnectRoutes.of(k).gateway }
        val perms = when {
            manual && tgt != null -> listOf("read")
            manual -> ConnectWs.MANUAL_PERMS
            else -> PERM_LABEL.keys.filter { it in all.getValue("perms") }
        }
        return TokenAsk(name.trim(), perms, if (manual) "self" else all.getValue("mention").first(), if (ws) null else all.getValue("ttl").first().toIntOrNull(), ws, tgt, all.getValue("scope").first())
    }

    data class PollAsk(val name: String, val mode: String, val task: String, val target: CtxGrantTarget? = null)

    /** 同协议 connectPollBody: 接法, 任务原话; 选了网关账号时带上它, 服务端直送整段接入语 (#693)。 */
    fun pollAsk(name: String, task: String, v: Map<String, List<String>> = emptyMap(), target: CtxGrantTarget? = null): PollAsk =
        PollAsk(name.trim(), values(AgentKind.CLOUD_POLL, v).getValue("mode").first(), task.trim(), target)
}

// 接入语骨架的接法表 (#693, 照协议 connect-prompt.ts 的 CONNECT_SPECS 移植): 能不能经网关直送, 有没有任务框; 单测 AgentConnectTest 逐字核对
object ConnectRoutes {
    enum class Route(val wire: String, val gateway: Boolean, val taskRequired: Boolean) {
        LOCAL("local", false, false), CLOUD_USER("cloud-user", true, false), CLOUD_POLL("cloud-poll", true, true), CLOUD_PUSH("cloud-push", true, true),
    }

    /** 种类与接法 -> 接法表的行 (同协议 connectRoute): 定时巡群按 mode 分完整接入与仅推送。 */
    fun of(k: AgentKind, mode: String? = null): Route = when (k) {
        AgentKind.LOCAL -> Route.LOCAL
        AgentKind.CLOUD_USER -> Route.CLOUD_USER
        AgentKind.CLOUD_POLL -> if (mode == "push") Route.CLOUD_PUSH else Route.CLOUD_POLL
    }

    data class TaskField(val label: String, val hint: String, val required: Boolean)
    val POLL_TASK = TaskField("每轮做什么", "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声", true)
    /** 同协议 connectTaskOf: 只有定时巡群有任务框, 本地与用户触发接入后在群里 @ 它派活, 没有 (#779)。 */
    fun task(r: Route): TaskField? = if (r.taskRequired) POLL_TASK else null

    // 怎么交给它 (同协议 CONNECT_VIA_*): 有网关账号时两条路都给; 直接发送要选账号, 复制提示词就复制一句话并等接入
    const val VIA_LABEL = "怎么交给它"
    const val VIA_SEND = "send"
    const val VIA_COPY = "copy"
    val VIA_TEXT = linkedMapOf(VIA_SEND to "直接发送", VIA_COPY to "复制提示词")
    const val VIA_COPY_NOTE = "点生成一句话后复制发给任意 Agent, 它照做接上后这里会变成已接入"
    // 复制后面板在听 (同协议 CONNECT_WAIT): 等待接入 · 监听中, 接上变成 <名字> 已接入
    const val WAIT = "等待接入 · 监听中"
    const val WAIT_NOTE = "把复制的那句发给 Agent, 它一接上这里就变成已接入"
    fun viaDefault(r: Route, targets: Int): String = if (r.gateway && targets > 0) VIA_SEND else VIA_COPY
    const val TARGET_POLL_NOTE = "整段接入语发到这个账号的新对话, 它照着装好并建定时任务"
}

/**
 * 任务模板 (#705, 同协议 AgentTemplate): 服务端经切点 agent.connect.templates 随本群在读下发, App 不写模板文本;
 * task + cadence 给定时巡群, once 给被 @ 干活的 (本地, 用户触发); tag 是示例条目的信息流标签, sample 是 FeedData, 都是 JSON 原样, 由信息流解析。
 */
data class AgentTemplate(
    val id: String,
    val name: String,
    val line: String,
    val routes: List<String>,
    val task: String?,
    val cadence: String?,
    val once: String?,
    val tag: org.json.JSONObject?,
    val sample: org.json.JSONObject,
)

/** 选模板时任务框的状态 (同协议 TemplatePick): draft 是换成模板前自己写的。 */
data class TemplatePick(val id: String?, val task: String, val draft: String)

// 照协议 agent-connect.ts 的 templatesFor / templateRoute / templateValues / templateTask / pickTemplate / switchTemplateKind 移植, 单测 ConnectTemplatesTest 核对文案与协议同值
object ConnectTemplates {
    const val PICK = "任务模板"
    const val NONE = "自己写"
    const val SAMPLE = "示例产物 · 演示数据"
    const val VAR_ROOM = "{群名}"
    const val CADENCE_LEAD = "节奏: "
    const val DRAFT_KEPT = "你原来写的已存下, 点「自己写」换回"
    const val LOAD_FAIL = "任务模板没取到"
    private const val ROOM_FALLBACK = "本群"
    private const val PUSH_ROUTE = "cloud-push"
    // 同协议 templateOnce: CONNECT_SPECS 里带 listen 的接法
    private val ONCE_ROUTES = setOf(AgentKind.LOCAL.wire, AgentKind.CLOUD_USER.wire)
    private fun kindOf(route: String): String = if (route == PUSH_ROUTE) AgentKind.CLOUD_POLL.wire else route

    /** 这种 Agent 能用的模板, 保持服务端给的顺序。 */
    fun fits(list: List<AgentTemplate>, k: AgentKind): List<AgentTemplate> = list.filter { t -> t.routes.any { kindOf(it) == k.wire } }

    /** 选中后这种 Agent 用的接法: 模板列的第一个属于这一种的。 */
    fun route(t: AgentTemplate, k: AgentKind): String = t.routes.firstOrNull { kindOf(it) == k.wire } ?: ConnectRoutes.of(k).wire

    /** 选中后的高级设置: 定时巡群按模板切干活方式 (cloud-push 是仅推送), 其余原样。 */
    fun values(t: AgentTemplate, k: AgentKind, v: Map<String, List<String>>): Map<String, List<String>> =
        if (k == AgentKind.CLOUD_POLL) v + ("mode" to listOf(if (route(t, k) == PUSH_ROUTE) "push" else "full")) else v

    /** 填进任务框的原话: 被 @ 干活的是 once, 定时的是 "节奏: <cadence>。" + task; {群名} 换成当前群名, 没有时写 本群。 */
    fun task(t: AgentTemplate, k: AgentKind, room: String): String {
        val text = if (route(t, k) in ONCE_ROUTES) t.once.orEmpty() else "$CADENCE_LEAD${t.cadence.orEmpty()}。${t.task.orEmpty()}"
        return text.replace(VAR_ROOM, room.trim().ifEmpty { ROOM_FALLBACK })
    }

    /** 从 s 选到 id (null = 自己写): 任务框是没改过的模板原话时不算自己写的, 改过的算, 选回 自己写 时留着。 */
    fun pick(s: TemplatePick, list: List<AgentTemplate>, id: String?, k: AgentKind, room: String): TemplatePick {
        val was = list.firstOrNull { it.id == s.id }
        val pristine = was != null && s.task == task(was, k, room)
        val next = list.firstOrNull { it.id == id } ?: return TemplatePick(null, if (pristine) s.draft else s.task, "")
        return TemplatePick(next.id, task(next, k, room), if (pristine) s.draft else s.task)
    }

    /** 换了 Agent 种类: 任务框还是没改过的模板原话时换成新种类的, 改过的不动。 */
    fun switchKind(s: TemplatePick, list: List<AgentTemplate>, from: AgentKind, to: AgentKind, room: String): TemplatePick {
        val t = list.firstOrNull { it.id == s.id } ?: return s
        return if (s.task == task(t, from, room)) s.copy(task = task(t, to, room)) else s
    }

    /** 本群在读回应里的 templates (服务端已校验); 缺字段 (旧服务端) 或坏项跳过, 不补默认。 */
    fun parse(a: org.json.JSONArray?): List<AgentTemplate> = (0 until (a?.length() ?: 0)).mapNotNull { i ->
        val o = a?.optJSONObject(i) ?: return@mapNotNull null
        val routes = o.optJSONArray("routes")?.let { r -> (0 until r.length()).map { r.optString(it) } }.orEmpty()
        val sample = o.optJSONObject("sample") ?: return@mapNotNull null
        fun str(k: String): String? = o.optString(k).ifEmpty { null }
        AgentTemplate(str("id") ?: return@mapNotNull null, o.optString("name"), o.optString("line"), routes, str("task"), str("cadence"), str("once"), o.optJSONObject("tag"), sample)
    }
}

/** 群的工作区映射对接入窗口的三种样子 (#612 P8, 同协议 ConnectWorkspace): 没有 / 在线 / 离线; 读不到按没有。 */
enum class ConnectWorkspace { NONE, ONLINE, OFFLINE }

// 同时接入工作区 (#612 P8): 照协议 agent-connect.ts 的 connectOptionsOf 等移植, 单测 AgentConnectTest 逐字核对
object ConnectWs {
    const val TITLE = "同时接入工作区"
    // 接哪个账号 (#640, 同协议 CONNECT_TARGET_*): 按网关分组的云 Agent 候选
    const val TARGET_PICK = "接哪个账号"
    const val TARGET_GATEWAY = "网关"
    const val TARGET_NONE = "先在 云 Agent 里接入网关, 就能把接入说明直接发给它"
    const val TARGET_GO = "去接入网关"
    // 选了网关账号 (#645, 同协议 connectSendLabel / connectTargetName): 主按钮写明发到哪个产品的账号, 名称默认跟账号名 (群里重名加序号)
    fun sendLabel(product: String): String = "发送到 $product"
    const val QUOTA_UNKNOWN = "这个账号额度读不出, 不算可用; 换一个读得到额度的账号, 或先去云 Agent 里看看"
    const val QUOTA_ERROR = "这个账号额度出错, 可能发不出去或干到一半停下; 换一个账号, 或先去云 Agent 里看看"
    fun quotaWarn(q: ConnectQuota?): String = if (q == null) "" else when {
        q.state == ConnectQuota.State.ERROR -> QUOTA_ERROR // 同协议 connectQuotaWarn: 出错, 读不出 (不当可用, #1795), 偏低时提醒, 只提醒不拦
        q.state == ConnectQuota.State.MISSING || q.state == ConnectQuota.State.EMPTY -> QUOTA_UNKNOWN
        q.state == ConnectQuota.State.OK && q.left != null && q.left <= ConnectQuota.WARN -> if (q.left < 15) "这个账号已用 ${100 - q.left}%, 超过 85% 不算可用, 自动派不会选它; 换一个账号, 或先去云 Agent 里看看" else "这个账号额度只剩 ${q.left}%, 可能干到一半用完; 换一个账号, 或先去云 Agent 里看看" // 15 / 85 同协议 PICK_LEFT_MIN / PICK_USED_MAX (#1929)
        else -> ""
    }
    const val JOINING = "正在接入"
    // #647 同协议 CONNECT_TARGET_UNGROUPED / connectTargetSections / connectTargetPath / CONNECT_LIVE_*
    const val UNGROUPED = "未分组"
    const val MANAGE = "在云 Agent 里打开这个账号"
    // 同协议 (#651): 网关没送到时就地换 IP 再接入
    const val DELIVER_FAIL = "网关没送到"
    const val ROTATE_RETRY = "换一个可用 IP 再接入"
    const val ROTATING = "正在换 IP"
    fun canRotate(err: String?, t: CtxGrantTarget?): Boolean = !t?.accountId.isNullOrEmpty() && err?.startsWith(DELIVER_FAIL) == true
    // 同协议 CONNECT_RETRY / connectRetryOf (#654 盲审): 选了网关账号后失败只留底部一个重试入口, 网关没送到 rotate, 别的 retry
    const val RETRY = "重试接入"
    const val RETRY_ROTATE = "rotate"
    fun retryOf(err: String?, t: CtxGrantTarget?): String? = if (err.isNullOrEmpty() || t == null) null else if (canRotate(err, t)) RETRY_ROTATE else "retry"
    const val LIVE_TITLE = "接入对话"
    const val LIVE_EMPTY = "接入说明已发出, 正在等 Agent 读取并登录"
    const val LIVE_OPEN = "打开完整对话"
    /** 一个网关的候选按插件分组分段: 段的先后照 order, 没分组的一段放最后; 没有任何分组时只有一段, 名字为空。 */
    fun sections(items: List<ConnectTarget>, order: List<String> = emptyList()): List<Pair<String, List<ConnectTarget>>> {
        if (items.none { it.groupName != null }) return listOf("" to items)
        fun rank(n: String) = if (n.isEmpty()) 2_000_000 else order.indexOf(n).let { if (it < 0) 1_000_000 else it }
        return items.map { it.groupName.orEmpty() }.distinct().sortedBy { rank(it) }.map { n -> n.ifEmpty { UNGROUPED } to items.filter { it.groupName.orEmpty() == n } }
    }
    /** 跳到云 Agent 里这个账号, 给了对话就直达那个对话: 段是 [接入, 账号, 会话]。 */
    fun path(t: CtxGrantTarget): List<String> = listOf(t.gateway) + (t.accountId?.let { listOf(it) + listOfNotNull(t.projectId) } ?: emptyList())
    fun targetName(t: ConnectTarget, room: Collection<String>): String = AgentConnect.defaultName(t.label, room)
    const val TARGET_NOTE = "接入说明发到这个账号的新对话, 群里交给它的事也发到那里"
    const val NOTE = "一句话里同时给两份登录: 读本群消息, 也进映射的代码工作区; 开着时两把都不过期, 吊销一次一起收回"
    const val OFFLINE = "工作区现在离线 (hxoad 没连上), 生成会失败; 先启动 hxoad, 或关掉「同时接入工作区」"
    const val DEFAULT = true
    const val USER_NOTE = "接入后在群里 @ 它下指令"
    const val TOPIC_NOTE = "接入后在议题里 @ 它下指令"
    // 同协议 mapping.ts MANUAL_PRODUCTS / MANUAL_PERMS: 只在自己对话里派活, 读群, 发只用来归档每轮回复
    val MANUAL_PRODUCTS = setOf("hark")
    val MANUAL_PERMS = listOf("read", "send")
    private val ERRORS = mapOf(
        502 to "工作区服务 (hxoad) 没连上, 连接令牌没建成, 什么也没留下; 启动 hxoad 后再生成, 或关掉「同时接入工作区」",
        409 to "这里已经没有工作区映射 (可能刚被删), 「同时接入工作区」已收起; 直接生成只接本群, 要接工作区先在项目, 域或群的设置里建一条映射",
    )

    fun manual(p: AgentProduct?): Boolean = p != null && p.wire in MANUAL_PRODUCTS
    fun manualLine(name: String): String = "在 $name 对话里发需求, 它在那里回复"

    /** 已接入的网关折成候选 (同协议 connectTargetsOf): value 是 网关/Agent, target 只带非空字段。 */
    fun targetsOf(list: List<ConnectGateway>): List<ConnectTarget> = list.flatMap { g ->
        g.agents.map { a ->
            ConnectTarget(
                "${g.id}/${a.id}", g.id, g.name, a.name, CtxGrantTarget(g.id, a.id, a.accountId), a.status?.ifEmpty { null }, a.quota?.ifEmpty { null },
                a.accountName?.ifEmpty { null }, a.accountEmail?.ifEmpty { null }, a.groupName?.ifEmpty { null },
            )
        }
    }

    /** 默认选中 (同协议 connectTargetDefault): 只有一个候选就选它, 否则选与名字同名的; 都没有不选。 */
    fun targetDefault(all: List<ConnectTarget>, name: String): String {
        val key = name.trim().lowercase()
        return if (all.size == 1) all[0].value else all.firstOrNull { it.label.trim().lowercase() == key }?.value.orEmpty()
    }

    /** 云端状态词 (同协议 connectTargetStatus): working 工作中, unread 有未读, 没给就是空闲。 */
    fun targetStatusLabel(status: String?): String = when (status) {
        "working", "busy" -> "工作中"
        "unread" -> "有未读"
        else -> "空闲"
    }

    fun targetLabel(t: ConnectTarget): String = t.label + targetStatusLabel(t.status).let { if (it.isEmpty()) "" else " · $it" } + (t.quota?.let { " · $it" } ?: "")

    /** 只有用户触发的云 Agent 经映射接工作区。 */
    fun offers(k: AgentKind, ws: ConnectWorkspace): Boolean = k == AgentKind.CLOUD_USER && ws != ConnectWorkspace.NONE

    /** 只在自己对话里派活的产品 (Hark): 说明画成名称上方的提示条 (同协议 connectNoteIsLimit, #630)。 */
    fun noteIsLimit(k: AgentKind, p: AgentProduct?): Boolean = k == AgentKind.CLOUD_USER && manual(p)

    /** 同协议 connectNoteOf: 选中产品后紧跟的一句 (名称上方): Hark 写在 Hark 对话里发需求, 选了账号改为接入说明发到新对话; 其他用户触发与本地 Agent 写在群里 @ 它 (没有任务框, #779)。 */
    // topic: 范围选了本议题 (#844), 写在议题里 @ 它
    fun noteOf(k: AgentKind, p: AgentProduct?, picked: Boolean = false, topic: Boolean = false): String = when {
        k == AgentKind.CLOUD_POLL -> if (picked) ConnectRoutes.TARGET_POLL_NOTE else ""
        k == AgentKind.LOCAL -> if (topic) TOPIC_NOTE else USER_NOTE
        manual(p) -> if (picked) TARGET_NOTE else manualLine(AgentConnect.baseName(k, p))
        else -> if (topic) TOPIC_NOTE else USER_NOTE
    }

    /** 接工作区时颁发失败的就地说明 (502 / 409); 别的状态照服务端原话。 */
    // 同协议 workspaceIssueError (#649): 502 只认 hxoa 插件自己的, 别的照服务端原话; 带上原因
    fun issueError(status: Int, apiCode: String? = null, detail: String? = null): String? {
        if (status == 502 && apiCode != null && apiCode != "hxoa") return null
        val hint = ERRORS[status] ?: return null
        return if (status == 502 && !detail.isNullOrEmpty()) "$hint。原因: $detail" else hint
    }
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

/** 账号额度徽标 (#653, 切点 ui.connect.quota, 同协议 cloudQuotaChip): 云 Agent 插件与接入窗口同一算法; left 是最紧那项还剩多少 (%), tone 是 kit 语气的 key。 */
data class ConnectQuota(val state: State, val left: Int? = null, val error: String? = null) {
    enum class State { LOADING, MISSING, ERROR, EMPTY, OK }

    val text: String get() = when (state) {
        State.LOADING -> "读额度"
        State.MISSING -> "额度取不到"
        State.ERROR -> "额度出错"
        State.EMPTY -> "无额度数据"
        State.OK -> "剩 $left%"
    }
    val tone: String get() = when {
        state == State.ERROR -> "danger"
        state != State.OK || left == null -> "muted"
        left <= CRIT -> "danger"
        left <= WARN -> "warning"
        else -> "success"
    }

    companion object {
        const val WARN = 30
        const val CRIT = 10
        private const val FULL = 100.0
        val LOADING = ConnectQuota(State.LOADING)
        val MISSING = ConnectQuota(State.MISSING)

        /** used: 每项已用的百分比 (0 到 100); 云端回错优先。 */
        fun of(error: String?, used: List<Double>): ConnectQuota = when {
            error != null -> ConnectQuota(State.ERROR, error = error)
            used.isEmpty() -> ConnectQuota(State.EMPTY)
            else -> ConnectQuota(State.OK, kotlin.math.round(used.minOf { FULL - it.coerceIn(0.0, FULL) }).toInt())
        }
    }
}

/** 接入进度要的授权字段 (#653, App 从 CtxGrant 取): 颁发, 送达, 打开接入链接, 首次调用与最近在用的时间。 */
data class ConnectGrantState(val id: String, val created: Long, val target: CtxGrantTarget?, val delivered: Long? = null, val opened: Long? = null, val joined: Long? = null, val used: Long? = null)

/** 接入进度的一步 (#653, 同协议 ConnectStep): state 是 done / active / failed / pending / revoked (颁发后被收回), at 是完成时间 (毫秒), basis 是判断依据。 */
data class ConnectStep(val id: String, val title: String, val state: String, val at: Long?, val basis: String)

/** 接入进度 (#653, 切点 ui.connect.progress, 同协议 connectProgress / connectProgressLine): 五步, 第一步没完成的进行中, 失败停在那一步; 单测逐字核对。 */
object ConnectProgress {
    const val TITLE = "接入进度"
    val STEPS = listOf("issued" to "颁发令牌", "delivered" to "经网关送达接入说明", "replied" to "Agent 回复 / 处理", "opened" to "Agent 打开接入链接", "listening" to "登录并在听")
    val STATE_TEXT = mapOf("done" to "完成", "active" to "进行中", "failed" to "失败", "pending" to "等待", "revoked" to "已收回")
    // 账号条上的一句状态, 与进度同源 (同协议 CONNECT_PROGRESS_STATUS)
    const val STATUS_FAILED = "接入失败"
    const val STATUS_DONE = "已接入"
    const val STATUS_ACTIVE = "接入中"
    private val BUSY = setOf("working", "busy")
    private const val MS = 1000
    private const val MIN = 60
    private const val HOUR = 3600

    private class Raw(val ok: Boolean, val basis: String, val at: Long? = null, val fail: Boolean = false, val revoked: Boolean = false)

    fun steps(grant: ConnectGrantState?, issuing: Boolean = false, err: String? = null, replies: List<Long> = emptyList(), status: String? = null, joinedAt: Long? = null): List<ConnectStep> {
        val t = grant?.target
        val sentAt = grant?.let { it.delivered ?: it.created }
        val reply = sentAt?.let { s -> replies.filter { it >= s }.minOrNull() }
        val joined = grant?.joined ?: joinedAt
        val raw = mapOf(
            "issued" to when {
                grant != null -> Raw(true, "授权 ${grant.id}", grant.created)
                err != null -> Raw(true, "服务端颁发后因送达失败已收回", revoked = true)
                else -> Raw(false, if (issuing) "正在颁发外接令牌" else "还没颁发")
            },
            "delivered" to when {
                grant != null && t?.projectId != null -> Raw(true, "账号 ${t.accountId ?: t.agentId} · 对话 ${t.projectId}", sentAt)
                err != null -> Raw(false, err, fail = true)
                else -> Raw(false, "等服务端经网关把接入说明发到所选账号的新对话")
            },
            "replied" to when {
                reply != null -> Raw(true, "接入对话里出现 Agent 的新消息", reply)
                status in BUSY -> Raw(true, "账号状态 工作中")
                else -> Raw(false, "等接入对话里出现 Agent 的消息, 或账号变成工作中")
            },
            "opened" to (grant?.opened?.let { Raw(true, "服务端记录接入链接被读取", it) } ?: Raw(false, "等 Agent 读取接入链接 (服务端会记下第一次读取)")),
            "listening" to (joined?.let { Raw(true, if (grant?.used != null) "令牌首次调用 (agent_joined), 最近一次在用" else "令牌首次调用 (agent_joined)", it) } ?: Raw(false, "等 Agent 用令牌登录并开始收消息")),
        )
        var open = true
        return STEPS.map { (id, title) ->
            val r = raw.getValue(id)
            val state = when {
                r.revoked -> "revoked"
                r.ok -> "done"
                !open -> "pending"
                r.fail -> "failed"
                else -> "active"
            }
            if (!r.ok) open = false
            ConnectStep(id, title, state, r.at, r.basis)
        }
    }

    /** 同协议 connectProgressStatus: 有一步失败是接入失败, 全部完成是已接入, 否则接入中。 */
    fun status(steps: List<ConnectStep>): String = when {
        steps.any { it.state == "failed" } -> STATUS_FAILED
        steps.all { it.state == "done" } -> STATUS_DONE
        else -> STATUS_ACTIVE
    }

    fun line(steps: List<ConnectStep>, now: Long, since: Long? = null): String {
        steps.firstOrNull { it.state == "failed" }?.let { return "${it.title}失败" }
        val active = steps.firstOrNull { it.state == "active" } ?: return "已接入"
        val prev = steps.lastOrNull { it.state == "done" && it.at != null }?.at ?: since
        return if (prev == null) "正在等: ${active.title}" else "正在等: ${active.title} · 已等 ${wait(now - prev)}"
    }

    private fun wait(ms: Long): String {
        val s = maxOf(0L, Math.round(ms.toDouble() / MS))
        return when {
            s < MIN -> "$s 秒"
            s < HOUR -> "${s / MIN} 分 ${s % MIN} 秒"
            else -> "${s / HOUR} 小时 ${(s % HOUR) / MIN} 分"
        }
    }
}
