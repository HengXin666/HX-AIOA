package com.hengxin.aioa.proto

// 协议 v1 的客户端视图, 只保留界面与通知用得到的字段; 对应 protocol/src/v1/{event,task,frames}.ts

// kind: 外接令牌发的消息由服务端盖上 Agent 种类 (#586), 读法 AgentKinds.sourceKind
// mode: 外接令牌消息上服务端盖的接入方式 (#904, bridge / readwrite / readonly), 群流按它分桥接与非桥接排法
// face: Agent 来源的头像 (#1839, 服务端切点 agent.face 的结果), 手机系统推送照它画
data class SourceRef(val id: String, val name: String, val icon: String?, val type: String? = null, val kind: String? = null, val mode: String? = null, val face: AgentFace? = null)

// act: 点了直接调插件界面动作 (#223), 为空就按 url 或事件动作处理
data class EventAction(val id: String, val label: String, val style: String?, val url: String?, val act: NoticeAct? = null)

/** 通知按钮要调的插件界面动作: POST plugin-view/{plugin}/{view}, call 为按钮 id; args 是原始 JSON; input 是输入框提示 (有就先输入一句)。 */
data class NoticeAct(val plugin: String, val view: String, val args: String?, val input: String? = null)

/** 实时通知 data.live (#223, protocol/src/v1/live.ts): 按 dedupeKey 原地更新, 进行中常驻。 */
data class LiveInfo(val ongoing: Boolean, val value: Int?, val max: Int?, val until: Long?, val silent: Boolean)

data class PromptOption(val id: String, val label: String, val style: String?)

data class Prompt(
    val id: String,
    val question: String,
    val options: List<PromptOption>,
    val allowText: Boolean,
    val danger: Boolean,
    val expires: Long?,
    val expired: Boolean,
)

data class TaskSnapshot(
    val id: String,
    val agent: String,
    val title: String,
    val summary: String?,
    val subject: String?,
    val state: String,
    val progress: Double?,
    val step: String?,
    val prompt: Prompt?,
    val result: String?,
    val error: String?,
    val created: Long,
    val updated: Long,
    /** 任务所在的群 (G11): 任务事件落进的群, 只由服务端填写。 */
    val channel: String? = null,
)

/** 统一事件信封。data 按 kind 拆开: event/report 用 title 等, metric 用 values, task 用 task。 */
data class Envelope(
    val id: String,
    val seq: Long,
    val ts: Long,
    val kind: String,
    val source: SourceRef,
    val subject: String?,
    val channel: String?,
    val priority: String,
    val groupKey: String?,
    val actions: List<EventAction>,
    val resolved: Boolean,
    val route: String?,
    val title: String,
    val summary: String?,
    val severity: String?,
    val status: String?,
    val url: String?,
    val values: Map<String, Double>,
    val task: TaskSnapshot?,
    val dedupeKey: String? = null,
    val markdown: String? = null,
    val html: String? = null,
    val cid: String? = null,
    // 统一推送卡片 data.feed 的原始 JSON, 由 ui/feed 解析
    val feed: String? = null,
    // 邮件群的一封信: data.mail 的原始 JSON, 总览里点开时按邮件详情渲染
    val mail: String? = null,
    val reply: MsgRef? = null,
    val fwd: FwdInfo? = null,
    // 墓碑: recall / delete, 以及被替换那条的旧序号
    val deleted: String? = null,
    val deletedSeq: Long = 0,
    // 发送者账号 id (人发的聊天消息)
    val by: String? = null,
    val file: FileRef? = null,
    // @ 提醒 (#131): uid, agent:<keyId>, all
    val mentions: List<String> = emptyList(),
    val bundle: Bundle? = null,
    // 跳转目标 data.open (link/NavTarget 的 JSON 原文), 旧服务端只给 url
    val open: String? = null,
    val live: LiveInfo? = null,
    // 定时本机提醒 data.remind.at (#223): 到这个时刻才弹
    val remind: Long? = null,
    // 原地落定的版本号 (#1463): 回合卡落定时 seq 不变, 补拉游标按 max(seq, rev)
    val rev: Long = 0,
    // 派活进度卡 data.progress 原文 (#636), 由 proto/ProgressCard.kt 解
    val progress: String? = null,
    // 聚合卡片 data.card 原文 (#685), 由 ui/chat/MsgCardView.kt 解
    val card: String? = null,
    // 议题 (#833): 信封上的 topic (发进议题的消息) 与议题卡的 data.topic 原文, 由 ui/chat/TopicModel.kt 解
    val topic: Long? = null,
    val topicData: String? = null,
    // 系统提示行 data.systemLine (#894 额度预警与同组切换): 画成居中小字, 同撤回那行
    val systemLine: Boolean = false,
    // 属于哪条协作线程 (#2595, proto/ThreadFold): 线程步骤或接着线程回的回合卡, 议题流里收成一行
    val thread: String? = null,
    // 知识库引用 data.kb (#953): 服务端按发消息的令牌核对过的 KbRef 数组原文, 由 proto/KbRefs.kt 解
    val kb: String? = null,
    // 表情反应 (#999): 信封上的 reactions 原文 (JSON 数组), 由 proto/Reactions.kt 解; 没人贴时为 null
    val reactions: String? = null,
)

