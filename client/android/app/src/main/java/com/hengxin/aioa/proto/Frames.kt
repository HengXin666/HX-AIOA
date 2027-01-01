package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

private const val KEY_T = "t"
private const val KEY_SEQ = "seq"
private const val KEY_TS = "ts"
private const val KEY_CID = "cid"
private const val KEY_BODY = "body"
private const val KEY_KIND = "kind"
private const val KEY_TEXT = "text"
private const val KIND_TEXT = "text"
private const val KEY_POINTS = "points"
private const val KEY_AID = "aid"
private const val T_OVERVIEW = "overview"
private const val T_EV = "ev"
private const val T_TASK = "task"
private const val KEY_SID = "sid"
private const val KEY_FROM = "from"
private const val KEY_COLS = "cols"
private const val KEY_ROWS = "rows"
private const val KEY_CHANNEL = "channel"

sealed interface ServerFrame {
    /** v 为 0 表示旧 /ws 端点; v1 流还带服务端时间与会话。 */
    /** resync: 断线太久, 本地 seq < floor 的缓存可能漏了删除, 要丢掉。 */
    /** uid: 当前账号 id, 与消息的 by 比较认出自己发的。 */
    data class Welcome(val head: Long, val v: Int = 0, val now: Long = 0, val session: String? = null, val resync: Boolean = false, val floor: Long = 0, val uid: String? = null, val name: String? = null, val compat: Compat? = null, val hasUser: Boolean = false, val avatar: String? = null, val trunc: Boolean = false) : ServerFrame
    // group: 事件的 channel, 即消息所在的群; 旧消息与本机发出的没有
    data class Msg(
        val seq: Long,
        val ts: Long,
        val src: String,
        val text: String,
        val cid: String?,
        val group: String? = null,
        val reply: MsgRef? = null,
        val fwd: FwdInfo? = null,
        // 推送方给的 HTML 卡片 (周报之类), 在沙箱 WebView 里渲染
        val html: String? = null,
        // 事件 id: 同 id 的新版本 (更新, 撤回) 换新 seq, 本地据此替换旧行
        val id: String? = null,
        val deleted: String? = null,
        val deletedSeq: Long = 0,
        val file: FileRef? = null,
        // 是不是自己 (当前账号) 发的; 来源 id (user:<uid> / Agent 来源 id), 用来按 id 取最新名字
        val mine: Boolean = false,
        val sid: String? = null,
        // 统一推送卡片 (data.feed 原始 JSON)
        val feed: String? = null,
        val mentions: List<String> = emptyList(),
        val bundle: Bundle? = null,
        // 气泡上 "打开" 的跳转目标 (link/NavTarget 的 JSON), 来自 data.open 或站内 data.url
        val nav: String? = null,
        // 插件消息上的按钮 (#223): 带插件动作的 actions 原始 JSON, 由 link/NoticeCard 解
        val acts: String? = null,
        // 外接令牌发的消息上服务端盖的 Agent 种类 (#586), 令牌结束后身份标仍按它
        val agentKind: String? = null,
        // 同上盖的接入方式 (#904): bridge 时群流收成桥接框
        val agentMode: String? = null,
        // 派活进度卡 data.progress 原文 (#636), 同一张卡换内容时同 id 换新 seq
        val progress: String? = null,
        // 聚合卡片 data.card 原文 (#685), 同一个去重键原地换内容时同 id 换新 seq
        val card: String? = null,
        // 议题 (#833): topic 是发进议题的消息所在议题 (群流不显示); topicCard 是议题卡 / 结论卡的 data.topic 原文, topicEnd 为结论卡
        val topic: Long? = null,
        val topicCard: String? = null,
        val topicEnd: Boolean = false,
        // 来源自带的图形与来源类型 (#859): 系统发送者与 Webhook 的头像图形 (proto/SenderLook)
        val srcIcon: String? = null,
        val srcType: String? = null,
        // 系统提示行 (#894): 群里居中小字一行, 不画头像与气泡
        val systemLine: Boolean = false,
        // 属于哪条协作线程 (#2595, proto/ThreadFold): 议题流里收成一行 "t7 新回复 · 打开线程"
        val thread: String? = null,
        // 知识库引用 (#953): data.kb 原文 (JSON 数组), 群聊气泡下一行按 proto/KbRefs.kt 画
        val kb: String? = null,
        // 表情反应 (#999): reactions 原文, 气泡下一行按 proto/Reactions.kt 画
        val reactions: String? = null,
        // 原地落定的版本号 (#1463) 与去重键 (#22166): 只在内存里 (帧来的), 进行中回合卡的临时帧按它们对上这一行; 本机库不存, 读出来是 0 / null
        val rev: Long = 0,
        val dedupe: String? = null,
        // 提醒判定的输入 (#528, 同协议 alertOf): 发送人账号 by, 来源类型 stype (含 user), 推送源优先级, 事件带定时提醒 (data.remind); 本机库 v7 存成列
        val by: String? = null,
        val stype: String? = null,
        val priority: String? = null,
        val remind: Boolean = false,
    ) : ServerFrame
    /** 表情反应变了 (#999): 整条消息的 reactions 一起下发, 以它为准覆盖本地。 */
    data class Reacted(val frame: ReactionFrame) : ServerFrame
    data class Sent(val cid: String, val seq: Long, val ts: Long) : ServerFrame
    data class Err(val code: String, val text: String, val aid: String? = null) : ServerFrame
    data class Metric(val subject: String, val points: List<MetricPoint>, val history: Boolean) : ServerFrame
    data class Probes(val subjects: List<String>) : ServerFrame
    data class Hosts(val hosts: List<HostCard>) : ServerFrame
    data class Ev(val ev: Envelope) : ServerFrame
    data class Task(val task: TaskSnapshot) : ServerFrame
    data class ActOk(val aid: String, val state: String) : ServerFrame
    data class OverviewFrame(val overview: Overview, val raw: String = "") : ServerFrame
    // 工作台与设置暂不渲染, 只把原文交给上层, 以后接 #5 时再细化
    data class SpaceUpdate(val id: String, val deleted: Boolean, val raw: String) : ServerFrame
    data class Settings(val raw: String) : ServerFrame
    data class Agents(val agents: List<AgentStatus>) : ServerFrame
    /** chat 为变化的那一行群资料 (#129), 旧服务端不带, 收到后照旧重拉; faces 为换了头像的人 (#468, 发送者 id -> 头像 id, 空串是去掉)。 */
    data class ChatSync(val topic: String, val channel: String?, val chat: JSONObject? = null, val faces: Map<String, String> = emptyMap()) : ServerFrame
    /** 项目模型 (#259); full 为整份帧里 full 那个对象 (ProjectsView 原文), 写缓存用。 */
    data class Projects(val frame: ProjectsFrame, val full: JSONObject? = null) : ServerFrame
    /** 本人其它设备的已读位置 (#129)。 */
    data class ChatRead(val channel: String, val read: Long) : ServerFrame
    data class AgentActive(val channel: String, val keyId: String, val active: Long) : ServerFrame
    /** 凭据第一次被用上 (#534): ref 是外接令牌 id 或群密钥 keyId, 接入页据此从 "正在等待接入" 变成已接入。 */
    data class AgentJoined(val channel: String, val ref: String, val name: String) : ServerFrame
    /** 本群在读变了 (#1913 派活, 报到, 收回): 服务端按本人视图推的整份在读 (同 GET chats/{群}/ctx), 就地换, 不再重读。 */
    data class CtxBots(val channel: String, val view: JSONObject) : ServerFrame
    /** 插件数据有变: 按 rev 增量拉。 */
    // owner: 共享给我的所有者那份变了 (#204), 按 ?owner= 拉
    data class PDataSync(val plugin: String, val coll: String, val rev: Long, val owner: String? = null) : ServerFrame
    // 手机感知的要求变了 (#223), 重拉 GET sense
    data object SenseSync : ServerFrame
    /** 共享变了 (收到邀请, 被接受, 被撤销): 重拉共享列表。 */
    data object ShareSync : ServerFrame
    /** 群里谁在监听 / 输入; until 为 0 表示长连在线, 否则到点自动消失。 */
    data class Presence(val channel: String, val listening: List<PresenceEntry>, val typing: List<PresenceEntry>) : ServerFrame
    /** 真人在线 (#139): full 为连上时的全量; 否则 online 的人上线了, seen 的人下线了 (值为最近在线时间)。 */
    data class Online(val full: Boolean, val online: List<String>, val seen: Map<String, Long>) : ServerFrame
    data class TaskLog(val taskId: String, val role: String, val kind: String, val text: String?, val ts: Long) : ServerFrame
    // 终端: d 为 base64 字节, 原样交给 xterm; 断线接回 (#126) 凭 resume, 输出按字节序号 seq 补发去重
    data class TermReady(val sid: String, val resume: String?, val from: Long?, val trunc: Boolean) : ServerFrame
    data class TermData(val sid: String, val d: String, val seq: Long?) : ServerFrame
    /** 另一端断了, 会话还在: 稍后 term_attach 接回。 */
    data class TermDetach(val sid: String, val reason: String?) : ServerFrame
    data class TermFile(val sid: String, val json: JSONObject) : ServerFrame
    /** Docker 面板 (#206): dk_res / dk_log / dk_end 原样交给 TermDocker。 */
    data class TermDocker(val sid: String, val json: JSONObject) : ServerFrame
    data class TermClose(val sid: String, val reason: String?) : ServerFrame
    /** 插件放行, 启用, 停用, 撤销, 换版本; change 原样交给上层。 */
    data class PluginUpdate(val id: String, val change: String) : ServerFrame
    /** 探针一键更新的阶段 (#206 #488), 只发给在看这台主机的客户端; 解码与校验在 proto/ProbeUpdates.kt。 */
    data class ProbeUpdate(val status: ProbeStatus) : ServerFrame
    /** 某条提示词被改或恢复默认 (#313), 只有主账号的提示词页用。 */
    data class Prompts(val item: PromptItem) : ServerFrame
    /** 特化模型表变了 (#1780: 选中, 新增, 改一步, 还原, 删除); 选中一换每份提示词的生效正文都可能变, 提示词页据此重拉。 */
    data class PromptModels(val state: SpecModelsState) : ServerFrame
    /** 自己发的 @ 投递状态变了 (#1169), item 与 GET chats/{ch}/mentions/{seq} 的一项同形。 */
    data class MentionStatus(val channel: String, val seq: Long, val item: MentionDelivery) : ServerFrame
    /** 外接令牌的接入链接第一次被读取 (#1169), 推给颁发人。 */
    data class CtxGrantOpened(val id: String) : ServerFrame
    /** 某个 hxoad 连接的工作区心跳变了或重新上线 (#1169), conn 是不透明的连接 id, 端上按本群映射判断要不要重取。 */
    data class WorkspaceUpdate(val conn: String) : ServerFrame
    /** 云 Agent 网关回调到达 (#1169), 推给该接入的主人。 */
    data class CaReply(val gateway: String, val messageId: String, val status: String) : ServerFrame
    /** 进行中的回合卡 (#22166, 协议 live-turn.ts): 这些卡新出现或改了 (同 key 整张换); full 为真是这个群此刻的全部。没有 seq, 不落库, 不推进游标, 不响铃 (:link 不理)。 */
    data class Turn(val channel: String, val turns: List<LiveCard<Envelope>>, val full: Boolean) : ServerFrame
    /** 这些卡不再进行中 (落定或退回 ev), 删掉临时卡。 */
    data class TurnGone(val channel: String, val keys: List<String>) : ServerFrame
}

