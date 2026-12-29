package com.hengxin.aioa.proto

/** 群里 @ 候选的种类; 分组顺序即声明顺序。Agent: 认不出种类的外接机器人, 单独一组, 不冒充本地 (#586)。 */
enum class MentionKind { All, Cloud, Local, Agent, Member }

// 三种 Agent (#534), 照 protocol/src/v1/agent-kinds.ts 的 AGENT_KINDS 一张表移植; 改说法或加种类只动这里, 单测逐字核对协议
// mention: 这一边的机器人在 @ 选择里进哪一组
enum class AgentFamily(val wire: String, val label: String, val line: String, val mention: MentionKind) {
    LOCAL("local", AgentKinds.LOCAL, "你电脑上的 Claude Code, Codex 等", MentionKind.Local),
    CLOUD("cloud", AgentKinds.CLOUD, "云端容器里的个人助理, 发消息指挥它", MentionKind.Cloud),
}

enum class CloudMode(val wire: String, val tab: String) {
    USER("user", "用户触发"),
    POLL("poll", "定时巡群"),
}

/**
 * token: 拿外接令牌 (hxc_), 否则拿群密钥 (hxk_); perms 是这种 Agent 的权限上限 (CtxPerm 的 wire);
 * workspace: 能经映射接工作区 (同协议 AGENT_KIND_CAPS, #1144): 页面与接入表读这些字段, 不按种类名写分支。
 */
enum class AgentKind(val wire: String, val family: AgentFamily, val mode: CloudMode?, val line: String, val token: Boolean, val perms: List<String>, val workspace: Boolean) {
    LOCAL("local", AgentFamily.LOCAL, null, "被 @ 时干活, 用你电脑上的命令行", true, listOf("read", "listen", "send", "dispatch", "register", "provision", "skills"), false),
    CLOUD_USER("cloud-user", AgentFamily.CLOUD, CloudMode.USER, "被 @ 才干活, 范围内的群都能用", true, listOf("read", "listen", "send", "dispatch", "register", "provision", "skills"), true),
    CLOUD_POLL("cloud-poll", AgentFamily.CLOUD, CloudMode.POLL, "长期定时看群, 自己接活处理", false, listOf("read", "send"), false);

    /** 拿群密钥 (定时巡群, 同协议 keyKind): 接入走 /chat/agents, 有推送 / 全量两种接法, 接入后有任务框。 */
    val key: Boolean get() = !token

    /** 接网关账号, 群里交给它的事转到那个账号的对话 (同协议 AGENT_KINDS 的 bridged, #1167): 管理里才有 接的账号 / 归档 / 信息流。 */
    val bridged: Boolean get() = mode == CloudMode.USER

    /** "本地 Agent" / "云 Agent · 用户触发" (同协议 kindTitle)。 */
    val title: String get() = mode?.let { "${family.label} · ${it.tab}" } ?: family.label

    companion object {
        fun of(wire: String?): AgentKind? = entries.firstOrNull { it.wire == wire }
        fun cloud(m: CloudMode): AgentKind = of(AgentFamily.CLOUD, m)
        /** 哪一边 + 云端模式 -> 种类 (同协议 kindOfFamily): 本地不看模式。 */
        fun of(f: AgentFamily, m: CloudMode): AgentKind = entries.first { it.family == f && (it.mode ?: m) == m }
    }
}

/** 接入窗口里 "你用的是哪个" 的一项 (协议 AgentProduct): 本地 Agent 是 CtxProduct, 云 Agent 是 CloudProduct (#571)。 */
interface AgentProduct {
    val wire: String
    val title: String
}

