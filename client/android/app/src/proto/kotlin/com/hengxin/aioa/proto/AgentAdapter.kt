package com.hengxin.aioa.proto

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
        // 同协议 CTX_PERMS_ANY_MODE: 与在群里怎么干活无关, 按产品收窄时保留 (#1212)
        private val ANY_MODE = listOf("provision")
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
