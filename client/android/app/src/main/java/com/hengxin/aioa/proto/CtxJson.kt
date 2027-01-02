package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

private const val K_ID = "id"
private const val K_TOPIC = "topic"
private const val K_NAME = "name"
private const val K_KIND = "kind"
private const val K_PRODUCT = "product"
private const val K_WITH = "with"
private const val K_WHEN = "when"
private const val K_FILTER = "filter"
private const val K_SCOPE = "scope"
private const val K_PERMS = "perms"
private const val K_TRIGGERS = "triggers"
private const val K_MENTION = "mention"
private const val K_TARGET = "target"
private const val K_ARCHIVE = "archive"
private const val K_FEED = "feed"
private const val K_GATEWAY = "gateway"
private const val K_AGENT_ID = "agentId"
private const val K_ACCOUNT_ID = "accountId"

// 外接令牌的 JSON 两头: 只读认识的字段, 缺必需字段的整项丢掉
object CtxJson {
    private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }
    private fun JSONObject.long(k: String): Long? = if (has(k) && !isNull(k)) optLong(k) else null
    private fun JSONObject.bool(k: String): Boolean? = if (has(k) && !isNull(k)) optBoolean(k) else null
    private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optString(it)?.ifEmpty { null } }
    private fun objects(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    fun scope(o: JSONObject?): CtxScope? {
        val kind = CtxScopeKind.of(o?.str(K_KIND)) ?: return null
        val target = (if (kind == CtxScopeKind.ROOM) o?.str("channel") else o?.str(K_ID)) ?: return null
        if (kind == CtxScopeKind.ROOM && o?.has(K_TOPIC) == true) return CtxScope.Room(target, o.optLong(K_TOPIC))
        return CtxScope.of(kind, target)
    }

    fun scopeJson(s: CtxScope): JSONObject = JSONObject().put(K_KIND, s.kind.wire).apply {
        if (s is CtxScope.Room) put("channel", s.channel).also { s.topic?.let { t -> put(K_TOPIC, t) } } else put(K_ID, s.target)
    }

    /** 接哪个账号 (#640): 键严格 gateway / agentId / accountId。 */
    fun target(o: JSONObject?): CtxGrantTarget? {
        val gateway = o?.str(K_GATEWAY) ?: return null
        val agentId = o.str(K_AGENT_ID) ?: return null
        return CtxGrantTarget(gateway, agentId, o.str(K_ACCOUNT_ID), o.str("projectId"))
    }

    fun targetJson(t: CtxGrantTarget): JSONObject = JSONObject().put(K_GATEWAY, t.gateway).put(K_AGENT_ID, t.agentId).apply {
        t.accountId?.let { put(K_ACCOUNT_ID, it) }
    }

    fun grant(o: JSONObject): CtxGrant? {
        val id = o.str(K_ID) ?: return null
        val scope = scope(o.optJSONObject(K_SCOPE)) ?: return null
        return CtxGrant(
            id = id,
            name = o.str(K_NAME) ?: id,
            uid = o.optString("uid"),
            scope = scope,
            perms = strings(o.optJSONArray(K_PERMS)).mapNotNull { CtxPerm.of(it) },
            triggers = strings(o.optJSONArray(K_TRIGGERS)),
            filter = o.str(K_FILTER),
            mention = o.optJSONObject(K_MENTION)?.let(::mention),
            prefix = o.optString("prefix"),
            created = o.optLong("created"),
            expires = o.optLong("expires"),
            used = o.long("used"),
            client = o.str("client"),
            joined = o.long("joined"),
            opened = o.long("opened"),
            delivered = o.long("delivered"),
            kind = tokenKind(o),
            target = o.optJSONObject(K_TARGET)?.let(::target),
            archive = o.bool(K_ARCHIVE),
            feed = o.bool(K_FEED),
            permsLog = permsLog(o.optJSONArray("permsLog")),
        )
    }

    /** 权限变更记录 (#882): 缺字段的条目跳过, 顺序照服务端 (新的在后)。 */
    fun permsLog(a: JSONArray?): List<CtxPermsChange> = objects(a).mapNotNull { o ->
        val by = o.str("by") ?: return@mapNotNull null
        val perms = { k: String -> strings(o.optJSONArray(k)).mapNotNull { CtxPerm.of(it) } }
        CtxPermsChange(by, o.optLong("at"), perms("from"), perms("to"))
    }

    // 外接令牌的种类按协议 tokenKindOf 从数据推导 (#586); 认不出是 null, 显示 Agent
    private fun tokenKind(o: JSONObject): AgentKind? = AgentKinds.tokenKindOf(o.str(K_KIND), o.str(K_PRODUCT))

    fun grants(body: JSONObject?): List<CtxGrant> = objects(body?.optJSONArray("grants")).mapNotNull(::grant)

    fun issued(body: JSONObject?): CtxGrantIssued? {
        val b = body ?: return null
        val g = b.optJSONObject("grant")?.let(::grant) ?: return null
        val token = b.str("token") ?: return null
        val report = objects(b.optJSONArray("workspaceReport")).mapNotNull { o -> o.str("name")?.let { CtxWsItem(it, o.optString("state") == "linked", o.str("reason")) } }
        return CtxGrantIssued(g, token, b.optString("prompt"), b.optBoolean("delivered"), report)
    }

    fun createJson(c: CtxGrantCreate): JSONObject = JSONObject()
        .put(K_KIND, c.kind.wire)
        .put(K_SCOPE, scopeJson(c.scope))
        .put(K_PERMS, JSONArray(c.perms.map { it.wire }))
        .apply {
            c.name?.let { put(K_NAME, it) }
            c.triggers?.let { put(K_TRIGGERS, JSONArray(it)) }
            c.filter?.let { put(K_FILTER, it) }
            c.ttlDays?.let { put("ttlDays", it) }
            c.mention?.let { put(K_MENTION, mentionJson(it)) }
            c.product?.let { put(K_PRODUCT, it.wire) }
            if (c.workspace) put("workspace", true)
            c.target?.let { put(K_TARGET, targetJson(it)) }
        }

    fun mention(o: JSONObject): CtxMention? =
        CtxMentionMode.of(o.str("mode"))?.let { CtxMention(it, o.optJSONArray("users")?.let(::strings)) }

    fun mentionJson(m: CtxMention): JSONObject = JSONObject().put("mode", m.mode.wire).apply {
        if (m.mode == CtxMentionMode.LIST) put("users", JSONArray(m.users.orEmpty()))
    }

    fun patchJson(m: CtxMention): JSONObject = JSONObject().put(K_MENTION, mentionJson(m))

    fun bots(body: JSONObject?): List<CtxChatBot> = objects(body?.optJSONArray("bots")).mapNotNull { o ->
        val id = o.str(K_ID) ?: return@mapNotNull null
        val issuer = o.optJSONObject("issuer")
        val name = o.str(K_NAME) ?: id
        CtxChatBot(
            id, name, CtxIssuer(issuer?.optString(K_ID).orEmpty(), issuer?.optString(K_NAME).orEmpty()), o.optBoolean("canMention"), tokenKind(o),
            o.str("label") ?: name, o.str(K_PRODUCT), o.optJSONObject(K_TARGET)?.let(::target), o.bool(K_ARCHIVE), o.optBoolean("joined", true), o.str("mode"), face(o),
            feed = o.bool(K_FEED), canEdit = o.optBoolean("canEdit"),
            card = ProgressCards.parse(o.optJSONObject("card")), progress = ProgressCards.progress(o.optJSONObject("progress")),
            topic = if (o.has(K_TOPIC)) o.optLong(K_TOPIC) else null,
            reach = CtxReach.parse(o.optJSONObject("reach")),
            group = AgentGroups.parse(o.optJSONObject("group")),
            ws = o.str("ws"),
            relink = o.str("relink"),
            bridged = o.optBoolean("bridged"),
        )
    }

    /** 服务端解析好的头像 (#711, 协议 AgentFace); seed 是它第一次接入时生成的头像种子 (#757); 旧服务端没有时为空, 画兜底。 */
    fun face(o: JSONObject): AgentFace = o.optJSONObject("face").let { f -> AgentFace(f?.str("avatar"), f?.str(K_PRODUCT), f?.str("seed"), AvatarModel.shownIn(f, "shown")) }

    /** 定时巡群名单 (#601): 没名字的跳过, 旧服务端没有这个字段时为空。 */
    fun polls(body: JSONObject?): List<CtxPollAgent> = objects(body?.optJSONArray("polls")).mapNotNull { o ->
        CtxPollAgent(o.str(K_NAME) ?: return@mapNotNull null, o.str("sourceId").orEmpty(), o.str(K_PRODUCT), o.str("plugin"), face(o), o.str("taskTitle"))
    }

    /** 单独展示的产品 (实例设置 connectFeatured, 随本群在读下发); 缺这个字段 (旧服务端) 时按协议默认 (#603)。 */
    fun featured(body: JSONObject?): AgentFeatured =
        body?.optJSONObject("featured")?.let { o -> AgentFeatured(strings(o.optJSONArray("local")), strings(o.optJSONArray("cloud"))) } ?: AgentFeatured.DEFAULT

    fun match(o: JSONObject?): CtxMatch = CtxMatch(
        from = o?.optJSONArray("from")?.let(::strings),
        rooms = o?.optJSONArray("rooms")?.let(::strings),
        kinds = o?.optJSONArray("kinds")?.let { a -> strings(a).mapNotNull { CtxMatchKind.of(it) } },
        text = o?.takeIf { it.has("text") && !it.isNull("text") }?.optString("text"),
    )

    fun matchJson(m: CtxMatch): JSONObject = JSONObject().apply {
        m.from?.let { put("from", JSONArray(it)) }
        m.rooms?.let { put("rooms", JSONArray(it)) }
        m.kinds?.let { k -> put("kinds", JSONArray(k.map { it.wire })) }
        m.text?.let { put("text", it) }
    }

    fun rule(o: JSONObject): CtxRule? {
        val w = match(o.optJSONObject(K_WHEN))
        return when (CtxRuleAction.of(o.str("do"))) {
            CtxRuleAction.DROP -> CtxRule.Drop(w)
            CtxRuleAction.MASK -> CtxRule.Mask(w, o.str(K_WITH))
            CtxRuleAction.REDACT -> o.str("pattern")?.let { CtxRule.Redact(w, it, o.str(K_WITH)) }
            CtxRuleAction.ALIAS -> o.str("as")?.let { CtxRule.Alias(w, it) }
            null -> null
        }
    }

    fun ruleJson(r: CtxRule): JSONObject = JSONObject().put(K_WHEN, matchJson(r.`when`)).put("do", r.action.wire).apply {
        when (r) {
            is CtxRule.Drop -> Unit
            is CtxRule.Mask -> r.with?.let { put(K_WITH, it) }
            is CtxRule.Redact -> { put("pattern", r.pattern); r.with?.let { put(K_WITH, it) } }
            is CtxRule.Alias -> put("as", r.`as`)
        }
    }

    fun filter(o: JSONObject): CtxFilter? {
        val id = o.str(K_ID) ?: return null
        return CtxFilter(id, o.str(K_NAME) ?: id, objects(o.optJSONArray("rules")).mapNotNull(::rule), o.optInt("v", 1))
    }

    fun filters(body: JSONObject?): List<CtxFilter> = objects(body?.optJSONArray("filters")).mapNotNull { filter(it) }

    fun filterJson(f: CtxFilter): JSONObject =
        JSONObject().put(K_ID, f.id).put(K_NAME, f.name).put("v", f.v).put("rules", JSONArray(f.rules.map(::ruleJson)))
}
