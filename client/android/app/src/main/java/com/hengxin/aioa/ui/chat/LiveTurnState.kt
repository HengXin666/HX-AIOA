package com.hengxin.aioa.ui.chat

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.replaceLive
import com.hengxin.aioa.data.replacedBy
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.Envelope
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.LiveCard
import com.hengxin.aioa.proto.LiveRow
import com.hengxin.aioa.proto.LiveTurns
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.ResyncGrace
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.toMsg
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val GET = "GET"

/**
 * 进行中的回合卡 (#22166, 同 Web `core/live-turns.ts`): 只在界面进程的内存里按群收着, 不进消息库与游标 (`:link` 不理这两种帧)。
 * 长连接的 `turn` / `turn_gone` 随时改; 新连接 (welcome) 服务端紧接着补有进行中卡的群一帧 full, 补帧宽限 (#2403) 到点还没补到的群才清; 打开 (刷新) 群与议题时 GET 一次整份。
 */
class LiveTurnState(private val context: Context, private val scope: CoroutineScope) {
    var map by mutableStateOf<Map<String, List<LiveCard<Envelope>>>>(emptyMap())
        private set

    fun of(channel: String): List<LiveCard<Envelope>>? = map[channel]

    private val main = Handler(Looper.getMainLooper())
    private val grace = ResyncGrace({ chs -> map = map - chs.toSet() }, { ms, fn -> Runnable { fn() }.also { main.postDelayed(it, ms) } }, { main.removeCallbacks(it as Runnable) })

    /** 新连接: 其余群视为没有 (服务端补的 full 帧随后到); 不当场清, 宽限内没补到的到点清 (#2403 重连不闪 已回复)。 */
    fun resync() = grace.start(map.keys.toList())

    /** 收一帧; 认得的 (turn / turn_gone) 返回 true。 */
    fun onFrame(frame: ServerFrame): Boolean {
        if (frame is ServerFrame.Turn) grace.heard(frame.channel) else if (frame is ServerFrame.TurnGone) grace.heard(frame.channel)
        when (frame) {
            is ServerFrame.Turn -> map = LiveTurns.applyTo(map, frame.channel) { LiveTurns.apply(it, frame.turns, frame.full) }
            is ServerFrame.TurnGone -> map = LiveTurns.applyTo(map, frame.channel) { LiveTurns.gone(it, frame.keys) }
            else -> return false
        }
        return true
    }

    /** 打开 (刷新) 群时取这个群进行中的卡 (纯 CF 部署回空); 取不到不报错, 等长连接的帧。 */
    fun load(channel: String) {
        if (channel == MessageDb.MEMO_GROUP) return
        scope.launch {
            val r = withContext(Dispatchers.IO) { Api.call(context, GET, LiveTurns.segments(channel)) }
            val body = r.body ?: return@launch
            val turns = Frames.liveTurns(body.optJSONArray(LiveTurns.KEY_TURNS))
            map = LiveTurns.applyTo(map, channel) { LiveTurns.apply(it, turns, full = true) }
        }
    }
}

/** 正在看的群收到新消息: 去掉被它替换的 (墓碑替换或删掉原消息), 再按进行中回合卡的 key 换掉对上的那一行。 */
internal fun MutableList<ServerFrame.Msg>.takeIn(msg: ServerFrame.Msg) {
    removeAll { it.replacedBy(msg) }
    replaceLive(msg)
}

/** 合并后的群流 (或议题): messages 是已加载的消息, 对上临时卡的那一行内容已换成临时卡; tail 是还没有 ev 行的临时卡, 画在最后, 不给消息操作。 */
internal data class LiveMerged(val messages: List<ServerFrame.Msg>, val tail: List<ServerFrame.Msg>)

/** 已加载的一行在合并里的样子: 卡已不在进行中 (落定) 或撤回了算 settled, 以 ev 为准。 */
internal fun liveRow(m: ServerFrame.Msg): LiveRow {
    val state = if (m.deleted != null) null else m.card?.let { runCatching { MsgCards.parse(JSONObject(it))?.state }.getOrNull() }
    return LiveRow(m.id, LiveTurns.keyOf(m.sid, m.dedupe), m.rev, m.deleted != null || (state != null && state != LiveTurns.GOING))
}

/** 临时卡与已加载的消息合并 (切点 ui.message.card 照常画, 规则在 proto LiveTurns.plan): topic 为 null 是群流, 给了是那个议题。 */
internal fun liveMerge(msgs: List<ServerFrame.Msg>, turns: List<LiveCard<Envelope>>?, topic: Long? = null): LiveMerged {
    // 没有临时卡时不解每条的卡 (群流每次重排都走这里)
    if (turns.isNullOrEmpty()) return LiveMerged(msgs, emptyList())
    val plan = LiveTurns.plan(turns, msgs.map(::liveRow), topic)
    if (plan.empty) return LiveMerged(msgs, emptyList())
    val list = if (plan.inPlace.isEmpty()) msgs else msgs.mapIndexed { i, m -> plan.inPlace[i]?.let { inPlace(m, it.ev.toMsg()) } ?: m }
    return LiveMerged(list, plan.tail.map { it.ev.toMsg() })
}

// 顶替那一行的内容, 位置与身份照那一行 (seq, 时间, id, 自己发的, 表情反应, 议题)
private fun inPlace(row: ServerFrame.Msg, live: ServerFrame.Msg): ServerFrame.Msg =
    live.copy(seq = row.seq, ts = row.ts, id = row.id ?: live.id, cid = row.cid, group = row.group ?: live.group, mine = row.mine, reactions = row.reactions, topic = row.topic, rev = row.rev)

/** 只在临时帧里的那张卡在 ChatRoom 里的 id (没有 seq): 按 key, 没有按事件 id。 */
internal fun liveId(m: ServerFrame.Msg): String = LIVE_PREFIX + (LiveTurns.keyOf(m.sid, m.dedupe) ?: m.id.orEmpty())

internal const val LIVE_PREFIX = "live:"
