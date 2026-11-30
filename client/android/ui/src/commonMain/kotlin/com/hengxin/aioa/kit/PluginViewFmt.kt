package com.hengxin.aioa.kit

// 插件界面的纯逻辑, 与 Web client/web/src/core/pview-fmt.ts 同一套规则
private const val SEC = 1000L
private const val MIN_S = 60L
private const val HOUR_S = 3600L
private const val DAY_MS = 86_400_000L
private const val HOUR_MS = 3_600_000L
const val PV_AGO = "ago"
const val PV_IN = "in"
const val PV_SWITCH = "switch"
const val PV_SELECT = "select"
const val PV_NUMBER = "number"
const val PV_TEXTAREA = "textarea"

object PvFmt {
    /** 精确到秒的时长: 59 秒, 3 分 5 秒, 2 小时 10 分, 3 天 4 小时。 */
    fun span(ms: Long): String {
        val s = maxOf(0L, ms / SEC)
        return when {
            s < MIN_S -> "$s 秒"
            s < HOUR_S -> "${s / MIN_S} 分 ${s % MIN_S} 秒"
            ms < DAY_MS -> "${s / HOUR_S} 小时 ${(s % HOUR_S) / MIN_S} 分"
            else -> "${ms / DAY_MS} 天 ${(ms % DAY_MS) / HOUR_MS} 小时"
        }
    }

    fun time(t: PvTime, now: Long, local: (Long, String) -> String): String = when (t.fmt) {
        PV_AGO -> "${span(now - t.at)}前"
        PV_IN -> if (t.at <= now) "随时" else "${span(t.at - now)}后"
        else -> local(t.at, t.fmt)
    }

    /** 树初始展开的节点: 写了 open 的按它, 没写的第一层展开, 更深的收起。 */
    fun treeOpen(nodes: List<PvTreeNode>, level: Int = 1, out: MutableSet<String> = mutableSetOf()): Set<String> {
        for (g in nodes) {
            if (g.open ?: (level == 1)) out += g.id
            treeOpen(g.children, level + 1, out)
        }
        return out
    }

    fun formInit(fields: List<PvField>): Map<String, Any> = fields.associate { f ->
        f.name to (f.value ?: when (f.type) {
            PV_SWITCH -> false
            PV_SELECT -> f.options.firstOrNull()?.value ?: ""
            else -> ""
        })
    }

    /** 提交值: 数字字段转数 (空的不带), 文字去首尾空白。 */
    fun formOut(fields: List<PvField>, v: Map<String, Any>): Map<String, Any> = buildMap {
        for (f in fields) {
            val x = v[f.name] ?: continue
            when {
                f.type == PV_NUMBER -> x.toString().trim().toDoubleOrNull()?.let { put(f.name, if (it % 1.0 == 0.0) it.toLong() else it) }
                x is String -> put(f.name, x.trim())
                else -> put(f.name, x)
            }
        }
    }
}