/** 消息附件: 字节在服务端 R2, 消息里只有引用。 */
data class FileRef(val id: String, val name: String, val size: Long, val mime: String) {
    val image get() = mime.startsWith("image/")

    fun toJson(): org.json.JSONObject = org.json.JSONObject().put("id", id).put("name", name).put("size", size).put("mime", mime)

    companion object {
        fun parse(o: org.json.JSONObject?): FileRef? {
            val id = o?.optString("id")?.ifEmpty { null } ?: return null
            return FileRef(id, o.optString("name").ifEmpty { id }, o.optLong("size"), o.optString("mime").ifEmpty { "application/octet-stream" })
        }
    }
}

/** 合并转发 (#132): 只存引用与前几条摘要, 详情按 refs 批量取。 */
data class Bundle(val from: String, val count: Int, val refs: List<Long>, val head: List<BundleLine>) {
    fun toJson(): org.json.JSONObject = org.json.JSONObject().put("from", from).put("count", count)
        .put("refs", org.json.JSONArray(refs))
        .put("head", org.json.JSONArray(head.map { org.json.JSONObject().put("src", it.src).put("text", it.text) }))

    companion object {
        fun parse(o: org.json.JSONObject?): Bundle? {
            val arr = o?.optJSONArray("refs") ?: return null
            val refs = (0 until arr.length()).map { arr.optLong(it) }.filter { it > 0 }
            val h = o.optJSONArray("head")
            val head = (0 until (h?.length() ?: 0)).mapNotNull { h?.optJSONObject(it) }.map { BundleLine(it.optString("src"), it.optString("text")) }
            return Bundle(o.optString("from"), o.optInt("count", refs.size), refs, head)
        }
    }
}

data class BundleLine(val src: String, val text: String)

/** 发合并转发时帧里带的: 来源群名与被转发消息的 seq。 */
data class BundleSend(val from: String, val seqs: List<Long>)

/** 引用的快照: 原消息的序号, 来源与摘要; id 在原消息换了新 seq (卡落定, 回执并卡) 时用来找它 (#2143)。 */
data class MsgRef(val seq: Long, val src: String, val text: String, val id: String? = null)

/** 转发: 原消息的来源与时间。 */
data class FwdInfo(val src: String, val ts: Long)

data class OverviewItem(val ev: Envelope, val count: Int, val ids: List<String>)

data class Overview(val layers: Map<String, List<OverviewItem>>, val tasks: List<TaskSnapshot>, val generatedAt: Long)

data class AgentStatus(val id: String, val name: String, val online: Boolean, val lastSeen: Long)