/** 本地 Agent 接的哪个产品 (协议 CtxProduct): 接入窗口里主人点选 (#571), 网页指引按它出写法; 顺序与名字照协议 CTX_PRODUCT_TITLE。 */
enum class CtxProduct(override val wire: String, override val title: String) : AgentProduct {
    CLAUDE("claude", "Claude Code"),
    CODEX("codex", "Codex"),
    GEMINI("gemini", "Gemini CLI"),
    ANTIGRAVITY("antigravity", "Antigravity CLI"),
    COPILOT("copilot", "Copilot CLI"),
    GROK("grok", "Grok Build (原 Cursor CLI)"),
    OPENCODE("opencode", "OpenCode"),
    PI("pi", "Pi"),
    OPENCLAW("openclaw", "OpenClaw"),
    QWEN("qwen", "Qwen Code"),
    KIMI("kimi", "Kimi Code"),
    DSH("dsh", "DSH"),
    MISTRAL("mistral", "Mistral Vibe"),
    OMP("omp", "OMP"),
    KIRO("kiro", "Kiro CLI"),
    AMP("amp", "Amp"),
    DROID("droid", "Factory Droid"),
    WARP("warp", "Warp"),
    JUNIE("junie", "Junie CLI"),
    MUSE("muse", "Muse Code"),
    DEVIN("devin", "Devin CLI"),
    GOOSE("goose", "Goose"),
    CRUSH("crush", "Crush"),
    AIDER("aider", "Aider"),
    CLINE("cline", "Cline CLI"),
    KILO("kilo", "Kilo CLI"),
    HERMES("hermes", "Hermes Agent"),
    AUGGIE("auggie", "Auggie"),
    OPENHANDS("openhands", "OpenHands"),
    IFLOW("iflow", "iFlow CLI"),
    CODEBUDDY("codebuddy", "CodeBuddy Code"),
    QODER("qoder", "Qoder CLI"),
    TRAE("trae", "TRAE Agent"),
    OTHER("other", "其他本地 Agent");

    companion object {
        val DEFAULT = OTHER
    }
}

/** 云 Agent 是哪个产品 (协议 CloudProduct): 接入窗口里主人点选 (#571), 网页指引写上产品名; 顺序与名字照协议 CLOUD_PRODUCT_TITLE。 */
enum class CloudProduct(override val wire: String, override val title: String) : AgentProduct {
    HARK("hark", "Hark"),
    MANUS("manus", "Manus"),
    CHATGPT("chatgpt", "ChatGPT"),
    CLAUDE("claude", "Claude"),
    GEMINI("gemini", "Gemini"),
    DEVIN("devin", "Devin"),
    GENSPARK("genspark", "Genspark"),
    COZE("coze", "扣子"),
    OPENCLAW("openclaw", "OpenClaw"),
    KIMI("kimi", "Kimi"),
    MINIMAX("minimax", "MiniMax Agent"),
    GROK("grok", "Grok Bot"),
    MUSE("muse", "Meta Muse"),
    PERPLEXITY("perplexity", "Perplexity Computer"),
    HERMES("hermes", "Hermes Agent"),
    OTHER("other", "其他云 Agent"),
}

/** 这一类 Agent 的全部产品 (协议 FAMILY_PRODUCTS): 分类推导与旧记录靠它, 不删 id。 */
val AgentFamily.products: List<AgentProduct> get() = when (this) {
    AgentFamily.LOCAL -> CtxProduct.entries
    AgentFamily.CLOUD -> CloudProduct.entries
}

/**
 * 接入弹窗与头像单独展示的产品 (#589): 实例设置 connectFeatured, 服务端随本群在读下发; 回应里缺这个字段时按协议默认 DEFAULT (#603)。
 * 两边是产品 id; 认不出的 id 与 other 跳过。
 */
/** 接入 Agent 的头像 (#711, 同协议 AgentFace): 服务端经切点 agent.face 解析好随本群在读下发, 两端只画; avatar 是设的图 id, seed 是它生成的二次元头像种子 (#757, 有它不画品牌), product 是单独展示的产品, 都空画兜底;
 * shown 是头像统一 (#2123) 后服务端经 avatar.resolve 算好的那张 (自己设的 > 跟网关账号 > 默认包), 有就只画它, 老服务端没有这个字段时为 null 照旧画 avatar / seed。 */
data class AgentFace(val avatar: String? = null, val product: String? = null, val seed: String? = null, val shown: AvatarShown? = null)

data class AgentFeatured(val local: List<String>, val cloud: List<String>) {
    fun wires(f: AgentFamily): List<String> = when (f) {
        AgentFamily.LOCAL -> local
        AgentFamily.CLOUD -> cloud
    }
    fun of(f: AgentFamily): List<AgentProduct> = f.products.featured(wires(f))

