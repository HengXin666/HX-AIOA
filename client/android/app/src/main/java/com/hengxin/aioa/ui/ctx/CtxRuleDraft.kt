package com.hengxin.aioa.ui.ctx

import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxMatch
import com.hengxin.aioa.proto.CtxMatchKind
import com.hengxin.aioa.proto.CtxRule
import com.hengxin.aioa.proto.CtxRuleAction

private const val F_DO = "do"
private const val F_FROM = "from"
private const val F_ROOMS = "rooms"
private const val F_TEXT = "text"
private const val F_PATTERN = "pattern"
private const val F_WITH = "with"
private const val F_AS = "as"
private const val KIND_PREFIX = "kind:"
private const val SEP = ", "
private val SPLIT = Regex("[,\\s]+")

fun actionLabel(a: CtxRuleAction): String = when (a) {
    CtxRuleAction.DROP -> "去掉"
    CtxRuleAction.MASK -> "屏蔽正文"
    CtxRuleAction.REDACT -> "打码"
    CtxRuleAction.ALIAS -> "换别名"
}

fun matchKindLabel(k: CtxMatchKind): String = when (k) {
    CtxMatchKind.TEXT -> "文字"
    CtxMatchKind.FILE -> "文件"
    CtxMatchKind.CARD -> "卡片"
    CtxMatchKind.BUNDLE -> "聊天记录"
}

private fun regexOk(src: String) = runCatching { Regex(src) }.isSuccess

/** 一条规则的表单值; 字段跟着动作变, 列表用逗号或空格分隔, 空为不限。 */
data class RuleDraft(
    val action: CtxRuleAction = CtxRuleAction.MASK,
    val from: String = "",
    val rooms: String = "",
    val kinds: Set<CtxMatchKind> = emptySet(),
    val text: String = "",
    val pattern: String = "",
    val with: String = "",
    val alias: String = "",
) {
    private fun list(s: String) = s.split(SPLIT).filter { it.isNotEmpty() }.takeIf { it.isNotEmpty() }

    fun match() = CtxMatch(list(from), list(rooms), kinds.takeIf { it.isNotEmpty() }?.let { k -> CtxMatchKind.entries.filter { it in k } }, text.ifEmpty { null })

    /** 不完整时为 null (不进预览, 保存前拦下)。 */
    fun rule(): CtxRule? = if (problem() != null) null else when (action) {
        CtxRuleAction.DROP -> CtxRule.Drop(match())
        CtxRuleAction.MASK -> CtxRule.Mask(match(), with.ifEmpty { null })
        CtxRuleAction.REDACT -> CtxRule.Redact(match(), pattern, with.ifEmpty { null })
        CtxRuleAction.ALIAS -> CtxRule.Alias(match(), alias.trim())
    }

    fun problem(): String? = when {
        text.isNotEmpty() && !regexOk(text) -> "正文匹配不是合法的正则"
        action == CtxRuleAction.REDACT && pattern.isEmpty() -> "打码要写要遮住的内容 (正则)"
        action == CtxRuleAction.REDACT && !regexOk(pattern) -> "打码的内容不是合法的正则"
        action == CtxRuleAction.ALIAS && alias.isBlank() -> "换别名要写别名"
        else -> null
    }

    /** 规则行的次行: 只写填了的条件与动作参数, 都没填是 "所有消息"。 */
    fun summary(): String = listOfNotNull(
        from.takeIf { it.isNotEmpty() }?.let { "发送人 $it" },
        rooms.takeIf { it.isNotEmpty() }?.let { "群 $it" },
        kinds.takeIf { it.isNotEmpty() }?.let { k -> CtxMatchKind.entries.filter { it in k }.joinToString("/") { matchKindLabel(it) } },
        text.takeIf { it.isNotEmpty() }?.let { "正文 /$it/" },
        when (action) {
            CtxRuleAction.MASK -> "换成 ${with.ifEmpty { Ctx.MASK_TEXT }}"
            CtxRuleAction.REDACT -> pattern.takeIf { it.isNotEmpty() }?.let { "遮住 /$it/" }
            CtxRuleAction.ALIAS -> alias.takeIf { it.isNotBlank() }?.let { "叫 $it" }
            CtxRuleAction.DROP -> null
        },
    ).joinToString(" · ").ifEmpty { "所有消息" }

    fun fields(): List<KitField> = buildList {
        add(KitField(F_DO, "动作", KitFieldType.Select, options = CtxRuleAction.entries.map { it.wire to actionLabel(it) }))
        add(KitField(F_FROM, "发送人", placeholder = "账号 id, 空为任何人"))
        add(KitField(F_ROOMS, "群", placeholder = "群 id, 空为全部"))
        CtxMatchKind.entries.forEach { add(KitField(KIND_PREFIX + it.wire, matchKindLabel(it), KitFieldType.Switch)) }
        add(KitField(F_TEXT, "正文匹配", placeholder = "正则, 空为不限"))
        when (action) {
            CtxRuleAction.MASK -> add(KitField(F_WITH, "换成", placeholder = Ctx.MASK_TEXT))
            CtxRuleAction.REDACT -> {
                add(KitField(F_PATTERN, "要遮住的", placeholder = "正则, 如 1\\d{10}"))
                add(KitField(F_WITH, "换成", placeholder = Ctx.REDACT_TEXT))
            }
            CtxRuleAction.ALIAS -> add(KitField(F_AS, "别名", placeholder = "如 同事A"))
            CtxRuleAction.DROP -> Unit
        }
    }

    fun values(): Map<String, Any> = mapOf(
        F_DO to action.wire, F_FROM to from, F_ROOMS to rooms, F_TEXT to text, F_PATTERN to pattern, F_WITH to with, F_AS to alias,
    ) + CtxMatchKind.entries.associate { KIND_PREFIX + it.wire to (it in kinds) }

    fun set(k: String, v: Any): RuleDraft {
        val s = v.toString()
        return when {
            k.startsWith(KIND_PREFIX) -> CtxMatchKind.of(k.removePrefix(KIND_PREFIX))?.let { copy(kinds = if (v == true) kinds + it else kinds - it) } ?: this
            k == F_DO -> copy(action = CtxRuleAction.of(s) ?: action)
            k == F_FROM -> copy(from = s)
            k == F_ROOMS -> copy(rooms = s)
            k == F_TEXT -> copy(text = s)
            k == F_PATTERN -> copy(pattern = s)
            k == F_WITH -> copy(with = s)
            k == F_AS -> copy(alias = s)
            else -> this
        }
    }

    companion object {
        fun of(r: CtxRule): RuleDraft {
            val w = r.`when`
            val base = RuleDraft(r.action, w.from.orEmpty().joinToString(SEP), w.rooms.orEmpty().joinToString(SEP), w.kinds.orEmpty().toSet(), w.text.orEmpty())
            return when (r) {
                is CtxRule.Drop -> base
                is CtxRule.Mask -> base.copy(with = r.with.orEmpty())
                is CtxRule.Redact -> base.copy(pattern = r.pattern, with = r.with.orEmpty())
                is CtxRule.Alias -> base.copy(alias = r.`as`)
            }
        }
    }
}
