package com.hengxin.aioa.proto

// 照 protocol/src/v1/ctx-filter.ts 移植: 设置页预览用, 结果要与服务端一致
object CtxFilterEngine {
    // 过滤器里的正则不可信: 写错的当不命中, 编译结果按源码缓存
    private val cache = HashMap<String, Regex?>()

    private fun re(src: String): Regex? = synchronized(cache) {
        cache.getOrPut(src) { runCatching { Regex(src) }.getOrNull() }
    }

    private class Subject(val from: String, val room: String, val kind: CtxMsgKind, val text: String)

    fun matches(w: CtxMatch, from: String, room: String, kind: CtxMsgKind, text: String): Boolean {
        if (!w.from.isNullOrEmpty() && from !in w.from) return false
        if (!w.rooms.isNullOrEmpty() && room !in w.rooms) return false
        if (!w.kinds.isNullOrEmpty() && kind.match !in w.kinds) return false
        if (w.text != null) {
            val r = re(w.text) ?: return false
            if (!r.containsMatchIn(text)) return false
        }
        return true
    }

    private fun matches(w: CtxMatch, m: Subject) = matches(w, m.from, m.room, m.kind, m.text)

    /** JS String.replace 的替换串: $$ $& $n, 其余原样。 */
    private fun jsReplace(text: String, r: Regex, with: String): String = r.replace(text) { mr ->
        val sb = StringBuilder()
        var i = 0
        while (i < with.length) {
            val ch = with[i]
            val next = with.getOrNull(i + 1)
            when {
                ch != '$' || next == null -> { sb.append(ch); i++ }
                next == '$' -> { sb.append('$'); i += 2 }
                next == '&' -> { sb.append(mr.value); i += 2 }
                next.isDigit() && next != '0' && next.digitToInt() < mr.groupValues.size -> { sb.append(mr.groupValues[next.digitToInt()]); i += 2 }
                else -> { sb.append(ch); i++ }
            }
        }
        sb.toString()
    }

    private fun redact(text: String, rule: CtxRule.Redact): String =
        re(rule.pattern)?.let { jsReplace(text, it, rule.with ?: Ctx.REDACT_TEXT) } ?: text

    private class Outcome(val drop: Boolean, val mask: String? = null, val name: String? = null, val from: String? = null, val edits: List<CtxRule.Redact> = emptyList()) {
        fun apply(text: String): String = mask ?: edits.fold(text) { t, r -> CtxFilterEngine.redact(t, r) }
    }

    // 按顺序跑一遍规则: drop / mask 命中即停, redact / alias 叠加
    private fun judge(rules: List<CtxRule>, m: Subject): Outcome {
        var name: String? = null
        var from: String? = null
        val edits = mutableListOf<CtxRule.Redact>()
        for (rule in rules) {
            if (!matches(rule.`when`, m)) continue
            when (rule) {
                is CtxRule.Drop -> return Outcome(true)
                is CtxRule.Mask -> return Outcome(false, rule.with ?: Ctx.MASK_TEXT, name, from, edits)
                is CtxRule.Alias -> { name = rule.`as`; from = Ctx.ALIAS_PREFIX + rule.`as` }
                is CtxRule.Redact -> edits += rule
            }
        }
        return Outcome(false, null, name, from, edits)
    }

    /** 过一遍过滤器: null 表示整条去掉; 引用摘要与合并转发摘要按各自的发送人再过一遍。 */
    fun apply(msg: CtxMsg, filter: CtxFilter?): CtxMsg? {
        val rules = filter?.rules.orEmpty()
        if (rules.isEmpty()) return msg
        val o = judge(rules, Subject(msg.from, msg.room, msg.kind, msg.text))
        if (o.drop) return null
        val base = msg.copy(from = o.from ?: msg.from, name = o.name ?: msg.name)
        if (o.mask != null) return base.copy(kind = CtxMsgKind.TEXT, text = o.mask, masked = true, quote = null, attach = null, bundle = null)
        val quote = msg.quote?.let { q ->
            val qo = judge(rules, Subject(q.from, msg.room, CtxMsgKind.TEXT, q.text))
            if (qo.drop) null else CtxQuote(q.seq, qo.from ?: q.from, qo.name ?: q.name, qo.apply(q.text))
        }
        val bundle = msg.bundle?.let { b ->
            val room = b.room ?: msg.room
            val kept = b.head.mapNotNull { item ->
                val io = judge(rules, Subject(item.from, room, CtxMsgKind.TEXT, item.text))
                if (io.drop) null else CtxBundleItem(io.from ?: item.from, io.name ?: item.name, io.apply(item.text))
            }
            b.copy(count = maxOf(0, b.count - (b.head.size - kept.size)), head = kept)
        }
        return base.copy(
            text = o.apply(msg.text),
            attach = msg.attach?.let { it.copy(summary = o.apply(it.summary)) },
            quote = quote,
            bundle = bundle,
        )
    }

    fun applyAll(msgs: List<CtxMsg>, filter: CtxFilter?): List<CtxMsg> = msgs.mapNotNull { apply(it, filter) }
}