    companion object {
        /** 协议 FEATURED_PRODUCTS, AgentConnectTest 逐字核对。 */
        val DEFAULT = AgentFeatured(listOf("claude", "codex", "antigravity", "opencode", "pi", "dsh", "omp"), listOf("hark", "grok", "muse"))
    }
}

/** 兜底的 其他按 wire 认 (同协议 OTHER_PRODUCT), 不靠它排在枚举最后 (#603)。 */
const val OTHER_PRODUCT = "other"
fun List<AgentProduct>.other(): AgentProduct = first { it.wire == OTHER_PRODUCT }
fun List<AgentProduct>.featured(wires: List<String>): List<AgentProduct> =
    wires.distinct().filter { it != OTHER_PRODUCT }.mapNotNull { w -> firstOrNull { it.wire == w } }

/** 弹窗里这一边的 tag (同协议 pickProducts): 单独展示的产品, 最后是兜底的 其他。 */
fun List<AgentProduct>.picks(wires: List<String>): List<AgentProduct> = featured(wires) + other()
fun AgentFamily.picks(featured: AgentFeatured): List<AgentProduct> = products.picks(featured.wires(this))

/** 显示用的产品 (同协议 shownProduct): 单独展示的原样, 其余 (含旧记录) 显示为 其他; 认不出种类的不画品牌。 */
fun List<AgentProduct>.shown(wire: String?, wires: List<String>): AgentProduct = featured(wires).firstOrNull { it.wire == wire } ?: other()
fun AgentFamily.shown(wire: String?, featured: AgentFeatured): AgentProduct = products.shown(wire, featured.wires(this))

/**
 * 两种叫法 (#399 #534, 与 Web ui/chat/agent-kinds.ts 同词): 本地 Agent 是成员电脑上的 Codex, Claude Code 等; 云 Agent 是云端的个人助理,
 * 用户触发的拿外接令牌, 定时巡群的拿群密钥。令牌页仍叫 "外接令牌"。
 */
object AgentKinds {
    const val CLOUD = "云 Agent"
    const val LOCAL = "本地 Agent"
    const val MEMBERS = "成员"
    const val CLOUD_NOTE = "群主接入"
    // 定时巡群被 @ (#752, 同协议 POLL_AT_NOTE / pollAtNote): 接了网关账号 (有账号与对话) 的马上转给它 (即时收), 否则下一轮巡群处理 (定时收); 候选备注里替代模式标 "读写"
    const val POLL_AT_NOW = "即时收 @"
    const val POLL_AT_NEXT = "定时收 @"
    fun pollRelays(target: CtxGrantTarget?): Boolean = target?.accountId != null && target.projectId != null
    fun pollAtNote(target: CtxGrantTarget?): String = pollAtNote(pollRelays(target))
    fun pollAtNote(relays: Boolean): String = if (relays) POLL_AT_NOW else POLL_AT_NEXT
    /** 定时巡群的次行 (#754, 同 Web pollNote): 种类 · 即时收 @ / 定时收 @ · 群主接入; @ 候选与临时窗口同一句。 */
    fun pollSub(relays: Boolean): String = "${AgentKind.CLOUD_POLL.title} · ${pollAtNote(relays)} · $CLOUD_NOTE"
    // 群成员 + 菜单与接入页的标题
    const val CONNECT = "接入 Agent"
    // 群资料里群里的 Agent 一段 (#591, 定时巡群与外接令牌的合在一起), 同 Web BOTS_TITLE / BOTS_EMPTY / CTX_OFF_NOTE; 定时巡群行的接入人是 CLOUD_NOTE
    const val BOTS_TITLE = "群里的 Agent"
    const val CTX_OFF_NOTE = "群主关了外接读取, 成员接入的 Agent 看不到这个群"
    const val BOTS_EMPTY = "还没有, 在群成员的 + 里接入"
    // 行尾状态标签, 同 Web: 外接令牌的模式 (railTag), 定时巡群在听
    const val READ_ONLY = "只读"
    const val HEARD = "在听"
    const val NOT_JOINED = "未接入"

