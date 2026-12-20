package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 工作区映射 (#612 P6), 照协议 mapping.ts 移植: 群 > 域 > 项目, 状态词与会话词同 hxoa 本机面板; 单测 WorkspaceTest 逐字核对协议
enum class MappingLevel(val wire: String, val label: String) {
    ROOM("room", "群"),
    DOMAIN("domain", "域"),
    PROJECT("project", "项目");

    companion object {
        fun of(wire: String?): MappingLevel? = entries.firstOrNull { it.wire == wire }
    }
}

data class WsCkpt(val phase: String, val decision: String, val result: String?, val at: String)

/** 群信息 "工作区" 段的一个 Agent; grant 为空 = 不是经映射接入的, 照样列出, 只能吊销。 */
data class MappedAgent(
    val tok: String,
    val name: String,
    val state: String,
    val grant: String? = null,
    val planStep: Int? = null,
    val planTotal: Int? = null,
    val ckpt: WsCkpt? = null,
    val branch: String? = null,
    val last: Long? = null,
    val online: Boolean? = null,
    val session: String? = null,
    val gen: Int? = null,
    // 产品 (如 hark); 服务端还没下发, 有了就认, 没有时 App 用自己颁发的令牌或名字补
    val product: String? = null,
    // 所在的绑定 (#700): 接入与工作区, 多个绑定时按它分组
    val conn: String? = null,
    val ws: String? = null,
)

/** 一个绑定此刻在不在线 (#700, 同协议 WsBindStatus); name / host / note 同 WsBind。 */
data class WsBindStatus(val conn: String, val ws: String, val name: String? = null, val host: String? = null, val note: String? = null, val online: Boolean = false)

/** 群信息 "工作区" 段的一组: 一个绑定与连在它上面的 Agent (同协议 WsBindGroup)。 */
data class WsBindGroup(val bind: WsBindStatus, val agents: List<MappedAgent>)

data class MappingStatus(val online: Boolean, val checkedAt: Long, val agents: List<MappedAgent>, val binds: List<WsBindStatus> = emptyList())

/** 一层绑的一个工作区 (#700): name / host (接入名) / path 是服务端绑定时记的快照, 旧映射没有; note 是绑定时写的一句用途。 */
data class WsBind(val conn: String, val ws: String, val note: String? = null, val name: String? = null, val host: String? = null, val path: String? = null)

/** scope: 项目与域是自己的 id (j: / d:), 群是频道名; conn / ws 是第一个绑定, binds 是全部 (旧服务端没有时就是这一个)。 */
data class WsMapping(val id: String, val level: MappingLevel, val scope: String, val conn: String, val ws: String, val owner: String, val created: Long, val binds: List<WsBind> = listOf(WsBind(conn, ws)))

/** GET 群的工作区; wsName 与 ownerGone 是服务端后加的可选字段 (P5), 没给时按缺省画。 */
data class ChatWorkspace(val mapping: WsMapping?, val level: MappingLevel? = null, val status: MappingStatus? = null, val wsName: String? = null, val ownerGone: Boolean = false)

/** GET 范围的映射: mapping 是这一层自己的, effective 是按继承生效的。 */
data class MappingRead(val mapping: WsMapping?, val effective: WsMapping?, val level: MappingLevel?)

data class ManualPaste(val line: String, val text: String)

/** 重置会话的回应: gen 是新一轮, manual 只有 Hark 这类手动产品有。 */
data class SessionReset(val gen: Int, val manual: ManualPaste?)

object Workspace {
    const val TITLE = "工作区"
    const val MAPPING_TITLE = "工作区映射"
    const val NONE = "未设置"
    const val ONLINE = "在线"
    const val OFFLINE = "离线"
    const val OWNER_GONE = "建映射的人已不在本项目"
    const val UNKNOWN = "未知"
    const val EMPTY = "还没有 Agent 连着这个工作区"
    const val EMPTY_SUB = "在群成员的 + 接入云 Agent"
    const val GROUP_EMPTY = "还没有 Agent"
    const val PENDING_TAG = "代码权限待收回"
    const val STALE = "离线前"
    const val READ_FAIL = "工作区状态没取到"
    const val RESET = "重置会话"
    const val RESET_ACTION = "重置"
    const val RESET_NOTE = "会新开一个对话并重发初始化提示, 旧对话保留, 之后的需求只发到新对话"
    const val NEW_ROUND = "新一轮, 还没有计划"
    const val DOMAIN_OVERRIDE = "工作区单独设置"

    /** 域 ⋯ 菜单里的映射项写当前值, 菜单窄, 写短: "工作区: 单独设置" / "工作区: 继承项目"。 */
    fun domainMenu(own: Boolean) = "$TITLE: ${if (own) "单独设置" else "继承项目"}"
    const val REVOKE = "吊销"
    const val REVOKE_LINKED = "工作区令牌与外接令牌一起作废, 它马上读不到群, 也调不了 hxoa。不能恢复。"
    const val REVOKE_TOKEN = "工作区令牌作废, 之后它调 hxoa 得 401。不能恢复。"
    const val NO_CONN = "你还没有 hxoa 接入。先在 资源 → hxoa 接一台, 再回来选工作区"
    const val NO_WORKERS = "没开 workers"
    const val SHORT_ID = 8
    const val PICK_LABEL = "选你自己的 hxoa 接入与其中一个工作区"
    const val PICK_CONN = "hxoa 接入"
    const val PICK_CONN_NONE = "选一台"
    const val PICK_WS_NONE = "选一个"
    const val CONN_LEGACY = "旧版, 不能映射"
    const val SAVE = "保存"
    // 一层可绑多个工作区 (#700, 同协议 MAPPING_BINDS_MAX / WS_BIND_NOTE_MAX)
    const val BINDS_MAX = 8
    const val NOTE_MAX = 60
    const val BIND_ADD = "添加工作区"
    const val BIND_ADD_FOLD = "收起"
    const val CANCEL = "取消"
    const val BIND_NOTE = "用途 (可选)"
    const val BIND_NOTE_HINT = "一句话, Agent 挑工作区时看"
    const val BIND_NOTE_PLACEHOLDER = "如: 主仓 / 跨仓规则"
    const val BIND_EMPTY = "还没有工作区"
    const val BIND_REMOVE = "移除"
    const val BINDS_FULL = "最多 $BINDS_MAX 个工作区"
    const val BINDS_LABEL = "已绑定的工作区"
    const val BINDS_PICK = "Agent 看得到全部工作区, 按任务自己挑"
    const val DROP_ACTION = "删除"
    const val NOTE_PENDING = "用途还没加进列表: 先选工作区, 或点 收起 不要它"

    /** 删除按钮与确认框按层写 (同 Web): "删除项目映射" / "删除本域映射" / "删除本群映射"。 */
    fun drop(level: MappingLevel): String = "$DROP_ACTION" + when (level) {
        MappingLevel.PROJECT -> "项目"
        MappingLevel.DOMAIN -> "本域"
        MappingLevel.ROOM -> "本群"
    } + "映射"

    /** 只在自己对话里派活的产品 (协议 MANUAL_PRODUCTS): 不在群里领单。 */
    val MANUAL_PRODUCTS = setOf("hark")

    val STATE_LABEL = linkedMapOf("working" to "在做", "waiting" to "等待", "idle" to "空闲", "ended" to "已结束")
    val SESSION_LABEL = linkedMapOf("ready" to "已初始化", "pending" to "待初始化", "stale" to "待补说明")
    val MANUAL_LINE = linkedMapOf("init" to "在同一个对话里发这段", "reset" to "新开一个对话, 发这段初始化提示", "reuse" to "在原对话里发这句")

    fun stateLabel(s: String): String = STATE_LABEL[s] ?: s

    fun sessionLabel(s: String?): String? = s?.let { SESSION_LABEL[it] ?: it }

    fun shortId(id: String): String = id.take(SHORT_ID)

    /** 别人看不到真名时的工作区名: "工作区 0a1b2c3d", 不单出一串字符。 */
    fun fallbackName(id: String): String = "$TITLE ${shortId(id)}"

    /** 绑定列表里的一行标题: 工作区名 · 接入名。 */
    fun bindTitle(b: WsBind): String = listOfNotNull(b.name ?: fallbackName(b.ws), b.host).joinToString(" · ")

    /** 分组头: 工作区名 · 接入名 (同 Web bindTitle)。 */
    fun bindTitle(b: WsBindStatus): String = bindTitle(WsBind(b.conn, b.ws, name = b.name, host = b.host))

    /** 分组头的次行: 用途, 没有 Agent 时说一句。 */
    fun groupSub(g: WsBindGroup): String = listOfNotNull(g.bind.note, if (g.agents.isEmpty()) GROUP_EMPTY else null).joinToString(" · ")

    /**
     * 按绑定分组 (#700, 照协议 bindGroups): 状态没带 binds (旧服务端) 时按映射的绑定, 都算 status.online;
     * Agent 按所在的接入与工作区归组, 认不出的归第一组。
     */
    fun groups(w: ChatWorkspace): List<WsBindGroup> {
        val m = w.mapping ?: return emptyList()
        val st = w.status
        val heads = st?.binds?.takeIf { it.isNotEmpty() } ?: m.binds.mapIndexed { i, b ->
            WsBindStatus(b.conn, b.ws, (if (i == 0) w.wsName else null) ?: b.name, b.host, b.note, st?.online == true)
        }
        val agents = st?.agents.orEmpty()
        fun at(a: MappedAgent) = heads.indexOfFirst { it.conn == a.conn && it.ws == a.ws }.coerceAtLeast(0)
        return heads.mapIndexed { i, h -> WsBindGroup(h, agents.filter { at(it) == i }) }
    }

    /** 头部汇总里离线的个数 (#700): 整体离线算全部, 一个绑定时只看整体, 多个时数各自的 (同 Web onlineState)。 */
    fun offlineCount(groups: List<WsBindGroup>, online: Boolean): Int {
        val total = maxOf(groups.size, 1)
        return if (!online) total else if (total > 1) groups.count { !it.bind.online } else 0
    }

    /** 头部汇总一词: 全在线 "在线", 全离线 "离线", 部分离线 "1 个离线"; 一个在线不盖住别的。 */
    fun healthLabel(off: Int, total: Int): String = when {
        off <= 0 -> ONLINE
        off >= maxOf(total, 1) -> OFFLINE
        else -> "$off 个$OFFLINE"
    }

    /** 行上的当前值: 一个写名字, 多个写个数 (同 Web bindsLabel)。 */
    fun bindsLabel(m: WsMapping): String? = if (m.binds.size > 1) "${m.binds.size} 个$TITLE" else m.binds.firstOrNull()?.name

    /**
     * 设置里 "工作区映射" 行的当前值 (同 Web mappingLine): 本层一个写名字, 多个写 "已映射 N 个工作区";
     * 继承来的写 "继承自项目 X", 上层多个时再加 " · N 个"; 都没有 "未设置"。wsName 是一个绑定没有名字快照时读到的真名。
     */
    fun entryValue(read: MappingRead, wsName: String?, place: (MappingLevel) -> String?): String {
        read.mapping?.let { m -> return if (m.binds.size > 1) "已映射 ${m.binds.size} 个$TITLE" else m.binds.firstOrNull()?.name ?: wsName ?: fallbackName(m.ws) }
        val e = read.effective ?: return NONE
        val level = read.level ?: e.level
        return inherit(level, place(level)) + if (e.binds.size > 1) " · ${e.binds.size} 个" else ""
    }

    /** 同协议 manualDispatchLine: Hark 行的标注。 */
    fun manualLine(productName: String) = "在 $productName 对话里发需求, 它在那里回复"

    /** 产品认不出时按名字认 (名字默认就是产品名)。 */
    fun isManual(a: MappedAgent): Boolean = (a.product ?: a.name).lowercase() in MANUAL_PRODUCTS

    fun resetTitle(name: String) = "重置 $name 的会话?"

    /** 重置确认的后果: 网关接入的 AIOA 自己新开对话; Hark 这类手动产品要主人自己在它那边新开。 */
    fun resetNote(a: MappedAgent): String =
        if (isManual(a)) "第几轮加一; 你需要在 ${a.name} 里新开一个对话并发初始化提示, 旧对话保留。" else RESET_NOTE

    /** hxoad 离线时重置停用的原因, 用接入名说是哪台。 */
    fun resetOff(conn: String?) = "${conn ?: "hxoa"} 离线, 恢复后才能重置会话"

    /** 吊销时 hxoad 离线: 标签已写 "代码权限待收回", 次行只说为什么与什么时候 (不重复状态)。 */
    fun pendingSub(conn: String?) = "${conn ?: "hxoa"} 离线, 恢复在线后自动收回"

    /** 建映射的人走了: 按映射所在的层说去哪删或重建。 */
    fun ownerGoneSub(level: MappingLevel): String = "状态读不到了; " + when (level) {
        MappingLevel.PROJECT -> "项目管理员在 项目设置 → 工作区映射 里删掉或重建"
        MappingLevel.DOMAIN -> "项目管理员在 项目设置 → 域 ⋯ → 工作区映射 里删掉或重建"
        MappingLevel.ROOM -> "群管理员在 群管理 → 工作区映射 里删掉或重建"
    }

    /** 映射弹层的标题带层级: "工作区映射 · 项目 HX-AIOA" / "· 域 前端" / "· 本群"。 */
    fun sheetTitle(level: MappingLevel, name: String?): String = "$MAPPING_TITLE · " + when (level) {
        MappingLevel.ROOM -> "本群"
        else -> level.label + (name?.let { " $it" } ?: "")
    }

    /** 弹层首行: 这一层没有自己的映射但继承了上层时, "现在继承自项目 HX-AIOA"。 */
    fun inheritNote(level: MappingLevel, place: String?): String = "现在继承自${level.label}" + (place?.let { " $it" } ?: "")

    /** 删除本层映射的后果按层写: 项目是最上层, 删了下面没单独设置的都没有工作区; 域与群改为继承上一层 (parent 如 "项目 HX-AIOA")。 */
    fun dropNote(level: MappingLevel, parent: String?): String = when (level) {
        MappingLevel.PROJECT -> "项目内没有单独设置的域与群将不再显示工作区; 已接入的 Agent 不受影响。"
        else -> "${if (level == MappingLevel.ROOM) "本群" else "本域"}改为继承${parent?.let { " $it" } ?: "上一层"}; 已接入的 Agent 不受影响。"
    }

    fun revokeTitle(name: String) = "吊销 $name?"

    /** 继承来源: 本群的写 "本群覆盖", 上一层的写 "继承自项目 X" / "继承自域 Y"。 */
    fun inherit(level: MappingLevel, place: String?): String =
        if (level == MappingLevel.ROOM) "本群覆盖" else "继承自${level.label}" + (place?.let { " $it" } ?: "")

    /** 进度一行: 第几步, 最近检查点 (同协议 ckptHuman 翻成人话, 只有状态词的 start 不写); 都没有时 null。 */
    fun progressLine(a: MappedAgent): String? = listOfNotNull(
        a.planTotal?.takeIf { it > 0 }?.let { "第 ${minOf(a.planStep ?: 0, it)}/$it 步" },
        a.ckpt?.let { c -> ProgressCards.ckptHuman(c.phase, c.decision)?.let { (l, t) -> "$l: $t" } },
    ).joinToString(" · ").ifEmpty { null }

    /** 分支一行: 分支 + 会话第几轮; 经映射接入的 (有 grant) 都写第几轮, 没派过活算第 1 轮。 */
    fun branchLine(a: MappedAgent): String? = listOfNotNull(
        a.branch?.takeIf { it.isNotEmpty() },
        if (a.grant != null) "第 ${a.gen?.takeIf { it > 0 } ?: 1} 轮" else null,
    ).joinToString(" · ").ifEmpty { null }

    /** 行的次行, 每段一行不省略: Hark 标注, 离线前的状态, 进度, 分支与第几轮。 */
    fun agentLines(a: MappedAgent, stale: Boolean, now: Long): List<String> = listOfNotNull(
        if (isManual(a)) manualLine(a.name) else null,
        if (stale) staleLine(a, now) else null,
        // 重置后新一轮还没初始化: 活动里的计划是上一件活的, 不挂在新一轮上
        if (a.session == "pending" && (a.gen ?: 0) > 1) NEW_ROUND else progressLine(a),
        branchLine(a),
    )

    /** 工作区离线时的状态 (states.md "过期"): "离线前: 在做 · 2 分钟前"。 */
    fun staleLine(a: MappedAgent, now: Long): String = "$STALE: " + listOf(stateLabel(a.state), ago(a.last, now)).filter { it.isNotEmpty() }.joinToString(" · ")

    /** 一行只出一个状态: 会话要处理 (待初始化 / 待补说明) 时写会话, 否则写 Agent 状态; 返回 (文字, 是否要人处理)。 */
    fun chip(a: MappedAgent): Pair<String, Boolean> =
        if (a.session != null && a.session != "ready") (sessionLabel(a.session) ?: a.session) to true else stateLabel(a.state) to false

    /** 多久前: 1 分钟内 "刚刚", 之后分钟 / 小时 / 天。 */
    fun ago(at: Long?, now: Long): String {
        if (at == null || at <= 0) return ""
        val m = (now - at).coerceAtLeast(0) / 60_000
        return when {
            m < 1 -> "刚刚"
            m < 60 -> "$m 分钟前"
            m < 60 * 24 -> "${m / 60} 小时前"
            else -> "${m / (60 * 24)} 天前"
        }
    }

    /** 地址里的 {scope}: 项目与域用自己的 id, 群加 r: 前缀。 */
    fun scopeKey(level: MappingLevel, id: String): String = if (level == MappingLevel.ROOM) "r:$id" else id
}

/** 工作区接口的解码 (与 protocol/src/v1/mapping.ts 同形); 缺必需字段的 Agent 丢掉, 不认识的状态原样留着。 */
object WorkspaceDecode {
    private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) optString(k).ifEmpty { null } else null
    private fun JSONObject.num(k: String): Long? = if (has(k) && !isNull(k)) optLong(k) else null
    private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }

    fun mapping(o: JSONObject?): WsMapping? {
        o ?: return null
        val s = o.optJSONObject("scope") ?: return null
        val level = MappingLevel.of(s.str("kind")) ?: return null
        val scope = (if (level == MappingLevel.ROOM) s.str("channel") else s.str("id")) ?: return null
        val id = o.str("id") ?: return null
        val conn = o.str("conn") ?: return null
        val ws = o.str("ws") ?: return null
        val binds = objects(o.optJSONArray("binds")).mapNotNull { b ->
            val c = b.str("conn") ?: return@mapNotNull null
            WsBind(c, b.str("ws") ?: return@mapNotNull null, b.str("note"), b.str("name"), b.str("host"), b.str("path"))
        }.ifEmpty { listOf(WsBind(conn, ws)) }
        return WsMapping(id, level, scope, conn, ws, o.str("owner") ?: return null, o.optLong("created"), binds)
    }

    fun agent(o: JSONObject): MappedAgent? {
        val tok = o.str("tok") ?: return null
        val name = o.str("name") ?: return null
        val c = o.optJSONObject("ckpt")
        return MappedAgent(
            tok, name, o.str("state") ?: "idle", o.str("grant"),
            o.num("planStep")?.toInt(), o.num("planTotal")?.toInt(),
            c?.let { WsCkpt(it.optString("phase"), it.optString("decision"), it.str("result"), it.optString("at")) },
            o.str("branch"), o.num("last"), if (o.has("online") && !o.isNull("online")) o.optBoolean("online") else null,
            o.str("session"), o.num("gen")?.toInt(), o.str("product"), o.str("conn"), o.str("ws"),
        )
    }

    private fun bindStatus(b: JSONObject): WsBindStatus? {
        val c = b.str("conn") ?: return null
        return WsBindStatus(c, b.str("ws") ?: return null, b.str("name"), b.str("host"), b.str("note"), b.optBoolean("online"))
    }

    fun status(o: JSONObject?): MappingStatus? =
        o?.let { MappingStatus(it.optBoolean("online"), it.optLong("checkedAt"), objects(it.optJSONArray("agents")).mapNotNull(::agent), objects(it.optJSONArray("binds")).mapNotNull(::bindStatus)) }

    /** wsName / ownerGone 可能在顶层也可能在 status 里, 两处都认。 */
    fun chat(o: JSONObject): ChatWorkspace {
        val m = mapping(o.optJSONObject("mapping")) ?: return ChatWorkspace(null)
        val st = o.optJSONObject("status")
        return ChatWorkspace(
            m, MappingLevel.of(o.str("level")) ?: m.level, status(st),
            o.str("wsName") ?: st?.str("wsName"),
            o.optBoolean("ownerGone") || st?.optBoolean("ownerGone") == true,
        )
    }

    fun read(o: JSONObject): MappingRead {
        val e = o.optJSONObject("effective")
        val em = mapping(e?.optJSONObject("mapping"))
        return MappingRead(mapping(o.optJSONObject("mapping")), em, em?.let { MappingLevel.of(e?.str("level")) ?: it.level })
    }

    fun reset(o: JSONObject): SessionReset {
        val m = o.optJSONObject("manual")
        val manual = m?.let { p -> p.str("text")?.let { ManualPaste(p.str("line") ?: Workspace.MANUAL_LINE.getValue("reset"), it) } }
        return SessionReset(o.optJSONObject("session")?.optInt("gen") ?: 0, manual)
    }

    fun revokePending(o: JSONObject): Boolean = o.optBoolean("pending")
}