data class MetricPoint(val ts: Long, val values: Map<String, Double>)

/** 主机卡片: 探针每 10 分钟的快照, online=false 时 seen 为最后在线时间。 */
data class HostCard(
    val subject: String,
    val online: Boolean,
    val seen: Long,
    val hostname: String?,
    val ip: String?,
    val os: String?,
    val arch: String?,
    val cores: Int?,
    val memTotal: Double?,
    val diskTotal: Double?,
    val bootAt: Long?,
    val last: MetricPoint?,
    val avail: Double?,
    /** 探针本机开了终端且 key 有 probe:shell 权限。 */
    val shell: Boolean = false,
    /** 心跳条: 每格 24 分钟, 从旧到新 (g/y/r/n), 最后一格截至 beatsAt。 */
    val beats: String? = null,
    val beatsAt: Long? = null,
    /** 探针版本 (#184); null 是更早的探针, 不认远程更新。 */
    val pv: Int? = null,
    /** 主人开了探针自动更新 (Hub 填): 上线时版本落后就自动远程更新。 */
    val auto: Boolean = false,
)

// 与 protocol/src/index.ts 及 protocol/src/v1/frames.ts 保持一致, 协议改动先改那边; 未知 t 忽略
object Frames {
    const val PING = "ping"
    const val PONG = "pong"