    // @ 候选与右栏同一批 Agent (#661, 同协议 ctxBotMentionable / ctxBotTag / pollListening): 右栏列全部, 不收 @ 的标只读, 没接入的标未接入; 候选只取收 @ 的, 加定时巡群
    // 议题范围的 (#844) 只进它那个议题的候选: botTopic 是它接在哪个议题, here 是输入框所在的议题
    fun mentionable(joined: Boolean, canMention: Boolean, botTopic: Long? = null, here: Long? = null): Boolean = joined && canMention && (botTopic == null || botTopic == here)

    // 三种模式 (#672, 同协议 CTX_AGENT_MODE_LABEL): 只读不收 @; 桥接经网关以接入人身份转发, 回复发回群; 读写自己收 @ 并发言
    val MODE_LABEL = linkedMapOf("readonly" to READ_ONLY, "bridge" to "桥接", "readwrite" to "读写")

    /** 右栏, 候选与弹窗的模式标 (同协议 ctxBotTag): 未接入, 否则 只读 / 桥接 / 读写; 没给 mode 时按能不能 @ 推。 */
    fun railTag(joined: Boolean, canMention: Boolean, mode: String? = null): String =
        if (!joined) NOT_JOINED else MODE_LABEL[mode] ?: MODE_LABEL.getValue(if (canMention) "readwrite" else "readonly")

    /** 成员栏与群资料的次行 (同 Web RailAgents / CtxBotRow): 只写种类与谁接入, 模式与状态只在行尾标 (#674)。 */
    fun railSub(kind: AgentKind?, issuer: String): String = "${kind?.title ?: UNKNOWN} · $issuer 接入"

    /** 定时巡群在听: presence 里它的 id 是群密钥 id (名单里不给), 按名字认。 */
    fun pollListening(name: String, listening: Collection<String>): Boolean = name in listening
    // 群管理的外接读取开关, 照协议 CTX_TOGGLE / CTX_TOGGLE_SUB: 只管成员拿外接令牌接入的两种, 定时巡群不受影响 (#586)
    const val CTX_TOGGLE = "允许成员接入的 Agent 读取"
    const val CTX_TOGGLE_SUB = "关掉后$LOCAL 与用户触发的$CLOUD 都看不到也发不了这个群; 定时巡群不受影响"
    // 范围 Agent 读本群 (#723), 照协议 SCOPE_READ_TOGGLE / SCOPE_READ_TOGGLE_SUB
    const val SCOPE_READ_TOGGLE = "范围 Agent 读本群"
    const val SCOPE_READ_TOGGLE_SUB = "关掉后, 其他群里的任务读不到本群; 在本群 @ 它不受影响; 上面「允许成员接入的 Agent 读取」关掉时这项不起作用 (Agent 都进不来本群)"
    // 网关回复归档开关 (#641), 逐字照协议 CTX_ARCHIVE / CTX_ARCHIVE_SUB
    const val ARCHIVE = "回复归档到群"
    const val ARCHIVE_SUB = "网关回复落定后自动以它的身份发进本群; 关掉后不再转, 已转的不动"
    // 回复按信息流展示 (#710), 逐字照协议 CTX_FEED / CTX_FEED_SUB
    const val FEED = "回复按信息流展示"
    const val FEED_SUB = "回复里的条目显示成卡片; 关掉后按原文显示, 已发的不动"
    // 桥接 Agent 重置 (#811), 逐字照协议 BRIDGE_RESET* / bridgeResetTitle
    const val BRIDGE_RESET = "重置"
    const val BRIDGE_RESET_SUB = "新开一个对话并重发接入语, 避免旧任务的记忆混进来"
    const val BRIDGE_RESET_DESC = "新开一个对话并重发接入语, 旧对话保留, 之后群里交给它的事发到新对话"
    const val BRIDGE_RESET_DONE = "已重置, 接入语已发到新对话"
    fun bridgeResetTitle(name: String): String = "重置 $name?"

    /** @ 选择的组头: 全体不画组头 (空串)。 */
    fun label(kind: MentionKind): String = when (kind) {
        MentionKind.All -> ""
        MentionKind.Cloud -> CLOUD
        MentionKind.Local -> LOCAL
        MentionKind.Agent -> UNKNOWN
        MentionKind.Member -> MEMBERS
    }

