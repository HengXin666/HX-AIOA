package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.PresenceEntry
import com.hengxin.aioa.proto.PresenceLine
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.WorkRailItem

private const val USER_PREFIX = "user:"

/** 群里谁在监听 / 输入: 服务端只在变化时推一帧, 到点过期由这里按 until 自己判断。 */
class ChatPresence {
    private val frames = mutableStateMapOf<String, ServerFrame.Presence>()
    // 每个群最后一帧到的时刻 (#1159 调度统计: 打开后收到过推送的群才用本地在跑数)
    private val stamps = mutableStateMapOf<String, Long>()

    fun apply(f: ServerFrame.Presence) {
        stamps[f.channel] = System.currentTimeMillis()
        if (f.listening.isEmpty() && f.typing.isEmpty()) frames.remove(f.channel) else frames[f.channel] = f
    }

    /** 新连接 (Welcome) 时清空, 只认之后补来的帧。 */
    fun clear() = frames.clear()

    /** since 之后收到过这个群的推送时给它此刻的 typing (可能为空), 没收到过为 null。 */
    fun typingSince(channel: String, since: Long): List<PresenceEntry>? =
        if ((stamps[channel] ?: 0L) > since) frames[channel]?.typing.orEmpty() else null

    /** 这个群此刻有没有 presence 帧 (#2224): 列表行先问它, 没有就不读秒钟, 不跟着每秒重组。 */
    fun has(channel: String): Boolean = frames.containsKey(channel)

    /** 顶栏显示的一行 (Agent 写工作中 / 出错 / 超时, 人写正在输入, 见 PresenceLine); 自己不算; 都没有时为 null。 */
    fun line(channel: String, now: Long): String? {
        val f = frames[channel] ?: return null
        val self = Me.uid?.let { USER_PREFIX + it }
        fun live(list: List<PresenceEntry>) = list.filter { (it.until == 0L || it.until > now) && it.id != self }
        val typing = live(f.typing)
        return PresenceLine.of(typing.map { it.id to it.name }, live(f.listening).map { it.id to it.name }, typing.mapNotNull { e -> e.work?.let { e.id to it } }.toMap(), now)
    }

    /** 输入框上方工作轨 (#712): 工作中的桥接 / 读写 Agent 与它此刻在做什么 (PresenceLine.rail); 自己不算。 */
    fun workRail(channel: String, now: Long): List<WorkRailItem> {
        val f = frames[channel] ?: return emptyList()
        val self = Me.uid?.let { USER_PREFIX + it }
        val typing = f.typing.filter { (it.until == 0L || it.until > now) && it.id != self }
        return PresenceLine.rail(typing.map { it.id to it.name }, typing.mapNotNull { e -> e.work?.let { e.id to it } }.toMap(), now)
    }

    /** 正在输入的第一个人 (自己不算, 出错与超时的桥接 Agent 不算), 线程底部的 "正在输入" 小泡用。 */
    fun typing(channel: String, now: Long): PresenceEntry? {
        val self = Me.uid?.let { USER_PREFIX + it }
        return frames[channel]?.typing?.firstOrNull { (it.until == 0L || it.until > now) && it.id != self && working(it, now) }
    }

    private fun working(e: PresenceEntry, now: Long) = CtxWork.of(e.work, now).state == CtxWork.WORKING

    /** 这个群里正在监听的 (id 与名字), 成员在群资料里按它列定时巡群的 Agent。 */
    fun listeners(channel: String, now: Long): List<PresenceEntry> =
        frames[channel]?.listening?.filter { it.until == 0L || it.until > now }.orEmpty()

    /** 这个群里正在工作 (输入) 的 id, 成员栏里 Agent 标工作中 (#661); 出错与超时的桥接 Agent 不算 (#681)。 */
    fun busy(channel: String, now: Long): Set<String> = frames[channel]?.typing?.filter { (it.until == 0L || it.until > now) && working(it, now) }?.map { it.id }?.toSet().orEmpty()

    /** 这个群此刻的 typing (没过期的), 议题列表的 "N 个在干活" 按它判谁在工作中 (切点 ui.chat.topic.rail)。 */
    fun typingIn(channel: String, now: Long): List<PresenceEntry> = frames[channel]?.typing?.filter { it.until == 0L || it.until > now }.orEmpty()

    /** 这个群里正在监听的 id (Agent 为 keyId)。 */
    fun listening(channel: String, now: Long): Set<String> = listeners(channel, now).map { it.id }.toSet()
}
