package com.hengxin.aioa.ui.chat

import android.net.Uri
import com.hengxin.aioa.ui.toAttachment
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.data.AvatarIndex
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.kitToast
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatRoom
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.ChatContextBar
import com.hengxin.aioa.kit.ChatRail
import com.hengxin.aioa.kit.ChatWorkRail
import com.hengxin.aioa.kit.ComposerChip
import com.hengxin.aioa.kit.DockedAgent
import com.hengxin.hxui.Icon
import com.hengxin.hxui.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.hxui.hxPalette
import com.hengxin.hxui.pointerTap
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.ChatPage
import com.hengxin.aioa.ui.ErrorNote
import com.hengxin.aioa.ui.ForwardDialog
import com.hengxin.aioa.ui.KeepState
import com.hengxin.aioa.ui.ProfileSheet
import com.hengxin.aioa.ui.SelectBar
import com.hengxin.aioa.ui.agents.rememberNow
import com.hengxin.aioa.ui.feed.FeedView
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.targetOf
import com.hengxin.aioa.ui.GroupNotifySheet
import com.hengxin.aioa.ui.canNotifyGroup
import com.hengxin.aioa.ui.notifyIcon
import com.hengxin.aioa.proto.Mentions
import com.hengxin.aioa.proto.notifyLabel
import com.hengxin.aioa.proto.quoteMention
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

// 群聊 / 私聊页 (#230): 界面是组件库整页聊天 ChatRoom, 这里只取数 (成员, 在线, 消息) 并把界面动作交给 ChatGroups。
// 菜单, 资料卡, 转发, 删除确认等弹层仍是 App 的件, 挂在 ChatRoom 外面
private const val NOTICE_LINES = 8
private const val ME_ID = "me"
// 待办插件迁移后群里 Agent 的 plugin 是新 id, 没升级的服务端仍是旧 id
private val TODO_PLUGINS = setOf(com.hengxin.aioa.Constants.TODO_PLUGIN, com.hengxin.aioa.proto.ProtoIds.TODO_LEGACY_ID)
private val KNOWN_VIEWS = setOf(VIEW_CHAT, VIEW_MAIL, VIEW_FEED)

