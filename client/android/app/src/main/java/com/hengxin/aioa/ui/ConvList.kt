package com.hengxin.aioa.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.data.GroupSummary
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.proto.UnreadBase
import com.hengxin.aioa.proto.UnreadBases
import com.hengxin.aioa.ui.chat.ChatDirectory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 会话列表 (#528): 每群最后一条与未读角标, 整群标已读, 总览逐条看过
 * 角标以本机库算, 提醒数照协议 alertOf (MessageDb.groups → NotifyRules.alerts)
 */
class ConvList(
    private val scope: CoroutineScope,
    private val db: MessageDb,
    private val directory: ChatDirectory,
) {
    var summaries by mutableStateOf<List<GroupSummary>>(emptyList())
        private set

    fun rows(): List<GroupRowData> {
        val metas = directory.metas
        val fromDb = summaries.map { GroupRowData(it.key, metas[it.key], it.last, it.unread, it.atMe, it.alerts, it.quiet) }
        val known = fromDb.map { it.key }.toSet()
        // 没消息的群在建过资料或清空过时显示 (清空只删消息, 不删群); 本机库没有消息但服务端基线有未读的也显示 (#529, 装机前的消息)
        val bases = liveBases()
        val empty = metas.values.filter { it.channel !in known && it.deleted == 0L && (it.configured || it.cleared > 0 || (bases[it.channel]?.unread ?: 0) > 0) }
            .map { m -> bases[m.channel]?.let { GroupRowData(m.channel, m, null, UnreadBases.total(it, 0), it.mention) } ?: GroupRowData(m.channel, m, null, 0) }
        return (fromDb + empty).sortedWith(compareByDescending<GroupRowData> { it.pinned }.thenByDescending { it.order })
    }

    fun reload() {
        val bases = liveBases()
        scope.launch { summaries = withContext(Dispatchers.IO) { db.groups(Me.uid, bases = bases) } }
    }

    // 服务端未读基线 (#529) 里按的已读位置还是现在群资料的那些; 本机已读再往前走的由 MessageDb.groups 退回本机数
    private fun liveBases(): Map<String, UnreadBase> {
        val metas = directory.metas
        return directory.bases.filter { (ch, b) -> UnreadBases.usable(b, metas[ch]?.read ?: 0L, 0L) }
    }

    /** 总览里看过或划掉的消息: 逐条标已读不进未读数; 某群因此读完时推进整群已读位置并同步到其它设备 */
    fun markSeen(seqs: Collection<Long>) {
        if (seqs.isEmpty()) return
        scope.launch {
            val done = withContext(Dispatchers.IO) {
                db.markSeen(seqs).mapNotNull { key ->
                    val (unread, last) = db.groupState(key)
                    if (unread > 0 || last <= 0) return@mapNotNull null
                    db.markGroupRead(key, last)
                    key to last
                }
            }
            done.forEach { (key, last) -> directory.reportRead(key, last) }
            reload()
        }
    }

    /** 整群标已读 (左滑, 域长按): 已读位置推到最后一条并同步到其它设备 */
    fun readAll(keys: Collection<String>) {
        if (keys.isEmpty()) return
        val bases = liveBases()
        scope.launch {
            val done = withContext(Dispatchers.IO) {
                // 本机库没有的未读 (服务端基线 #529) 一起读掉: 已读推到基线的 head
                keys.mapNotNull { key -> maxOf(db.groupState(key).second, bases[key]?.head ?: 0L).takeIf { it > 0 }?.let { db.markGroupRead(key, it); key to it } }
            }
            done.forEach { (key, last) -> channelOf(key)?.let { directory.reportRead(it, last) } }
            reload()
        }
    }

    // 写完已读位置再重算群列表, 未读角标立刻消失
    fun markRead(key: String, seq: Long) {
        scope.launch {
            withContext(Dispatchers.IO) { db.markGroupRead(key, seq) }
            reload()
        }
    }

    companion object {
        /** 备忘不是服务端的群, 不上报 */
        fun channelOf(key: String): String? = if (key == MessageDb.MEMO_GROUP) null else key
    }
}
