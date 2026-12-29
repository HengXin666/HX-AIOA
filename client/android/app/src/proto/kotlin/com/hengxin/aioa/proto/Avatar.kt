package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 头像统一 (#2123, 照协议 protocol/src/v1/avatar.ts 移植, 数据方案 #30295, Heng_Xin 定 A): 谁的头像 (holder) 指向哪里 (AvatarRef) 只存服务端,
// 服务端按切点 avatar.resolve 算好画哪张 (AvatarShown) 随 AgentFace.shown / 网关账号 face / SenderMeta.shown 下发; 安卓只画, 不算哈希。
// 单测 AvatarTest 读 protocol/fixtures/avatar-ref/resolve.json 核 builtin 映射与 shown 解析。

/** 画哪张 (协议 AvatarShown): Img 是图 id (GET /avatars/{id}), Builtin 是内置文件名 (anime/07, mascot/03), None 是交回原有兜底 (品牌, 来源图形, 人形)。 */
sealed interface AvatarShown {
    data class Img(val id: String) : AvatarShown
    data class Builtin(val item: String) : AvatarShown
    data object None : AvatarShown
}

/** 指向哪里 (协议 AvatarRef): 上传的图, 包里的一张 (item 是稳定 id), 或按种子在内置二次元包里取。 */
sealed interface AvatarRef {
    data class Photo(val photo: String) : AvatarRef
    data class Pick(val pack: String, val item: String) : AvatarRef
    data class Seed(val seed: String, val span: Int? = null) : AvatarRef
}

/** 从哪来 (协议 AvatarFrom): via 是 own / follow / default。 */
data class AvatarFrom(val via: String, val pack: String? = null, val item: String? = null, val photo: Boolean = false)

/** 头像包 (协议 AvatarPack): source 是 builtin / user / plugin; for 是 any / agent / gateway; items 是稳定 id。 */
data class AvatarPack(
    val id: String, val name: String, val source: String, val forKind: String, val items: List<String>,
    val hashSpan: Int? = null, val at: Long? = null, val plugin: String? = null,
)

/** 设置页 "谁在用" 的一行 (协议 AvatarHolderRow)。 */
data class AvatarHolderRow(
    val holder: String, val kind: String, val name: String, val where: String? = null, val follows: String? = null,
    val ref: AvatarRef? = null, val shown: AvatarShown = AvatarShown.None, val from: AvatarFrom = AvatarFrom(AvatarModel.VIA_DEFAULT),
)

/** GET avatar-state 的回包 (协议 AvatarState); defaults 是 类 -> 包 id (null 不套包)。 */
data class AvatarState(
    val packs: List<AvatarPack>, val defaults: Map<String, String?>, val holders: List<AvatarHolderRow>,
    val conflicts: List<String>, val canEdit: Boolean,
) {
    fun pack(id: String?): AvatarPack? = id?.let { p -> packs.firstOrNull { it.id == p } }
    fun holder(h: String): AvatarHolderRow? = holders.firstOrNull { it.holder == h }

    /** 包里第 item 张有几个对象在用 (自己设的或跟账号的, 含没设按默认包分到的)。 */
    fun usedOf(pack: String, item: String? = null): List<AvatarHolderRow> =
        holders.filter { it.from.pack == pack && (item == null || it.from.item == item) }

    /** 这一类对象能选的包: 包的 for 是 any 或这一类 (协议 AvatarPackFor); 空的用户包不列。 */
    fun packsFor(kind: String): List<AvatarPack> = packs.filter { (it.forKind == AvatarModel.FOR_ANY || it.forKind == kind || kind == AvatarModel.KIND_SENDER) && it.items.isNotEmpty() }
}

/** 主人设备上报的本机看板娘 (协议 AvatarLocalPost)。 */
data class AvatarLocalPost(val holder: String, val item: String)

object AvatarModel {
    // 协议常量, AvatarTest 逐个核对
    const val ANIME_PACK = "builtin.anime"
    const val MASCOT_PACK = "builtin.mascot"
    const val ANIME_SPAN = 61
    const val MASCOT_SPAN = 12
    const val USER_PACK_PREFIX = "user."
    const val PACK_NAME_MAX = 20
    const val PACK_ITEMS_MAX = 200
    const val TOPIC = "avatars"
    const val KIND_AGENT = "agent"
    const val KIND_GATEWAY = "gateway"
    const val KIND_SENDER = "sender"
    val KINDS = listOf(KIND_AGENT, KIND_GATEWAY, KIND_SENDER)
    const val SOURCE_BUILTIN = "builtin"
    const val SOURCE_USER = "user"
    const val SOURCE_PLUGIN = "plugin"
    const val FOR_ANY = "any"
    const val VIA_OWN = "own"
    const val VIA_FOLLOW = "follow"
    const val VIA_DEFAULT = "default"
    const val POINT_RESOLVE = "avatar.resolve"
    const val POINT_SETTINGS = "ui.settings.avatars"

    // 路径 (协议 PATH_AVATAR_*, 生成在 ApiPaths)
    const val PATH_STATE = ApiPaths.PATH_AVATAR_STATE
    const val PATH_REF = ApiPaths.PATH_AVATAR_REF
    const val PATH_DEFAULTS = ApiPaths.PATH_AVATAR_DEFAULTS
    const val PATH_PACKS = ApiPaths.PATH_AVATAR_PACKS
    const val PATH_PACK = ApiPaths.PATH_AVATAR_PACK
    const val PATH_LOCAL = ApiPaths.PATH_AVATAR_LOCAL

    // 设置页文案 (同 Web Avatars.tsx)
    val SOURCE_TEXT = mapOf(SOURCE_BUILTIN to "内置", SOURCE_USER to "我的", SOURCE_PLUGIN to "插件")
    val KIND_TEXT = mapOf(KIND_AGENT to "接入 Agent", KIND_GATEWAY to "云网关账号", KIND_SENDER to "系统发送者")
    val KIND_FULL = mapOf(KIND_AGENT to "接入 Agent (本地 / 用户触发 / 定时巡群)", KIND_GATEWAY to "云网关账号 (Hark, Muse ...)", KIND_SENDER to "系统发送者")
    val FOR_TEXT = mapOf(FOR_ANY to "都能用", KIND_AGENT to "只给接入 Agent", KIND_GATEWAY to "只给云网关账号")
    const val GLYPH_TEXT = "来源图形"

    fun acct(gateway: String, accountId: String) = "acct:$gateway/$accountId"
    fun grant(grantId: String) = "grant:$grantId"
    fun src(sourceId: String) = "src:$sourceId"

    private val HOLDER = listOf(Regex("^acct:[^/\\s]+/\\S+$"), Regex("^grant:\\S+$"), Regex("^src:\\S+$"))

    /** 同协议 parseHolder: 认不出给 null。 */
    fun parseHolder(v: String?): String? = v?.takeIf { s -> HOLDER.any { it.matches(s) } }

    /** 群资料与发送者用的来源 id -> holder: ctx:<令牌 id> 是接入 Agent (grant:), 其余 (定时巡群, 系统发送者) 是 src:。 */
    fun holderOfSource(sid: String): String = if (sid.startsWith(CtxKeys.MENTION_PREFIX)) grant(sid.trimStart().let { var r = it; while (r.startsWith(CtxKeys.MENTION_PREFIX)) r = r.removePrefix(CtxKeys.MENTION_PREFIX); r }) else src(sid)

    private val ITEM = Regex("^(anime|mascot)/(\\d{2})$")

    /** 同协议 builtinAsset: dir 与 0 起的序号; 认不出或超出张数给 null。 */
    fun builtinAsset(item: String): Pair<String, Int>? {
        val m = ITEM.matchEntire(item) ?: return null
        val index = m.groupValues[2].toInt() - 1
        val n = if (m.groupValues[1] == "anime") ANIME_SPAN else MASCOT_SPAN
        return if (index in 0 until n) m.groupValues[1] to index else null
    }

    /** 内置图在安卓包里的文件名: anime/07 -> anime_avatar_07.webp, mascot/03 -> 看板娘第 3 张 ca_avatar_03.webp。 */
    fun builtinFile(item: String): String? = builtinAsset(item)?.let { (dir, i) -> (if (dir == "anime") "anime_avatar_%02d.webp" else "ca_avatar_%02d.webp").format(i + 1) }

    /** 内置包的第 index 张 (0 起) 的稳定 id, 同协议 BUILTIN_PACKS 的 items。 */
    fun builtinItem(dir: String, index: Int): String = "%s/%02d".format(dir, index + 1)

    /** 协议 BUILTIN_PACKS (服务端没下发包时兜底, 截图也用)。 */
    val BUILTIN_PACKS: List<AvatarPack> = listOf(
        AvatarPack(ANIME_PACK, "二次元", SOURCE_BUILTIN, KIND_AGENT, List(ANIME_SPAN) { builtinItem("anime", it) }, ANIME_SPAN),
        AvatarPack(MASCOT_PACK, "看板娘", SOURCE_BUILTIN, KIND_GATEWAY, List(MASCOT_SPAN) { builtinItem("mascot", it) }, MASCOT_SPAN),
    )

    /**
     * 解析下发的 shown (协议 AvatarShown): 字段缺 (老服务端) 给 null, 调用方照旧画; {} 是 None (交回原有兜底);
     * img / builtin 取一个, builtin 认不出也是 None。
     */
    fun shown(v: Any?): AvatarShown? {
        val o = v as? JSONObject ?: return null
        o.optString("img").takeIf { it.isNotEmpty() }?.let { return AvatarShown.Img(it) }
        o.optString("builtin").takeIf { it.isNotEmpty() && builtinAsset(it) != null }?.let { return AvatarShown.Builtin(it) }
        return AvatarShown.None
    }

    /** 对象里的 key 字段: 有这个键才解析 (没有给 null)。 */
    fun shownIn(o: JSONObject?, key: String): AvatarShown? = if (o != null && o.has(key)) shown(o.opt(key)) else null

    fun shownJson(s: AvatarShown): JSONObject = when (s) {
        is AvatarShown.Img -> JSONObject().put("img", s.id)
        is AvatarShown.Builtin -> JSONObject().put("builtin", s.item)
        AvatarShown.None -> JSONObject()
    }

    /** 同协议 parseRef。 */
    fun ref(v: Any?): AvatarRef? {
        val o = v as? JSONObject ?: return null
        o.optString("photo").takeIf { it.isNotEmpty() }?.let { return AvatarRef.Photo(it) }
        val pack = o.optString("pack")
        val item = o.optString("item")
        if (pack.isNotEmpty() && item.isNotEmpty()) return AvatarRef.Pick(pack, item)
        val seed = o.optString("seed").takeIf { it.isNotEmpty() } ?: return null
        val span = o.optInt("span", 0).takeIf { it > 0 }
        return AvatarRef.Seed(seed, span)
    }

    fun refJson(r: AvatarRef): JSONObject = when (r) {
        is AvatarRef.Photo -> JSONObject().put("photo", r.photo)
        is AvatarRef.Pick -> JSONObject().put("pack", r.pack).put("item", r.item)
        is AvatarRef.Seed -> JSONObject().put("seed", r.seed).also { o -> r.span?.let { o.put("span", it) } }
    }

    fun from(o: JSONObject?): AvatarFrom = AvatarFrom(
        o?.optString("via")?.takeIf { it in setOf(VIA_OWN, VIA_FOLLOW, VIA_DEFAULT) } ?: VIA_DEFAULT,
        o?.optString("pack")?.ifEmpty { null }, o?.optString("item")?.ifEmpty { null }, o?.optBoolean("photo") == true,
    )

    private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optString(it).ifEmpty { null } }
    private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }

    fun pack(o: JSONObject): AvatarPack? {
        val id = o.optString("id").ifEmpty { return null }
        return AvatarPack(
            id, o.optString("name").ifEmpty { id }, o.optString("source").ifEmpty { SOURCE_USER }, o.optString("for").ifEmpty { FOR_ANY },
            strings(o.optJSONArray("items")), o.optInt("hashSpan", 0).takeIf { it > 0 }, o.optLong("at", 0).takeIf { it > 0 }, o.optString("plugin").ifEmpty { null },
        )
    }

    /** 解析 GET avatar-state; 认不出的 holder 跳过, 没下发包时用内置包。 */
    fun state(o: JSONObject): AvatarState {
        val packs = objects(o.optJSONArray("packs")).mapNotNull(::pack).ifEmpty { BUILTIN_PACKS }
        val d = o.optJSONObject("defaults")
        val defaults = KINDS.associateWith { k -> if (d == null || !d.has(k)) DEFAULTS[k] else if (d.isNull(k)) null else d.optString(k).ifEmpty { null } }
        val holders = objects(o.optJSONArray("holders")).mapNotNull { h ->
            val holder = parseHolder(h.optString("holder")) ?: return@mapNotNull null
            AvatarHolderRow(
                holder, h.optString("kind").takeIf { it in KINDS } ?: kindOf(holder), h.optString("name").ifEmpty { holder },
                h.optString("where").ifEmpty { null }, parseHolder(h.optString("follows")), ref(h.opt("ref")),
                shown(h.opt("shown")) ?: AvatarShown.None, from(h.optJSONObject("from")),
            )
        }
        return AvatarState(packs, defaults, holders, strings(o.optJSONArray("conflicts")).mapNotNull(::parseHolder), o.optBoolean("canEdit"))
    }

    /** 协议 AVATAR_DEFAULTS。 */
    val DEFAULTS: Map<String, String?> = mapOf(KIND_AGENT to ANIME_PACK, KIND_GATEWAY to MASCOT_PACK, KIND_SENDER to null)

    /** holder 前缀推出的类 (服务端没给 kind 时)。 */
    fun kindOf(holder: String): String = when {
        holder.startsWith("acct:") -> KIND_GATEWAY
        holder.startsWith("grant:") -> KIND_AGENT
        else -> KIND_SENDER
    }

    // ---- 请求体 (协议 AvatarRefPut / AvatarDefaultsPut / AvatarPackPost / AvatarPackPatch / AvatarLocalPost) ----
    fun refPut(holder: String, ref: AvatarRef?): JSONObject = JSONObject().put("holder", holder).put("ref", ref?.let(::refJson) ?: JSONObject.NULL)
    fun defaultsPut(kind: String, pack: String?): JSONObject = JSONObject().put("kind", kind).put("pack", pack ?: JSONObject.NULL)
    fun packPost(name: String, forKind: String, items: List<String>): JSONObject = JSONObject().put("name", name).put("for", forKind).put("items", JSONArray(items))
    fun packPatch(name: String? = null, forKind: String? = null, items: List<String>? = null): JSONObject = JSONObject().also { o ->
        name?.let { o.put("name", it) }
        forKind?.let { o.put("for", it) }
        items?.let { o.put("items", JSONArray(it)) }
    }
    fun localPost(p: AvatarLocalPost): JSONObject = JSONObject().put("holder", p.holder).put("item", p.item)

    /** 包名的校验 (协议 AVATAR_PACK_NAME_MAX)。 */
    fun packNameError(name: String): String? = when {
        name.isBlank() -> "名称不能为空"
        name.length > PACK_NAME_MAX -> "名称最多 $PACK_NAME_MAX 字"
        else -> null
    }

    // ---- 第 4 步 本机看板娘 (#30295 第 4 节) ----
    /** 旧版本机存的看板娘序号 (0 起) -> mascot/NN; 超出给 null。 */
    fun localItem(index: Int): String? = if (index in 0 until MASCOT_SPAN) builtinItem("mascot", index) else null

    /** 主人设备要上报的: 本机键里这个网关列出的账号, 每个一条 acct:<网关>/<账号>。 */
    fun localPosts(local: Map<String, Int>, gateway: String, accounts: Collection<String>): List<AvatarLocalPost> =
        accounts.mapNotNull { a -> local[a]?.let(::localItem)?.let { AvatarLocalPost(acct(gateway, a), it) } }

    /** 设置页 "谁在用" 一行右侧的字 (同 Web look 的 text): 上传的图 / 包名 #序号 / 跟账号 / 默认。 */
    fun fromText(row: AvatarHolderRow, state: AvatarState): String {
        val f = row.from
        val p = state.pack(f.pack)
        val pick = p?.let { pk -> f.item?.let { pk.items.indexOf(it) }?.takeIf { it >= 0 }?.let { "${pk.name} #${it + 1}" } ?: pk.name }
        return when (f.via) {
            VIA_OWN -> if (f.photo) "上传的图" else pick ?: "自己设的"
            VIA_FOLLOW -> "跟网关账号" + (if (f.photo) " · 上传的图" else pick?.let { " · $it" }.orEmpty())
            else -> pick?.let { "$it · 默认" } ?: "$GLYPH_TEXT · 默认"
        }
    }
}