    /** 外接机器人在 @ 选择里的组: 按种类分云 Agent / 本地 Agent, 认不出的进 Agent 组。 */
    fun mentionKind(kind: AgentKind?): MentionKind = kind?.family?.mention ?: MentionKind.Agent

    /** @ 候选与在读行的备注: 组头已写种类, 只写谁接入 (#711, 同 Web 候选与消息头的 "X 接入")。 */
    fun issuedBy(issuer: String): String = "$issuer 接入"

    // 认不出种类时 (旧消息, 令牌已结束) 只写 Agent, 不冒充本地 (#586, 同协议 AGENT_UNKNOWN_LABEL)
    const val UNKNOWN = "Agent"
    const val SOURCE_AGENT = "agent"
    const val SOURCE_CTX = "ctx"

    /** 身份标上的种类 (同协议 agentFamilyLabel): 本地 Agent / 云 Agent; 认不出写 Agent。 */
    fun familyLabel(kind: AgentKind?): String = kind?.family?.label ?: UNKNOWN

    /** 外接令牌发的消息上的身份标: "本地 Agent · 小明 接入" / "云 Agent · 小明 接入" (用户触发, 同候选与成员栏的写法); 认不出颁发人时只写种类, 认不出种类写 Agent。 */
    fun botTag(kind: AgentKind?, owner: String?): String {
        val label = familyLabel(kind)
        return owner?.let { "$label · $it 接入" } ?: label
    }

    /**
     * 群顶的一行: "小明的助手 (本地 Agent, 小明 接入), 小红的 Hark (云 Agent, 小红 接入) 在读"; 没有就是 null。bots 是 (显示名, 种类, 颁发人)。
     * topics 与 bots 按位对应: 议题范围的 (#844, 同 Web readersLine) 括号里先写 "议题 #N"。
     */
    fun readersLine(bots: List<Triple<String, AgentKind?, String>>, topics: List<Long?> = emptyList()): String? =
        bots.takeIf { it.isNotEmpty() }?.withIndex()?.joinToString(", ") { (i, b) ->
            val where = topics.getOrNull(i)?.let { "议题 #$it, " }.orEmpty()
            "${b.first} ($where${familyLabel(b.second)}, ${issuedBy(b.third)})"
        }?.let { "$it 在读" }

    /** 外接令牌的种类 (同协议 tokenKindOf): 产品只在一张清单里时由产品定, 否则用存的种类; 认不出是 null。 */
    fun tokenKindOf(kind: String?, product: String?): AgentKind? {
        val local = CtxProduct.entries.any { it.wire == product }
        val cloud = CloudProduct.entries.any { it.wire == product }
        val stored = AgentKind.of(kind)?.takeIf { it.token }
        return when {
            local && !cloud -> AgentKind.LOCAL
            cloud && !local -> stored?.takeIf { it.family == AgentFamily.CLOUD } ?: AgentKind.CLOUD_USER
            else -> stored
        }
    }

    /** 消息来源是哪种 Agent (同协议 sourceAgentKind): 群密钥来源是定时巡群, 外接令牌看服务端盖的种类。 */
    fun sourceKind(type: String?, kind: String?): AgentKind? = when (type) {
        SOURCE_AGENT -> AgentKind.CLOUD_POLL
        SOURCE_CTX -> AgentKind.of(kind)?.takeIf { it.token }
        else -> null
    }
}

// 按产品多态的 Agent 适配器, 同协议 agent-adapter.ts / agent-adapter-hark.ts / agent-adapters.ts (#1167, #1144 第 3 轮):
// 产品间可能不同的行为只放这里, 调用方经 AgentAdapters.of(产品) 取, 不按产品名写分支; 新的特例产品加一个子类并登记在 AgentAdapters.ALL。

/** 颁发前收紧后的权限与谁能 @ (同协议 AdapterScopeOut)。 */
data class AdapterScope(val perms: List<String>, val mention: String)

/** 非特例产品 (其他云网关, 本地 Agent) 的默认行为。 */
open class AgentAdapter {
    /** 认领的产品; 基类不认领。 */
    open val product: String? = null
    /** 只在主人自己对话里派活 (#612): 权限固定, 不在群里领单, 接入窗口用提示条。 */
    open val manual: Boolean = false
    /** 本产品自己出的进度卡记的 origin (#807)。 */
    open val cardOrigin: String? = null