    fun parse(raw: String): ServerFrame? {
        if (raw == PONG) return null
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        return runCatching { decode(o) }.getOrNull()
    }

    private fun decode(o: JSONObject): ServerFrame? {
        return when (o.optString(KEY_T)) {
            "welcome" -> ServerFrame.Welcome(o.optLong("head"), o.optInt("v"), o.optLong("now"), o.optString("session").ifEmpty { null }, o.optBoolean("resync"), o.optLong("floor"), o.optString("uid").ifEmpty { null }, o.optJSONObject("user")?.optString("display")?.ifEmpty { null }, o.optJSONObject("compat")?.let { Compat(it.optString("level"), it.optString("msg").ifEmpty { null }) },
                // 账号的头像 (#142): 侧栏账号头用, 不用另问 /me
                o.has("user"), o.optJSONObject("user")?.optString("avatar")?.ifEmpty { null },
                // 补拉被截断 (#531): 离线期间超过补拉上限, 旧服务端不带
                o.optBoolean("trunc"))
            "msg" -> ServerFrame.Msg(
                seq = o.getLong(KEY_SEQ),
                ts = o.getLong(KEY_TS),
                src = o.optString("src"),
                text = o.optJSONObject(KEY_BODY)?.optString(KEY_TEXT).orEmpty(),
                cid = o.optString(KEY_CID).ifEmpty { null },
            )
            "sent" -> ServerFrame.Sent(o.optString(KEY_CID), o.getLong(KEY_SEQ), o.getLong(KEY_TS))
            "err" -> ServerFrame.Err(o.optString("code"), o.optString(KEY_TEXT), o.optString(KEY_AID).ifEmpty { null })
            "metric" -> parseMetric(o)
            "probes" -> ServerFrame.Probes(V1Decode.strings(o.optJSONArray("subjects")))
            "hosts" -> ServerFrame.Hosts(parseHosts(o.optJSONArray("hosts") ?: JSONArray()))
            T_EV -> ServerFrame.Ev(V1Decode.envelope(o.getJSONObject(T_EV)))
            T_TASK -> ServerFrame.Task(V1Decode.task(o.getJSONObject(T_TASK)))
            "act_ok" -> ServerFrame.ActOk(o.getString(KEY_AID), o.optString("state"))
            T_OVERVIEW -> o.getJSONObject(T_OVERVIEW).let { ServerFrame.OverviewFrame(V1Decode.overview(it), it.toString()) }
            "space_update" -> ServerFrame.SpaceUpdate(o.optString("id"), o.optBoolean("deleted"), o.toString())
            "settings" -> ServerFrame.Settings(o.optJSONObject("settings")?.toString() ?: "{}")
            "chat_sync" -> ServerFrame.ChatSync(o.optString("topic"), o.optString(KEY_CHANNEL).ifEmpty { null }, o.optJSONObject("chat"), FaceFill.changes(o))
            "projects" -> ServerFrame.Projects(ProjectsDecode.frame(o), o.optJSONObject("full"))
            "chat_read" -> ServerFrame.ChatRead(o.optString(KEY_CHANNEL), o.optLong("read"))
            "agent_active" -> ServerFrame.AgentActive(o.optString(KEY_CHANNEL), o.optString("keyId"), o.optLong("active"))
            "agent_joined" -> ServerFrame.AgentJoined(o.optString(KEY_CHANNEL), o.optString("ref"), o.optString("name"))
            "ctx_bots" -> o.optJSONObject("view")?.let { ServerFrame.CtxBots(o.optString(KEY_CHANNEL), it) }
            "sense_sync" -> ServerFrame.SenseSync
            "pdata_sync" -> ServerFrame.PDataSync(o.optString("plugin"), o.optString("coll"), o.optLong("rev"), o.optString("owner").ifEmpty { null })
            "share_sync" -> ServerFrame.ShareSync
            "online" -> ServerFrame.Online(
                o.optBoolean("full"),
                o.optJSONArray("online")?.let { a -> (0 until a.length()).mapNotNull { a.optString(it).ifEmpty { null } } }.orEmpty(),
                o.optJSONObject("seen")?.let { s -> s.keys().asSequence().associateWith { s.optLong(it) }.filterValues { it > 0 } }.orEmpty(),
            )
            "presence" -> ServerFrame.Presence(o.optString(KEY_CHANNEL), presence(o.optJSONArray("listening")), presence(o.optJSONArray("typing")))
            "agents" -> ServerFrame.Agents(V1Decode.agents(o.optJSONArray("agents")))
            "task_log" -> o.getJSONObject("entry").let { e ->
                ServerFrame.TaskLog(o.getString("taskId"), e.optString("role"), e.optString("kind"), e.optString(KEY_TEXT).ifEmpty { null }, e.optLong(KEY_TS))
            }
            "term_ready" -> ServerFrame.TermReady(
                o.getString(KEY_SID),
                o.optString("resume").ifEmpty { null },
                if (o.has(KEY_FROM)) o.optLong(KEY_FROM) else null,
                o.optBoolean("trunc"),
            )
            "term" -> ServerFrame.TermData(o.getString(KEY_SID), o.getString("d"), if (o.has(KEY_SEQ)) o.optLong(KEY_SEQ) else null)
            "term_detach" -> ServerFrame.TermDetach(o.getString(KEY_SID), o.optString("reason").ifEmpty { null })
            "term_close" -> ServerFrame.TermClose(o.getString(KEY_SID), o.optString("reason").ifEmpty { null })
            "plugin_update" -> ServerFrame.PluginUpdate(o.optString("id"), o.optString("change"))
            "probe_update_status" -> ProbeStatusDecode.decode(o)?.let { ServerFrame.ProbeUpdate(it) }
            Reactions.FRAME -> Reactions.frame(o)?.let { ServerFrame.Reacted(it) }
            "prompts" -> o.optJSONObject("item")?.let(PromptsDecode::item)?.let { ServerFrame.Prompts(it) }
            "prompt-models" -> SpecModelsDecode.reply(o)?.let { ServerFrame.PromptModels(it) }
            PushFrames.MENTION_STATUS -> o.optJSONObject("item")?.let(MentionDeliveries::item)?.let { ServerFrame.MentionStatus(o.optString(KEY_CHANNEL), o.optLong(KEY_SEQ), it) }
            PushFrames.CTX_GRANT -> ServerFrame.CtxGrantOpened(o.optString("id"))
            PushFrames.WORKSPACE_UPDATE -> ServerFrame.WorkspaceUpdate(o.optString("conn"))
            PushFrames.CA_REPLY -> ServerFrame.CaReply(o.optString("gateway"), o.optString("messageId"), o.optString("status"))
            LiveTurns.FRAME -> turnFrame(o)
            LiveTurns.GONE_FRAME -> o.optString(KEY_CHANNEL).ifEmpty { null }?.let { ch ->
                o.optJSONArray(LiveTurns.KEY_KEYS)?.let { a -> ServerFrame.TurnGone(ch, (0 until a.length()).mapNotNull { a.opt(it) as? String }) }
            }
            // 终端文件侧栏 (#206): fs_res / fs_data / fs_ack / fs_done / fs_cancel 原样交给 TermFs; dk_* 交给 TermDocker
            else -> when {
                !o.has(KEY_SID) -> null
                o.optString(KEY_T).startsWith("fs_") -> ServerFrame.TermFile(o.getString(KEY_SID), o)
                o.optString(KEY_T).startsWith("dk_") -> ServerFrame.TermDocker(o.getString(KEY_SID), o)
                else -> null
            }
        }
    }

