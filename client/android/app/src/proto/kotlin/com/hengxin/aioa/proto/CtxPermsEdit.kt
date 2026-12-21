package com.hengxin.aioa.proto

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 一次权限变更 (协议 CtxPermsChange) 的画法数据: who 是解析好的改的人, from / to 是 perms 的 wire。 */
data class PermsLogRow(val who: String, val at: Long, val from: List<String>, val to: List<String>)

/**
 * 群资料 我接入的 Agent -> 管理 里的权限编辑与变更记录 (#882): 只有颁发人看得到这一段;
 * 能勾的照这种 Agent 的允许集 (同协议 permsAllowed, 服务端还会过切点 agent.grant.scope, 收窄了就 400 照原话提示),
 * 至少留一项, 名字照 AgentConnect.PERM_LABEL (同协议 CTX_PERM_LABEL)。纯逻辑, 桌面单测 CtxPermsEditTest。
 */
object CtxPermsEdit {
    const val TITLE = "权限"
    const val SUB = "保存后下一次请求就按新权限, 不换密钥"
    const val SAVE = "保存权限"
    const val SAVED = "权限已更新"
    const val EMPTY = "至少勾一项权限"
    const val LOAD_FAIL = "权限没读到"
    const val LOG = "权限变更记录"
    const val LOG_NONE = "还没改过权限"
    const val ADDED = "加上"
    const val REMOVED = "去掉"

    /** 这种 Agent 能勾的权限, 按 PERM_LABEL 的顺序; 认不出种类时只给它现有的 (不让勾出服务端必拒的)。 */
    fun allowed(kind: AgentKind?, current: List<String>): List<String> {
        val cap = kind?.perms ?: current
        return AgentConnect.PERM_LABEL.keys.filter { it in cap }
    }

    /** 勾 / 取消一项; 结果按允许集排序, 不在允许集的忽略。可以勾到空, 由 error 挡住保存。 */
    fun toggle(picked: List<String>, p: String, allowed: List<String>): List<String> {
        if (p !in allowed) return picked
        val next = if (p in picked) picked - p else picked + p
        return allowed.filter { it in next }
    }

    fun error(picked: List<String>): String? = if (picked.isEmpty()) EMPTY else null

    /** 和已存的比有没有改: 顺序无关。 */
    fun dirty(picked: List<String>, saved: List<String>): Boolean = picked.toSet() != saved.toSet()

    fun canSave(picked: List<String>, saved: List<String>, busy: Boolean): Boolean = !busy && error(picked) == null && dirty(picked, saved)

    fun label(p: String): String = AgentConnect.PERM_LABEL[p] ?: p

    /** 一条记录的说明: "加上 发消息, 去掉 调度网关 Agent"; 前后一样 (服务端不会记) 写改后的全集。 */
    fun change(from: List<String>, to: List<String>): String {
        val add = to.filter { it !in from }.map(::label)
        val del = from.filter { it !in to }.map(::label)
        val parts = listOfNotNull(
            add.takeIf { it.isNotEmpty() }?.let { "$ADDED ${it.joinToString("、")}" },
            del.takeIf { it.isNotEmpty() }?.let { "$REMOVED ${it.joinToString("、")}" },
        )
        return parts.joinToString(", ").ifEmpty { to.joinToString("、", transform = ::label) }
    }

    /** 记录的副行: 谁 · 何时 · 改后全集。 */
    fun meta(r: PermsLogRow): String = "${r.who} · ${time(r.at)} · 现为 ${r.to.joinToString("、", transform = ::label)}"

    /** 新的在前给界面 (服务端新的在后)。 */
    fun newestFirst(rows: List<PermsLogRow>): List<PermsLogRow> = rows.sortedByDescending { it.at }

    private fun time(at: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(at))
}