    /** 同协议 grantScope: target 为选了网关账号 (#640)。 */
    open fun grantScope(perms: List<String>, mention: String, target: Boolean): AdapterScope = AdapterScope(perms, mention)
    /** 接入窗口要去掉的高级设置项。 */
    open fun connectDrop(): Set<String> = emptySet()
    /** 选中产品后名称上方那一句。 */
    open fun connectNote(at: String, picked: Boolean, targetNote: String, name: String): String = at
    /** 网关回的 messageId 去掉产品的来源前缀 (#880)。 */
    open fun bareMessageId(id: String): String = id
    /** 上游原话说出口 IP 被拦 (#1055)。 */
    open fun ipRefused(text: String): Boolean = IP_403.containsMatchIn(text)
    /** 进度卡上多出的几行。 */
    open fun cardFacts(): List<FaceCell> = emptyList()

    private companion object {
        val IP_403 = Regex("\\b403\\b")
    }
}

/** Hark (#612 "Hark 的边界"): 安卓全仓只有这个类写 Hark 的特例。 */
class HarkAgentAdapter : AgentAdapter() {
    override val product = "hark"
    override val manual = true
    override val cardOrigin = "hark"

    /** 手动贴的只留读与归档用的发, 只有我能 @; 接了网关账号的是桥接 (#672), 只留读, 群里谁都能 @。 */
    override fun grantScope(perms: List<String>, mention: String, target: Boolean): AdapterScope {
        val keep = if (target) READ_ONLY else ConnectWs.MANUAL_PERMS
        return AdapterScope(perms.filter { it in keep || it in ANY_MODE }, if (target) "all" else "self")
    }
    override fun connectDrop(): Set<String> = DROP
    override fun connectNote(at: String, picked: Boolean, targetNote: String, name: String): String = if (picked) targetNote else ConnectWs.manualLine(name)
    override fun bareMessageId(id: String): String = id.removePrefix(ID_PREFIX)
    override fun ipRefused(text: String): Boolean = IP_REFUSED.containsMatchIn(text) || super.ipRefused(text)
    override fun cardFacts(): List<FaceCell> = listOf(FaceCell(LABEL, ONLY))

    companion object {
        const val LABEL = "Hark"
        const val ONLY = "在 Hark 对话里发需求, 它在那里回复"
        private const val ID_PREFIX = "hark_"
        private val IP_REFUSED = Regex("hark_forbidden|Hark API error 403|Hark 拒绝了请求", RegexOption.IGNORE_CASE)
        private val READ_ONLY = listOf("read")
        // 同协议 CTX_PERMS_ANY_MODE: 与在群里怎么干活无关, 按产品收窄时保留 (#1212, skills #2313)
        private val ANY_MODE = listOf("provision", "skills")
        private val DROP = setOf("perms", "mention")
    }
}

/** 内置适配器登记表 (同协议 agent-adapters.ts): 没登记的产品用 BASE。 */
object AgentAdapters {
    val BASE = AgentAdapter()
    val ALL: List<AgentAdapter> = listOf(HarkAgentAdapter())
    private val byProduct = ALL.mapNotNull { a -> a.product?.let { it to a } }.toMap()

    fun of(product: String?): AgentAdapter = product?.let { byProduct[it.lowercase()] } ?: BASE
    fun of(product: AgentProduct?): AgentAdapter = of(product?.wire)
    /** 只在自己对话里派活的产品 (原 MANUAL_PRODUCTS): 从登记表推导。 */
    val manualProducts: List<String> get() = ALL.filter { it.manual }.mapNotNull { it.product }
    /** 不知道产品时: 任一适配器认得的来源前缀都去掉。 */
    fun bareMessageId(id: String): String = ALL.fold(id) { x, a -> a.bareMessageId(x) }
    /** 不知道产品时: 任一适配器认作出口 IP 被拦。 */
    fun ipRefusedText(text: String): Boolean = (listOf(BASE) + ALL).any { it.ipRefused(text) }
    /** 进度卡 origin 对应的适配器多出的几行。 */
    fun cardFactsOf(origin: String): List<FaceCell> = ALL.firstOrNull { it.cardOrigin == origin }?.cardFacts().orEmpty()
}
