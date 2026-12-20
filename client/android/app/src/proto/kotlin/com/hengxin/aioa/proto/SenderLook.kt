package com.hengxin.aioa.proto

/**
 * 发送者 / 会话头像画什么 (#859): 切点 ui.sender.face 的默认实现 core:sender-look, 与协议 sender-look.ts 同表同序 (样例 protocol/fixtures/sender-look/cases.json, SenderLookTest);
 * 主人设的图 > Agent 品牌 > 来源图形 > (Agent: 二次元兜底的 seed, #757; 其余: 人形); 不按来源上色, 不写首字。纯 Kotlin, :link 进程画通知头像也用它。
 * 群与工作区 / 项目 / 域的图形在 kit PlaceKind, 不经这里。
 */
object SenderLook {
    const val POINT = "ui.sender.face"
    const val CORE = "core:sender-look"
    const val PERSON = "person"
    const val AGENT = "agent"
    // 也是聚合发送者的来源 id 与 "系统通知" 群的 id
    const val SYSTEM = "system"
    // 与协议 FACE_GLYPH, kit KitAvatar.FACE_GLYPH 同值
    const val FACE_GLYPH = "user"
    private const val WEBHOOK = "webhook"
    private const val MAIL = "mail"
    // 邮件的来源类型 (服务端 mail/ingest)
    const val EMAIL = "email"

    /** 来源 id -> 图形, 与协议 SENDER_GLYPH 同值 (check:kit 核对); 待办, GitHub, Agent 用功能图标表 FN_ICON 的值 (#846)。 */
    val GLYPH: Map<String, String> = mapOf(
        SYSTEM to "inbox",
        "system:cf" to "cloud",
        "system:gh-auth" to "key-round",
        "system:gh" to "github",
        "system:guide" to "compass",
        "system:share" to "share-2",
        "system:todo" to "list-checks",
        "system:plugin-trust" to "shield-check",
        "system:project-approval" to "stamp",
        "system:cloud-agent" to "agent",
        "终端" to "square-terminal",
        "api" to "plug",
    )

    /** 来源 id 前缀 -> 图形, 先到先得, 与协议 SENDER_GLYPH_PREFIX 同序。 */
    val PREFIX: List<Pair<String, String>> = listOf("key:" to "file-code", "mail:" to MAIL, "system:" to "puzzle")

    /** 来源类型 -> 图形, 与协议 SENDER_TYPE_GLYPH 同值 (Webhook 适配器 HOOK_ADAPTERS, 邮件)。 */
    val TYPE: Map<String, String> = listOf("generic", "github", "uptime-kuma", "beszel", "healthchecks", "netdata", "prometheus").associateWith { WEBHOOK } +
        mapOf("webhook" to WEBHOOK, MAIL to MAIL, EMAIL to MAIL)

    /** 会话 -> 图形, 与协议 CHANNEL_GLYPH 同值: "系统通知" 群。 */
    val CHANNEL: Map<String, String> = mapOf(SYSTEM to "bell")

    /** 来源自带的这些图形不当头像, 与协议 AVATAR_BANNED_GLYPHS 同值。 */
    val BANNED: Set<String> = setOf("bot", "user", "users", "settings", "folder")

    /** kind: person / agent / system; glyph 是没有图与品牌时画的图形, 有图时也给 (加载失败退回它); Agent 不给 glyph, 给二次元兜底的 seed (#757)。 */
    data class Look(val kind: String, val glyph: String? = null, val image: String? = null, val brand: String? = null, val seed: String? = null)

    /** 来源图形: 自带的本端有的图形 > 来源 id > 前缀 > 来源类型; 都没有给 null (不是系统来源)。known 为本端画得出的图标名。 */
    fun sourceGlyph(sid: String?, icon: String?, type: String?, known: (String) -> Boolean): String? {
        if (icon != null && icon !in BANNED && known(icon)) return icon
        if (sid != null) {
            GLYPH[sid]?.let { return it }
            PREFIX.firstOrNull { sid.startsWith(it.first) }?.let { return it.second }
        }
        return type?.let { TYPE[it] }
    }

    /** 与协议 senderLook 同规则 (不含群与工作区 / 项目 / 域)。 */
    fun of(
        known: (String) -> Boolean, sid: String? = null, icon: String? = null, type: String? = null, channel: String? = null,
        image: String? = null, brand: String? = null, agent: Boolean = false, seed: String? = null,
    ): Look {
        val own = channel?.let { CHANNEL[it] }
        val sys = if (agent) null else own ?: sourceGlyph(sid, icon, type, known)
        val kind = if (agent) AGENT else if (sys != null) SYSTEM else PERSON
        val glyph = if (agent) null else own ?: sys ?: FACE_GLYPH
        val face = if (agent) (seed?.ifEmpty { null } ?: sid?.ifEmpty { null }) else null
        return when {
            image != null -> Look(kind, glyph, image = image, seed = face)
            brand != null -> Look(AGENT, brand = brand)
            else -> Look(kind, glyph, seed = face)
        }
    }
}