    /** turn 帧 (同协议 parseTurnFrame): 没有群或 turns 不是数组整帧不认; 坏的一项丢掉。 */
    private fun turnFrame(o: JSONObject): ServerFrame.Turn? {
        val ch = o.optString(KEY_CHANNEL).ifEmpty { null } ?: return null
        val arr = o.optJSONArray(LiveTurns.KEY_TURNS) ?: return null
        return ServerFrame.Turn(ch, liveTurns(arr), o.optBoolean(LiveTurns.KEY_FULL))
    }

    /** GET chats/{channel}/turns 回包与 turn 帧里的 turns 同形: [{ key, ev }]。 */
    fun liveTurns(arr: JSONArray?): List<LiveCard<Envelope>> = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
        val t = arr?.optJSONObject(i) ?: return@mapNotNull null
        val key = t.opt("key") as? String ?: return@mapNotNull null
        val ev = t.optJSONObject(T_EV)?.let { runCatching { V1Decode.envelope(it) }.getOrNull() } ?: return@mapNotNull null
        LiveCard(key, ev.id, ev.ts, ev.rev, ev.topic, ev.kind == com.hengxin.aioa.Constants.KIND_METRIC, ev)
    }

    private fun presence(arr: JSONArray?): List<PresenceEntry> = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
        arr!!.optJSONObject(i)?.let { PresenceEntry(it.optString("id"), it.optString("name"), it.optLong("until"), CtxWork.parse(it.optJSONObject("work"))) }
    }

    private fun parseMetric(o: JSONObject): ServerFrame.Metric {
        val arr = o.optJSONArray(KEY_POINTS) ?: JSONArray()
        val points = (0 until arr.length()).map { i -> point(arr.getJSONObject(i)) }
        return ServerFrame.Metric(o.optString("subject"), points, o.optBoolean("history"))
    }

    private fun point(p: JSONObject): MetricPoint {
        val v = p.getJSONObject("values")
        return MetricPoint(p.getLong(KEY_TS), v.keys().asSequence().associateWith { v.getDouble(it) })
    }

    private fun parseHosts(arr: JSONArray): List<HostCard> = (0 until arr.length()).mapNotNull { i ->
        val h = arr.optJSONObject(i) ?: return@mapNotNull null
        val info = h.optJSONObject("info") ?: JSONObject()
        fun str(k: String) = info.optString(k).ifEmpty { null }
        fun num(k: String) = if (info.has(k)) info.optDouble(k) else null
        HostCard(
            subject = h.optString("subject"),
            online = h.optBoolean("online"),
            seen = h.optLong("seen"),
            hostname = str("hostname"),
            ip = str("ip"),
            os = str("os"),
            arch = str("arch"),
            cores = num("cores")?.toInt(),
            memTotal = num("memTotal"),
            diskTotal = num("diskTotal"),
            bootAt = num("bootAt")?.toLong(),
            last = h.optJSONObject("last")?.let { runCatching { point(it) }.getOrNull() },
            avail = if (h.has("avail")) h.optDouble("avail") else null,
            shell = info.optBoolean("shell"),
            beats = h.optString("beats").ifEmpty { null },
            beatsAt = if (h.has("beatsAt")) h.optLong("beatsAt") else null,
            pv = num("pv")?.toInt(),
            auto = h.optBoolean("auto"),
        )
    }

    /** 声明当前在看的主体, 空列表表示不看了; 页面离开或进入后台时必须发空列表。 */
    fun watch(subjects: List<String>): String = JSONObject().put(KEY_T, "watch").put("subjects", JSONArray(subjects)).toString()

    /** 发消息: channel 为目标群 (备忘不写), reply / fwd 为被引用 / 被转发消息的 seq; mentions 为 @ 记号, bundle 为合并转发。 */
    fun send(cid: String, text: String, channel: String? = null, reply: Long? = null, fwd: Long? = null, file: String? = null, mentions: List<String> = emptyList(), bundle: BundleSend? = null, topic: Long? = null): String {
        val o = JSONObject()
            .put(KEY_T, "send")
            .put(KEY_CID, cid)
            .put(KEY_BODY, JSONObject().put(KEY_KIND, KIND_TEXT).put(KEY_TEXT, text))
        channel?.let { o.put(KEY_CHANNEL, it) }
        reply?.let { o.put("reply", it) }
        fwd?.let { o.put("fwd", it) }
        file?.let { o.put("file", it) }
        if (mentions.isNotEmpty()) o.put("mentions", JSONArray(mentions))
        bundle?.let { o.put("bundle", JSONObject().put("from", it.from).put("seqs", JSONArray(it.seqs))) }
        topic?.let { o.put("topic", it) }
        return o.toString()
    }

    /** 开终端会话: ticket 是输入密码换来的 60 秒票据。 */
    /** kind 为 "dk" 是 Docker 页的会话 (#206): 探针不开 pty, 只挂 dk_* 帧。 */
    fun termOpen(sid: String, subject: String, ticket: String, cols: Int, rows: Int, kind: String? = null): String =
        JSONObject().put(KEY_T, "term_open").put(KEY_SID, sid).put("subject", subject).put("ticket", ticket).put(KEY_COLS, cols).put(KEY_ROWS, rows)
            .apply { kind?.let { put("kind", it) } }.toString()

    fun term(sid: String, b64: String): String = JSONObject().put(KEY_T, "term").put(KEY_SID, sid).put("d", b64).toString()

    fun termResize(sid: String, cols: Int, rows: Int): String =
        JSONObject().put(KEY_T, "term_resize").put(KEY_SID, sid).put(KEY_COLS, cols).put(KEY_ROWS, rows).toString()

    fun termClose(sid: String): String = JSONObject().put(KEY_T, "term_close").put(KEY_SID, sid).toString()

    /** 免密接回: resume 是上次 term_ready 给的一次性凭证, from 是已收到的输出字节数。 */
    fun termAttach(sid: String, subject: String, resume: String, from: Long, cols: Int, rows: Int): String =
        JSONObject().put(KEY_T, "term_attach").put(KEY_SID, sid).put("subject", subject).put("resume", resume).put(KEY_FROM, from)
            .put(KEY_COLS, cols).put(KEY_ROWS, rows).toString()

    /** 流控: 告诉探针已收到 seq 之前的输出。 */
    fun termAck(sid: String, seq: Long): String = JSONObject().put(KEY_T, "term_ack").put(KEY_SID, sid).put(KEY_SEQ, seq).toString()

    fun typing(channel: String): String = JSONObject().put(KEY_T, "typing").put(KEY_CHANNEL, channel).toString()

    fun ack(seq: Long): String = JSONObject().put(KEY_T, "ack").put(KEY_SEQ, seq).toString()

    /** 后台安静开关 (#2224, 同协议 QuietFrame)。 */
    fun quiet(on: Boolean): String = JSONObject().put(KEY_T, "quiet").put("on", on).toString()

    /** 用户对任务的动作, aid 用于幂等; 危险动作需要 confirm。 */
    fun act(aid: String, taskId: String, kind: String, option: String? = null, text: String? = null, confirm: Boolean = false): String {
        val o = JSONObject().put(KEY_T, "act").put(KEY_AID, aid).put("taskId", taskId).put(KEY_KIND, kind)
        option?.let { o.put("option", it) }
        text?.let { o.put(KEY_TEXT, it) }
        if (confirm) o.put("confirm", true)
        return o.toString()
    }

    fun overview(): String = JSONObject().put(KEY_T, T_OVERVIEW).toString()

    fun reg(pushToken: String): String = JSONObject().put(KEY_T, "reg").put("pushToken", pushToken).toString()
}

/** 握手档位: ok 兼容, update 建议更新, floor 低于支持窗口 (新功能灰掉), blocked 被拒。 */
data class Compat(val level: String, val msg: String?) {
    val limited get() = level == "floor" || level == "blocked"
}