@Composable
fun GroupRoomPage(model: ChatModel, open: String) {
    val g = model.groups
    val dir = g.directory
    val meta = dir.metas[open]
    val context = LocalContext.current
    val c = Aioa.colors
    val isOwner = remember { Auth.load(context)?.role == ROLE_OWNER }
    val me = Who(ME_ID, Me.label, WhoKind.Me, c.accent)
    // 群流的会话状态 (消息, 滚动位置, 展开的框) 这次打开内一直留着: 进议题, 议题列表, 群设置再回来停在原处 (#1088)
    // 上屏即读先关着, 打开时停在哪定下来 (UnreadLanding) 再开, 第一帧贴底不算读过 (#530)
    val gr = remember(open, g.visit) { g.streamOf(g.visit) { GroupRoom(ChatRoomState(me) { hhmm(System.currentTimeMillis()) }.apply { reads = false }) } }
    val room = gr.room
    // 草稿跟着群存在 ChatGroups 里: 进群设置 / 收藏再回来不丢 (#139); 选过的 @ 也在那里
    val composer = remember(open) { g.composerOf(open) }
    DisposableEffect(room) {
        room.draft = composer.text
        onDispose { composer.value = TextFieldValue(room.draft, TextRange(room.draft.length)) }
    }
    val members = rememberRoomMembers(open, meta)
    // 外接令牌 (#266): 本群在读的外接机器人 (服务端按可见, 过期与群开关筛过); 群资料变了重拉, 资料卡里改了名字或头像 (#757) 也重拉
    var ctxVersion by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    val ctxRoom by produceState<com.hengxin.aioa.proto.CtxRoomBots?>(null, open, com.hengxin.aioa.ui.ctx.CtxRoomKey.of(meta), meta?.ctx, ctxVersion) {
        value = if (meta?.ctx == false) null else com.hengxin.aioa.ui.ctx.CtxApi(context).room(open).getOrNull() ?: value
    }
    val ctxBots = ctxRoom?.bots.orEmpty()
    // 定时巡群的候选也带服务端解析的 face (#711), 与消息头像同一个
    val candidates = remember(meta, members, ctxRoom) {
        val polls = ctxRoom?.polls.orEmpty()
        MentionOps.candidates(meta, members, Me.uid, polls).map { t -> polls.firstOrNull { it.sourceId == t.sid }?.let { t.copy(face = it.face) } ?: t } +
            if (meta?.isDm == true) emptyList() else com.hengxin.aioa.ui.ctx.botTargets(ctxBots)
    }
    val atNames = remember(candidates) { MentionOps.names(candidates) }
    val roles = remember(members) { members.associate { MentionOps.USER_PREFIX + it.id to MentionOps.roleLabel(it.role) } }
    val faces = remember(members) { members.mapNotNull { m -> m.avatar?.let { MentionOps.USER_PREFIX + m.id to it } }.toMap() }
    // 通知头像索引 (#151): 群成员头像记下来, :link 进程发通知时用
    LaunchedEffect(faces) { if (faces.isNotEmpty()) withContext(Dispatchers.IO) { AvatarIndex.addMembers(context, faces) } }
    val agentSids = meta?.agents?.mapNotNull { it.sourceId }?.toSet().orEmpty()
    val owners = remember(ctxBots) { ctxBots.associateBy { it.id } }
    // 接入 Agent 的头像: 外接令牌在在读名单, 定时巡群在 polls (#711); 消息与工作中胶囊同一份 (#1147)
    val agentFaceOf: (String) -> com.hengxin.aioa.proto.AgentFace? = { id -> owners[id]?.face ?: ctxRoom?.polls?.firstOrNull { it.sourceId == id }?.face }
    // 静 (v5): 群里进行中的议题的负责人名字后写 负责人, 别的 Agent 不写种类
    val lead = if (com.hengxin.hxui.LocalChatLook.current == com.hengxin.hxui.ChatLook.Still) g.topics.lists[open]?.firstOrNull { it.open }?.track?.owner?.id else null
    val look = GroupLook(roles, agentSids, owners, lead) { colorOf(it) }
    // 走字之外, 在线状态到点 (until 过期, 等回调的截止翻超时) 那一刻也重画 (#2403): 卡头行与顶栏不停在 工作中 等下一次走字
    val tick = rememberNow()
    val now = com.hengxin.aioa.ui.rememberNowAt(tick) { g.presence.nextChange(open, it) }
    // 插件挂在消息下面的内容 (#1311 插槽 chat.message, 如消息生出来的待办): 每个群取一次
    val msgParts = com.hengxin.aioa.ui.pview.rememberMessageParts(model.views, open)
    // 议题 (#833): 群流按切点 ui.chat.topic.stream 排, 展开的收进消息与选择态的起点线跟着变; 流里新版议题卡顺手更新列表计数; 云 Agent 消息版式 (#1835) 换了也重排
    val turnLayout = com.hengxin.aioa.kit.LocalTurnLayout.current
    // 群流排法 (#2340, 外观 → 群流): 一件事一张卡时分组只问 OneCards.rows, 卡画在锚下面 (below), 议题卡换成变化一行 (body)
    val chatFlow = LocalChatFlow.current
    // 静 (新稿 v5): 时间分隔按静规则; 顶上与输入框上方不出在读名单, 议题胶囊, 工作中胶囊 (在做到哪画在回合行里, 议题走议题条)
    val stillLook = com.hengxin.hxui.LocalChatLook.current == com.hengxin.hxui.ChatLook.Still
    LaunchedEffect(gr, roles, agentSids, owners, lead, turnLayout, chatFlow, stillLook) {
        // 点开 / 收起群流的框 (#904), 展开收进议题的消息, 开成议题选择态的起点, 都重排一次
        // 进行中的回合卡 (#22166): 对上 ev 行的画在那一行的位置, 还没有 ev 行的画在最后 (liveMerge)
        snapshotFlow { Triple(liveMerge(g.messages.toList(), g.live.of(open)), g.pendingHere(), Triple(gr.threadOpen.keys.toSet(), g.topics.unfoldedIn(open), g.topics.pick?.anchor)) }.collect { (merged, wait, x) ->
            gr.sync(merged.messages, wait, me, look, System.currentTimeMillis(), x.second, anchor = x.third, tail = merged.tail, layout = turnLayout, flow = chatFlow, still = stillLook)
            gr.topicSlots.values.forEach { s -> s.topic?.takeIf { !s.end }?.let(g.topics::upsert) }
        }
    }
    // 引用 / 待办 / 别处定位: ChatGroups 翻到那条后给 seq, 这里滚过去闪一下
    LaunchedEffect(g.jump, room.messages.size) {
        val seq = g.jump ?: return@LaunchedEffect
        // 那条收在框里没露出来: 先展开, 列表重排后这里再跑一次
        if (gr.reveal(seq)) return@LaunchedEffect
        val id = gr.idOfSeq(seq) ?: return@LaunchedEffect
        room.focus(id)
        g.jump = null
    }
    UnreadLanding(g, gr)
    val scope = rememberCoroutineScope()
    // 正在输入: 字变多才报 (节流在 ChatGroups)
    LaunchedEffect(room) {
        var last = room.draft.length
        snapshotFlow { room.draft.length }.collect { n -> if (n > last) g.typing(); last = n }
    }
    // @ 实体 (#661): 手打对上候选名的当作选过; 删到实体里整段删; 底色跟着正文里还在的实体
    LaunchedEffect(room, candidates) {
        var prev = room.draft
        snapshotFlow { room.draft }.collect { d ->
            val tags = MentionOps.tags(prev, composer.picked, candidates)
            val cut = MentionOps.dropTag(prev, d, tags)
            if (cut != null) room.draft = cut
            val now = cut ?: d
            MentionOps.typed(now, candidates).forEach { t -> if (composer.picked.none { it.token == t.token }) composer.picked.add(t) }
            room.marks = MentionOps.tags(now, composer.picked, candidates)
            prev = now
        }
    }

    var forwarding by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 真人与云 Agent 点头像出资料卡 (#136), 主人在 Agent 资料卡里改名换头像; 主人点其它非真人发送者的头像直接改 (#123 #128 #121)
    var sender by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var profile by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 我接入的 Agent 点头像直接开管理弹层 (#1252), 同群资料行
    var managing by remember { mutableStateOf<com.hengxin.aioa.proto.CtxChatBot?>(null) }
    // 替换为… (#2153): 管理弹层里点替换, 关掉管理再开替换弹窗
    var replacing by remember { mutableStateOf<com.hengxin.aioa.proto.CtxChatBot?>(null) }
    var bundle by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var digestFor by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var removing by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var todo by rememberSaveable(open) { mutableStateOf(false) }
    // 信息流群 (#874): 页头下 信息流 | 聊天 换看法, 两种看法底部都是同一个输入框
    var feedChat by rememberSaveable(open) { mutableStateOf(false) }
    // 布局 v2 S04: 可读范围 sheet, ⋯ 会话菜单, 任务工作台 (S05, 状态切整页, 返回退回会话)
    var ctxOpen by remember { mutableStateOf(false) }
    var moreOpen by remember { mutableStateOf(false) }
    var notifyOpen by remember { mutableStateOf(false) }
    var bench by rememberSaveable(open) { mutableStateOf<String?>(null) }
    // 点投递状态开的临时对话 (#661)
    var chatWith by remember { mutableStateOf<Pair<com.hengxin.aioa.proto.MentionDelivery, String>?>(null) }
    // 谁贴了 (#999): 消息序号与点开的那种表情
    var whoFor by remember { mutableStateOf<Pair<Long, String>?>(null) }
    // 工作中胶囊的弹层 (#789) 与从弹层一行开的临时对话
    var pillOpen by remember { mutableStateOf(false) }
    var talkWith by remember { mutableStateOf<com.hengxin.aioa.proto.CtxChatBot?>(null) }
    // 在读名单里的此刻进度 (#807) 不随消息推来: 点开工作中胶囊时重读一次, 不轮询; 读失败留着上一份
    LaunchedEffect(pillOpen) { if (pillOpen) ctxVersion++ }
    val tp = rememberGroupTopics(model, open, room, gr, composer, meta?.isDm != true && open != MessageDb.MEMO_GROUP && meta?.isMail != true && meta?.isFeed != true)
    BackHandler(enabled = room.picked != null) { room.picked = null }
    BackHandler(enabled = room.extrasOpen) { room.extrasOpen = false }

    fun mention(t: MentionTarget) {
        val d = room.draft
        room.draft = d + (if (d.isEmpty() || d.endsWith(" ")) "" else " ") + "@${t.label} "
        if (composer.picked.none { it.token == t.token }) composer.picked.add(t)
    }
    // 文件走系统文档选择器; 图片走 KitImagePicker (#535: 可多选, 预览里可裁剪, 压到长边 2048), 写进附件目录再按文件发
    val file = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { sendFile(g, room, gr, it) } }
    val pickImages = com.hengxin.hxui.rememberKitImagePicker()
    // 拍照期间进程可能被回收 (#139): Uri 存进 saved state, 回来还认得这张照片
    var shot by rememberSaveable { mutableStateOf<Uri?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> shot?.takeIf { ok }?.let { g.sendFile(it, "") } }
    val dm = meta?.isDm == true
    val agentsHere = meta?.agents.orEmpty()
    val digests = dir.digests().filter { it.channel != open }.map { it.channel to (it.title ?: it.channel) }

    val canNotify = canNotifyGroup(model, open)
    // 引用即 @ (#259): 回复别人时自动 @ 他 (可删), 外接机器人用 ctx:<id> 让回复触发它; 引用自己的不带, 单聊没有 @
    LaunchedEffect(room.replyTo?.id) {
        val m = room.replyTo?.let { gr.msgOf(it.id) } ?: return@LaunchedEffect
        // 引用即补充 (#861): 引用链 (最多 20 层) 里有外接 Agent 发的或 @ 它的, 带那个 Agent, 自己的与别人的补充都算
        quoteChainTarget(g.messages, m.seq, ctxBots)?.let { if (!dm) mention(it); return@LaunchedEffect }
        val agent = meta?.agents?.firstOrNull { it.sourceId == m.sid }
        val token = quoteMention(m.sid, Me.uid, m.mine, agent?.let { Mentions.agent(it.keyId) }) ?: return@LaunchedEffect
        if (!dm) mention(targetOf(meta, members, m)?.takeIf { it.token == token } ?: quoteTarget(token, Names.of(m), m.sid, m.agentKind))
    }
    val handler = GroupHandler(
        g, gr, composer, meta?.canManage == true, digests,
        onForward = { forwarding = it }, onDigest = { digestFor = it }, onRemove = { removing = it },
        onSaveDrive = if (com.hengxin.aioa.ui.drive.DriveGate.on == true) { m -> m.file?.let { f -> com.hengxin.aioa.ui.drive.DriveTransfers.ui.launch { com.hengxin.aioa.ui.drive.saveChatFile(context, f) } } } else null,
        onFace = { who ->
            val m = gr.source.values.lastOrNull { (it.sid ?: it.src) == who.id }
            when {
                m == null -> Unit
                // 点头像直接进设置 (#1252): 我接入的开管理弹层, 主人点定时巡群进 Agent 设置; 别人接入的仍是资料卡 (#1213), 不进发送者登记表
                com.hengxin.aioa.proto.Ctx.isCtxSource(m.sid) -> owners[m.sid]?.takeIf { it.issuer.id == Me.uid }?.let { managing = it } ?: run { profile = m }
                isOwner && meta?.agents?.any { it.sourceId == m.sid } == true -> meta?.agents?.firstOrNull { it.sourceId == m.sid }?.let { a ->
                    g.settingsAgent = a.keyId
                    g.page = ChatPage.SETTINGS
                }
                targetOf(meta, members, m) != null -> profile = m
                isOwner && m.sid?.startsWith(MentionOps.USER_PREFIX) == false -> sender = m
            }
        },
        topicActions = tp::actions,
        onFaceLong = { who -> gr.source.values.lastOrNull { (it.sid ?: it.src) == who.id }?.let { m -> targetOf(meta, members, m)?.let(::mention) } },
        faces = faces,
        body = { m, fg -> gr.oneTopics[m.seq]?.let { d -> TopicDeltaRow(d, now, { g.topics.show(open, d.topic.id) }) } ?: GroupBody(model, open, m, fg, MentionOps.namesOf(m.mentions, candidates, atNames), onBundle = { bundle = m }, parts = msgParts[m.seq], botOf = owners::get) },
        below = { m ->
            // 一件事一张卡 (#2340): 锚下面画卡, 取代投递状态行 (投递状态收进卡的过程)
            val one = gr.oneCards[m.seq]
            val delivery = one == null && m.mine && m.deleted == null && m.seq > 0 && com.hengxin.aioa.proto.MentionDeliveries.tracked(m.mentions).isNotEmpty()
            // 知识库引用 (#953): 服务端核对过的 data.kb, ok 的议题可点打开, 其余一行 "另有 N 条引用不可见"
            val kb = if (m.deleted == null) com.hengxin.aioa.proto.KbRefs.chips(m.kb) else com.hengxin.aioa.proto.KbChips(emptyList(), 0)
            // 表情反应 (#999, 切点 ui.chat.message.reactions): 点了贴上或取消, 长按看谁贴了
            val rx = if (m.deleted == null) com.hengxin.aioa.proto.Reactions.parse(m.reactions) else emptyList()
            if (one == null && !delivery && kb.empty && rx.isEmpty()) null
            else ({
                androidx.compose.foundation.layout.Column(horizontalAlignment = if (m.mine) androidx.compose.ui.Alignment.End else androidx.compose.ui.Alignment.Start) {
                    if (one != null) OneCardBelow(open, one, gr.oneLatest, g.presence.typingIn(open, now), now, agentFaceOf, { d -> chatWith = d to m.text }, gr::foldedMsg) { r -> mention(com.hengxin.aioa.ui.ctx.botTargets(ctxBots).firstOrNull { it.token == r.id } ?: quoteTarget(r.id, r.name, r.id)) }
                    if (delivery) DeliveryLine(open, m.seq, model.pause.paused) { chatWith = it to m.text }
                    ReactionRow(rx, Me.uid, { e -> GroupReactions.toggle(scope, context, g, m.seq, e) }, { e -> whoFor = m.seq to e })
                    if (!kb.empty) KbRefLine(kb, { k -> if (k.topic > 0) g.topics.show(k.room, k.topic) else if (k.room == open) g.jumpTo(k.seq) else g.openAt(k.room, k.seq) })
                }
            })
        },
        onMoreMenu = { moreOpen = true },
        // 长按菜单顶上的快捷表情 (#999, 切点 ui.chat.message.react.pick); 撤回的, 系统提示行与本机待发的不给
        reactTop = { m, close -> if (m.deleted != null || m.seq <= 0 || m.systemLine) null else ({ ReactPickRow(com.hengxin.aioa.proto.Reactions.parse(m.reactions), Me.uid) { e -> GroupReactions.toggle(scope, context, g, m.seq, e); close() } }) },
        // 接入 Agent 的头像只画服务端解析的 face (#711, 同 @ 候选, 成员栏与 Web)
        agentFace = { who -> agentFaceOf(who.id) },
        mention = if (dm) null else ({ if (!room.draft.endsWith("@")) room.draft = room.draft + (if (room.draft.isEmpty() || room.draft.endsWith(" ")) "@" else " @") }),
        unreadAbove = { reachUnread(scope, g, gr) },
        extras = listOf(
            ChatAction("image", "图片") {
                scope.launch {
                    val imgs = try {
                        pickImages(com.hengxin.hxui.KitPickOptions(com.hengxin.hxui.KitCrop.Optional, multiple = true))
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        kitToast("没发出去: ${e.message ?: "读不了这张图片"}", error = true)
                        emptyList()
                    }
                    imgs.forEach { img -> sendFile(g, room, gr, withContext(Dispatchers.IO) { img.toAttachment(context) }) }
                }
            },
            ChatAction("camera", "拍照") {
                val d = File(context.filesDir, Photos.DIR).apply { mkdirs() }
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", File(d, "${Photos.PREFIX}${System.currentTimeMillis()}.jpg"))
                shot = uri
                runCatching { camera.launch(uri) }.onFailure { kitToast("没有可用的相机") }
            },
            ChatAction("folder", "文件") { file.launch(arrayOf("*/*")) },
        ) + if (dm || open == MessageDb.MEMO_GROUP) emptyList() else listOf(
            // 接入 Agent (#565, 主人: "在 "更多" 里都要有一个选项是 "接入 Agent""): 与群成员的 + 进同一个接入页
            ChatAction("agent", Constants.CONNECT_AGENT) { g.settingsConnect = true; g.page = ChatPage.SETTINGS },
        ),
    )
    val live = if (model.online) g.presence.line(open, now) else null
    val peer = meta?.peer?.takeIf { dm }?.let { PeopleOnline.snapshot().label(it, now) }
    val listening = if (model.online) g.presence.listening(open, now) else emptySet()
    val typingWho = if (model.online) g.presence.typing(open, now) else null
    // 看得到但没加入的项目里的群 (#309): 发一条就成为成员
    val view by model.projects.view.collectAsState()
    val outsider = view.placeOf(open)?.first?.joined == false
    val atQuery = MentionOps.query(room.draft, candidates.map { it.label })
    SideEffect {
        val picked = room.picked
        room.subtitle = if (picked != null) "" else live ?: roomSub(meta, model.online, peer, roomAgentCount(ctxRoom, meta))
        room.live = live != null
        // 布局 v2 S03: 返回不带计数
        room.badge = 0
        room.hint = when {
            outsider -> "发言即加入"
            dm || stillLook -> "发消息"
            else -> "发消息, 输入 @ 叫人或 Agent"
        }
        room.names = !dm
        room.typing = typingWho?.let { t -> Who(t.id, t.name, if (look.isAgent(t.id)) WhoKind.Agent else WhoKind.Person, colorOf(t.id)) }
        // 驻留区: 正在监听本群的 Agent, 头像带光环
        room.docked = meta?.agents.orEmpty().filter { it.keyId in listening }.map { a ->
            val sid = a.sourceId ?: a.keyId
            DockedAgent(Who(sid, MentionOps.agentName(a), WhoKind.Agent, colorOf(sid), role = com.hengxin.aioa.Constants.CLOUD_AGENT), true, "正在监听")
        }
        // 坞芯片 (S08): 点名的 Agent, ✕ 去掉点名; 说明写明它仍读全群
        val named = composer.picked.filter { it.agent }
        // 芯片带回调, 每次新建都不相等: 只在点名变了时换, 免得 SideEffect 写状态引起无限重组
        if (room.chips.map { it.id } != named.map { it.token }) {
            room.chips = named.map { t -> ComposerChip(t.token, t.label, "at-sign") { composer.picked.remove(t); room.draft = room.draft.replace("@${t.label} ", "") } }
        }
        room.chipNote = agentsHere.filter { a -> named.any { it.label == MentionOps.agentName(a) } && open in a.reads }
            .joinToString("、") { MentionOps.agentName(it) }.let { if (it.isEmpty()) "" else "$it 仍读全群, 点名只是让它先看这条" }
    }
    val title = room.picked?.let { if (tp.picking) "开成议题 · 已选 ${it.size} 条" else "已选 ${it.size} 条" } ?: meta?.title ?: open
    val unknownView = meta?.view?.takeIf { it !in KNOWN_VIEWS }
    // 上下文条与工作轨 (S04): 只在聊天视图, 有 Agent 时
    val ctxItems = rememberContextItems(open, agentsHere, g.messages.size)
    val tasks = model.tasksIn(open)
    // 输入框上方的工作轨 (#712, 同 Web ChatAgentRail): 工作中的桥接 Agent 与它此刻在做什么; 画在这里的不再进上面的工作轨
    val working = if (model.online) g.presence.workRail(open, now) else emptyList()
    // 卡在做 / 需要你看的 Agent 这会儿没在线动态也进胶囊 (#789, 切点 ui.chat.agent.work)
    val pill = if (model.online) com.hengxin.aioa.ui.ctx.workPill(working, ctxBots, com.hengxin.aioa.ui.ctx.threadCards(g.messages), agentFaceOf) else emptyList()
    // 胶囊没了就收起弹层, 否则下次有进度时弹层会自己弹出
    LaunchedEffect(pill.isEmpty()) { if (pill.isEmpty()) pillOpen = false }
    val rail = railOf(agentsHere, listening, typingWho?.takeIf { t -> working.none { it.id == t.id } }, tasks.firstOrNull { it.state == com.hengxin.aioa.Constants.TASK_RUNNING })
    bench?.let { id -> TaskBench(model, id) { bench = null }; return }
    val todoGroup = meta?.agents?.any { it.plugin in TODO_PLUGINS } == true
    val other: (@Composable BoxScope.() -> Unit)? = when {
        // 进群设置再回来时停在原来的位置; 换群或退出群后是新的一页
        meta?.isMail == true -> ({ KeepState("chat:mail:${g.visit}") { MailRoom(g, g.messages.lastOrNull()?.let { "${it.seq}:${it.text}" }, Modifier.fillMaxSize()) } })
        meta?.isFeed == true && !feedChat -> ({ KeepState("chat:feed:$open:${g.visit}") { FeedView(g.messages, open, Modifier.fillMaxSize()) { text, reply -> g.replyTo = reply; g.send(text) } } })
        todoGroup && todo -> ({
            KeepState("chat:todo:$open") {
                // 看 "全部待办" 时来源消息可能在别的群: 本群就地定位, 别的群进去再定位
                com.hengxin.aioa.ui.todo.TodoBoardSlot(model.spaces, model.views, open, { ch, seq -> todo = false; if (ch == open) g.jumpTo(seq) else g.openAt(ch, seq) }, Modifier.fillMaxSize())
            }
        })
        else -> null
    }
    // 邮件, 信息流, 待办看法没有逐条上屏的线程: 打开与新消息都算整群读过 (同 Web markRead, #530)
    val whole = other != null
    LaunchedEffect(whole, g.messages.lastOrNull()?.seq) { if (whole) g.messages.maxOfOrNull { it.seq }?.let(g::seen) }
    val picked = room.picked
    // 外观 → 聊天样式选 静 时群聊整页套静皮, 消息行换静排法 (#2559, 新稿 v5); QQ / Multica 照原排法; 邮件, 信息流, 待办看法照旧
    val still = other == null && stillLook
    CompositionLocalProvider(LocalFeedTags provides (meta?.tags ?: com.hengxin.aioa.ui.feed.DEFAULT_TAGS)) { com.hengxin.aioa.kit.StillChat(room = true, on = still) {
        ChatRoom(
            room, handler, title, modifier = Modifier.imePadding(),
            banner = {
                val err = g.error ?: dir.error
                if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), onDismiss = { g.clearError() })
                meta?.notice?.takeIf { it.isNotBlank() && picked == null }?.let { NoticeBar(open, it) }
                if (picked == null && !still) com.hengxin.aioa.ui.ctx.readersLine(ctxBots)?.let { com.hengxin.aioa.ui.ctx.CtxReadersBar(it) }
                // 不认识的展示方式 (规范 §11): 先按聊天显示, 提示升级 (#139)
                unknownView?.let { v -> Text("这个群的展示方式 \"$v\" 需要新版 App 或插件, 先按聊天显示。", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), maxLines = 2) }
                if (meta?.isFeed == true && picked == null) com.hengxin.aioa.ui.feed.FeedModeTabs(feedChat) { feedChat = it }
                // 装了待办插件的群: 顶上切 聊天 / 待办
                if (todoGroup && meta?.isMail != true && meta?.isFeed != true) com.hengxin.aioa.ui.todo.ChatTodoTabs(todo) { todo = it }
                // 群里有进行中的议题时顶栏下常驻议题条 (#2534, 新稿 v5), 点开进议题页
                if (tp.enabled && picked == null && other == null) g.topics.lists[open]?.firstOrNull { it.open }?.let { t -> TopicBarView(t) { g.topics.show(open, t.id) } }
                // 静 (v5) 没有上下文条与工作轨: 谁在读看群信息, 在做到哪画在回合行里, 在干活从页头副行进
                if (picked == null && other == null && ctxItems.isNotEmpty() && !still) {
                    ChatContextBar(ctxItems, { ctxOpen = true })
                    // 点工作轨: 有任务进工作台, 否则是 Agent 资料 (同一张可读范围表)
                    rail?.let { r -> ChatWorkRail(r, { tasks.firstOrNull()?.let { bench = it.id } ?: run { ctxOpen = true } }) }
                }
            },
            composerTop = {
                val q = atQuery
                if (q == null && picked == null && other == null && !still) pill.takeIf { it.isNotEmpty() }?.let { rows ->
                    // 原位定位 (#1835): 胶囊写 "名字 工作中 · 跳到它的消息 ↓", 点了直接跳到它最近那张卡; 顶到最新照旧弹层
                    val jump = if (turnLayout == com.hengxin.aioa.kit.TurnLayout.Locate) com.hengxin.aioa.kit.turnRailJump(com.hengxin.aioa.kit.TurnLayoutOut(emptyList(), emptyMap(), gr.turnLatest), rows.map { it.id to it.name }) { cs -> gr.idOfSeq(cs)?.let { gr.source[it] }?.let { m -> m.card?.let { c -> runCatching { com.hengxin.aioa.proto.MsgCards.parse(org.json.JSONObject(c)) }.getOrNull()?.face?.upd } ?: m.ts } ?: 0L } else null
                    WorkPill(rows, { if (jump != null) g.jumpTo(jump.second) else pillOpen = true }, photo = { a -> rememberAvatarBitmap(a) }, label = jump?.let { com.hengxin.aioa.kit.TurnLayouts.pillLine(it.first) })
                }
                // 等你批准的任务 (归到本会话的): 卡在坞上方, 一次一张
                if (q == null && picked == null && other == null) tasks.firstOrNull { it.approval(null) != null }?.let { t ->
                    TaskApproval(model, t, { bench = t.id }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
                }
                if (q == null && picked == null && other == null) tp.Switch()
                // 信息流看法里输入框上方一行群里最新一句人话 (不算推送), 点了切到聊天 (同 Web)
                if (q == null && meta?.isFeed == true && !feedChat) g.messages.lastOrNull { it.feed == null && it.deleted == null && it.text.isNotBlank() }?.let { m ->
                    com.hengxin.aioa.ui.feed.FeedLastTalk(Names.of(m), m.text.lineSequence().filterNot { it.startsWith("> ") }.joinToString(" ")) { feedChat = true }
                }
                if (q != null && candidates.isNotEmpty() && picked == null) MentionList(MentionOps.filter(candidates, q)) { t ->
                    room.draft = room.draft.dropLast(q.length + 1) + "@${t.label} "
                    if (composer.picked.none { it.token == t.token }) composer.picked.add(t)
                }
            },
            bottom = when {
                // 信息流群的封面墙下面照样是输入框 (#874), 别的看法 (邮件, 待办) 不要输入框
                other != null && meta?.isFeed != true -> ({})
                picked != null && tp.picking -> ({ tp.Bar() })
                picked != null -> ({ SelectBar(model, open, picked.mapNotNull { id -> gr.source[id]?.seq }.toSet()) { room.picked = null } })
                else -> null
            },
            body = other,
            actions = { if (tp.enabled && picked == null && !still) TopicEntry(g.topics.openCount(open)) { g.page = ChatPage.TOPICS } },
            // 群的 Git 仓库 (#845, 切点 ui.chat.header.repo) 排在副行前; 静下在干活弹层的入口也在副行 (#2584, 工作中胶囊去掉了)
            subLead = roomSubLead(meta?.effectiveRepo?.url?.takeIf { picked == null && !dm }, pill.takeIf { still && picked == null && other == null }.orEmpty(), { u -> com.hengxin.aioa.browser.Browser.open(context, u) }) { pillOpen = true },
        )
    } }
    tp.Overlays(meta?.effectiveRepo?.url, candidates)
    if (ctxOpen) ContextSheet(model, open, agentsHere, ctxItems, meta?.canTune != false) { ctxOpen = false }
    // 在干活 (#2559, 新稿 v5): 从下升起的静弹层, 点一行开和它的临时对话
    WorkSheet(pillOpen && pill.isNotEmpty(), pill, { r -> owners[r.id]?.let { b -> pillOpen = false; talkWith = b } }, { pillOpen = false }, photo = { rememberAvatarBitmap(it) })
    talkWith?.let { b -> AgentChatSheet(b, b.name, null) { talkWith = null } }
    if (moreOpen) ActionSheet(
        meta?.title ?: open,
        listOfNotNull(
            SheetAction("users", if (dm) "聊天信息" else "群信息") { moreOpen = false; g.page = ChatPage.SETTINGS },
            model.notify.rules.mode(open).takeIf { canNotify }?.let { m -> SheetAction(notifyIcon(m), "提醒", notifyLabel(m)) { moreOpen = false; notifyOpen = true } },
        ),
        { moreOpen = false },
    )
    if (notifyOpen) GroupNotifySheet(model, open) { notifyOpen = false }
    // 定时巡群 (agent:<keyId>) 的名单不给 keyId, 按名字认 (#754)
    whoFor?.let { (seq, e) -> ReactWhoSheet(com.hengxin.aioa.proto.Reactions.parse(g.messages.firstOrNull { it.seq == seq }?.reactions), Me.uid, e) { whoFor = null } }
    chatWith?.let { (d, text) -> AgentChatSheet(owners[d.id], d.shown, d, text, ctxRoom?.polls?.takeIf { d.id.startsWith(com.hengxin.aioa.proto.Mentions.AGENT_PREFIX) }?.firstOrNull { it.name == d.name }) { chatWith = null } }
    forwarding?.let { m -> ForwardDialog(model, m) { forwarding = null } }
    profile?.let { m ->
        val bot = m.sid?.takeIf { com.hengxin.aioa.proto.Ctx.isCtxSource(it) }?.let(owners::get)
        ProfileSheet(model, open, m, members, ::mention, if (isOwner && bot == null) ({ profile = null; sender = m }) else null, { profile = null }, bot, candidates.firstOrNull { it.sid == bot?.id && bot != null }) { ctxVersion++ }
    }
    GroupRoomCtxSheets(managing, replacing, owners, ctxRoom?.featured ?: com.hengxin.aioa.proto.AgentFeatured.DEFAULT, { managing = it }, { replacing = it }) { ctxVersion++ }
    bundle?.let { m -> m.bundle?.let { b -> BundleView(b, m.seq) { bundle = null } } }
    sender?.let { m -> SenderEditSheet(m.sid.orEmpty(), Names.of(m), dir) { sender = null } }
    digestFor?.let { m ->
        ActionSheet("收录到", digests.map { (key, label) -> SheetAction("sparkles", label) { g.forward(m, key); digestFor = null } }, { digestFor = null })
    }
    removing?.let { m ->
        val admin = meta?.canManage == true
        // 管理员删全员, 其他人只删本机 (#139, 规范 message-pages §8; 服务端也只放行管理员的全员删除)
        com.hengxin.hxui.KitConfirm(
            true, "删除这条消息?", onConfirm = { g.remove(m, if (admin) MessageDb.DELETE_MODE else MessageDb.LOCAL_MODE); removing = null },
            onDismiss = { removing = null },
            description = if (admin) "群里所有人都看不到了, 不能恢复。" else "只从本机删除, 群里其他人仍能看到。",
            action = "删除", danger = true,
        )
    }
}

/** 选了图片 / 文件: 带上正在回复的那条与输入框里的字作说明, 然后清空。 */
private fun sendFile(g: com.hengxin.aioa.ui.ChatGroups, room: ChatRoomState, gr: GroupRoom, uri: Uri) {
    g.replyTo = room.replyTo?.let { gr.msgOf(it.id) }
    g.sendFile(uri, room.draft)
    room.draft = ""
    room.replyTo = null
}

/** 群公告条 (#133): 一行, 点开最多 8 行。 */
@Composable
private fun NoticeBar(group: String, notice: String) {
    val c = Aioa.colors
    var open by rememberSaveable(group) { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().pointerTap { open = !open }.padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon("megaphone", hxPalette().chart3, 16.dp)
        Text("群公告: $notice", c.text, 13, Modifier.weight(1f), maxLines = if (open) NOTICE_LINES else 1)
        Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, 14.dp)
    }
}
