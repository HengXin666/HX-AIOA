package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.ui.ctx.CtxApi
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.proto.FileRef
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.ProgressCards
import com.hengxin.aioa.ui.cloudagent.CaMedia
import com.hengxin.aioa.ui.cloudagent.MediaList
import com.hengxin.aioa.ui.agents.rememberNow
import org.json.JSONObject
import com.hengxin.aioa.data.MessageDb
import com.hengxin.hxui.ChatLook
import com.hengxin.hxui.LocalChatLook
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatNote
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.isMe
import com.hengxin.hxui.pointerTap
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatGroups
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.FILE_TEXT_PREFIX
import com.hengxin.aioa.ui.feed.FeedBubble
import com.hengxin.aioa.ui.pview.MessagePart
import com.hengxin.aioa.ui.pview.MessageSlot

private const val MUTED = 0.65f
private const val CODE_BG = 0.1f
private val CONV_AVATAR = 24.dp

/** 能不能撤回: 自己的 2 分钟内, 管理员随时 (服务端再校验)。 */
fun canRecall(msg: ServerFrame.Msg, admin: Boolean, now: Long = System.currentTimeMillis()): Boolean =
    msg.seq > 0 && (admin || (msg.mine && now - msg.ts <= Constants.RECALL_WINDOW_MS))

/**
 * 群聊对 ChatRoom 动作的回应; 每次组合新建, 拿到的都是最新的群资料与回调。
 * 长按菜单 (回复, 复制由 ChatRoom 内置) 按两端同一张表 (#530): 转发, 收藏, 多选, 撤回, 删除, 更多 (精选, 存到网盘, 议题)。
 */
internal class GroupHandler(
    private val g: ChatGroups,
    private val gr: GroupRoom,
    private val composer: ComposerState,
    private val admin: Boolean,
    private val digests: List<Pair<String, String>>,
    private val onForward: (ServerFrame.Msg) -> Unit,
    private val onDigest: (ServerFrame.Msg) -> Unit,
    private val onRemove: (ServerFrame.Msg) -> Unit,
    private val onSaveDrive: ((ServerFrame.Msg) -> Unit)?,
    private val onFace: (Who) -> Unit,
    private val onFaceLong: (Who) -> Unit,
    // 议题 (#833, 切点 ui.chat.topic.menu): 拉出议题, 放进议题…
    private val topicActions: (ServerFrame.Msg) -> List<ChatAction> = { emptyList() },
    private val faces: Map<String, String>,
    private val body: @Composable (ServerFrame.Msg, Color) -> Unit,
    private val extras: List<ChatAction>,
    private val onMoreMenu: () -> Unit = {},
    private val mention: (() -> Unit)? = null,
    private val unreadAbove: () -> Unit = {},
    // 接入 Agent 的头像 (#711): 本群在读名单里服务端解析好的 face, 查不到 (已结束, 系统来源) 为 null
    private val agentFace: (Who) -> com.hengxin.aioa.proto.AgentFace? = { null },
    // 气泡下面一行 (#661): 自己发的 @ 的投递状态
    private val below: (ServerFrame.Msg) -> (@Composable () -> Unit)? = { null },
    // 长按菜单顶上的快捷表情 (#999)
    private val reactTop: (ServerFrame.Msg, () -> Unit) -> (@Composable () -> Unit)? = { _, _ -> null },
) : ChatRoomHandler {
    override fun menuTop(msg: ChatMsg, close: () -> Unit): (@Composable () -> Unit)? = gr.msgOf(msg.id)?.let { reactTop(it, close) }
    // 进行中还没落定的回合卡 (#22166) 没有 seq: 不出长按菜单 (回复, 转发, 多选, 删除...), 不能勾选, 不能左滑引用
    override fun actionable(msg: ChatMsg): Boolean = msg.id !in gr.live
    override fun after(msg: ChatMsg): (@Composable () -> Unit)? {
        val status = gr.source[msg.id]?.let(below)
        // 云 Agent 消息版式 原位定位 (#1835): 它之后的短回复带定位键, 点了跳到它最近那张卡并闪一下
        val card = gr.turnLocate[msg.id]
        val mine = gr.source[msg.id]?.mine == true
        val head: (@Composable () -> Unit)? = if (status == null && card == null) null else ({
            status?.invoke()
            if (card != null) com.hengxin.aioa.kit.KitTurnLocateKey(mine, { g.jumpTo(card) })
        })
        // 我 @ 桥接 Agent 的那条下面 "已回复 N 条" (#904), 点了跳到框
        val roots = gr.rootRows[msg.id] ?: return head
        return { head?.invoke(); RootReplyRow(roots) { g.jumpTo(it) } }
    }
    // 桥接线程 (#861) 里的各条缩进并画竖线, 与群流分开
    override fun inThread(msg: ChatMsg): Boolean = gr.threadMsgs.containsKey(msg.id)
    override fun threadGap(msg: ChatMsg): Boolean = gr.threadMsgs[msg.id] == true
    override fun turnLink(msg: ChatMsg): Boolean = gr.turnLink.containsKey(msg.id)
    // 框的块头 (#904, 切点 ui.chat.thread.multi) 画在框里第一条露出的消息上方; 回合卡不再收进最新卡, 各在原位
    override fun before(msg: ChatMsg): (@Composable () -> Unit)? {
        // 云 Agent 消息版式 顶到最新 (#1835): 卡原位置一行淡提示 "Hark 的消息已移到最新 ↓ (14:52 更新)", 点了跳过去闪一下
        val h = gr.turnMoved[msg.id]
        val name = h?.let { x -> gr.idOfSeq(x.card)?.let { gr.source[it] }?.let { Names.of(it) } ?: x.from }
        // 离得近 (#29821): 不写那行字, 画虚线起点, 中间几条由 turnLink 接着画到卡
        val moved: (@Composable () -> Unit)? = if (h == null) null else ({ com.hengxin.aioa.kit.KitTurnMovedHint(name.orEmpty(), MsgCards.timeText(h.upd, rememberNow()), { g.jumpTo(h.card) }, near = h.near) })
        val t = gr.threadRows[msg.id] ?: return moved
        return { moved?.invoke(); ThreadFoldRow(t.label, t.open, t.toggle) { gr.toggleThread(t.key) } }
    }

    override suspend fun send(msg: ChatMsg): Boolean {
        // 点 ! 重发: 认领过的待发按 cid 重发 (上传的重新上传)
        gr.cidOf(msg.id)?.let { cid -> g.pending.firstOrNull { it.cid == cid } }?.let { p ->
            g.retry(p)
            return g.pending.firstOrNull { it.cid == p.cid }?.failed != true
        }
        g.replyTo = msg.replyTo?.let { gr.msgOf(it) }
        val tokens = MentionOps.tokens(msg.text, composer.picked)
        composer.picked.clear()
        val before = g.pending.size
        val ok = g.send(msg.text, tokens)
        if (g.pending.size > before) g.pending.lastOrNull()?.let { gr.claim(msg.id, it.cid) }
        return ok
    }

    override fun actions(msg: ChatMsg): List<ChatAction> {
        // 一件事一张卡里折进卡的那几条 (#2394) 不在群流里, 也照它们自己给菜单
        val m = gr.msgOf(msg.id) ?: return emptyList()
        val dir = g.directory
        // 两端同一张表 (#530, chat-rules 第 4 条, 同 Web #2563): 转发, 收藏, 多选, 撤回, 删除, 更多 (精选, 存到网盘, 议题); 回复 / 复制由 ChatRoom 放在最前
        return buildList {
            add(ChatAction("forward", "转发") { onForward(m) })
            add(ChatAction("star", if (dir.isFavorite(m.seq)) "取消收藏" else "收藏") { dir.toggleFavorite(m) })
            add(ChatAction("square-check", "多选") { gr.room.picked = setOf(msg.id) })
            if (canRecall(m, admin)) add(ChatAction("undo-2", "撤回") { g.remove(m, MessageDb.RECALL_MODE) })
            add(ChatAction("trash-2", "删除", danger = true) { onRemove(m) })
            if (digests.size == 1) add(ChatAction("sparkles", "精选", more = true) { g.forward(m, digests[0].first) })
            else if (digests.isNotEmpty()) add(ChatAction("sparkles", "精选", more = true) { onDigest(m) })
            if (m.file != null) onSaveDrive?.let { save -> add(ChatAction("hard-drive", "存到网盘", more = true) { save(m) }) }
            addAll(topicActions(m).map { it.copy(more = true) })
        }
    }

    override fun onAvatar(who: Who) = onFace(who)
    override val onAvatarLong: ((Who) -> Unit) get() = onFaceLong
    // 切点 ui.chat.message.swipe 的 core (#689, 对标 QQ 左滑引用): 引用这条, @ 由引用即 @ 带上 (GroupRoomPage 的 replyTo 监听)
    override val onSwipe: ((ChatMsg) -> Unit) get() = { m -> if (m.id !in gr.live && gr.source[m.id]?.deleted == null) gr.room.replyTo = m }
    override fun onBack() { if (gr.room.picked != null) gr.room.picked = null else g.close() }
    // ⋯ 是会话菜单 (布局 v2 S03), 点标题 = 资料
    override fun onMore() = onMoreMenu()
    override fun onTitle() { if (gr.room.picked == null) g.page = com.hengxin.aioa.ui.ChatPage.SETTINGS }
    override val onMention: (() -> Unit)? get() = mention
    override fun extras(): List<ChatAction> = extras
    override fun onReachTop() = g.loadOlder()
    override fun onUnreadAbove() = unreadAbove()
    // 上屏即读 (#530): 贴底 (最后一行) 时整页都算看到, 含折进卡里的与没有自己一行的; 往上翻时只认露出来的那条
    override fun onSeen(id: String) {
        val top = if (id == gr.room.messages.lastOrNull()?.id) g.messages.maxOfOrNull { it.seq } else gr.msgOf(id)?.seq ?: seqOf(id)
        top?.let(g::seen)
    }
    override fun onQuote(id: String) { seqOf(id)?.let { s -> g.jumpTo(s, g.replyIdOf(s)) } }

    // 每条都由 App 画 (#462): 自己是账号头像, 别人是主人设的图 > 成员头像 > 品牌 > 中性人形; 不落回组件库只认 id 的默认
    override fun avatar(who: Who): (@Composable (Dp) -> Unit) =
        if (who.isMe) { size: Dp -> SelfAvatar(size) }
        else { size: Dp ->
            val f = agentFace(who)
            // 接入 Agent 生成过头像 (#757) 时不画品牌, 兜底种子用它
            SenderFace(who.id, who.name, size, avatar = f?.avatar ?: faces[who.id], agent = who.kind == com.hengxin.aioa.kit.WhoKind.Agent, brand = if (f?.seed != null) null else com.hengxin.aioa.ui.groupinfo.faceBrand(f), seed = f?.seed)
        }

    override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? {
        gr.pendingOf[msg.id]?.let { p ->
            val note = pendingNote(p) ?: return null
            return { fg: Color ->
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(p.text, fg, 15, maxLines = Int.MAX_VALUE)
                    if (p.failed) ChatNote(note, fg) else Text(note, fg.copy(alpha = MUTED), 12)
                }
            }
        }
        // 进行中的回合卡 (#22166) 与消息同一个正文 (GroupBody → MsgCardView, 切点 ui.message.card)
        val m = gr.source[msg.id] ?: gr.live[msg.id] ?: return null
        return { fg: Color -> body(m, fg) }
    }
}

/**
 * 一条群消息的正文 (ChatRoom 自定义正文): 转发来源, 合并转发卡片, 推送卡片, HTML 卡片, 文件卡 + Markdown,
 * 跳转目标 "打开", 插件按钮; 下面挂插件经插槽 chat.message 给这条的内容 (如它生出来的待办, #122 #1311)。
 */
@Composable
internal fun GroupBody(model: ChatModel, group: String, m: ServerFrame.Msg, fg: Color, atNames: List<String>, onBundle: () -> Unit, parts: List<MessagePart>, botOf: ((String) -> com.hengxin.aioa.proto.CtxChatBot?)? = null) {
    val c = Aioa.colors
    val muted = fg.copy(alpha = MUTED)
    // 自己的链接跟气泡字色只在气泡排法 (QQ, 静在群聊外按 QQ 画); Multica 排法不套气泡, 链接同别人用主色 (#797)
    val md = MdColors(fg, muted, if (m.mine && LocalChatLook.current != ChatLook.Multica) fg else c.accent, fg.copy(alpha = CODE_BG), atNames)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        m.fwd?.let { Text("转发自 ${it.src}", muted, 12) }
        val bundle = m.bundle
        val html = m.html
        // 派活进度卡 (#636): 卡片顶替那一行文字
        val progress = m.progress?.let { runCatching { ProgressCards.parse(JSONObject(it)) }.getOrNull() }
        // 聚合卡片 (#685): 正文只留标题那一行 (摘要里的正文与附件说法给通知与列表), 下面按顺序画卡片, 同 Web MessageItem;
        // 回合卡 (#687, 带 face): #15364 起照普通发言套气泡, 不写标题行
        // 回调前因动态开张的回合卡 (#712) 还没有部件, 有 face 照画
        val card = m.card?.let { runCatching { MsgCards.parse(JSONObject(it)) }.getOrNull() }?.takeIf { it.parts.isNotEmpty() || it.face != null }
        val topic = remember(m.topicCard, m.topicEnd) { topicOf(m) }
        when {
            topic != null -> {
                val (t, end) = topic
                val tp = model.groups.topics
                // 静 (v5): 议题变化只是一行议题条, 同页顶的那条; 整张议题卡在议题页里
                if (com.hengxin.aioa.kit.LocalStillRoom.current) TopicEventView(t) { tp.show(group, t.id) }
                else TopicCardView(t, end, rememberNow(), t.id in tp.unfoldedIn(group), { tp.show(group, t.id) }, { tp.toggleFold(group, t.id) }, topicFace)
            }
            progress != null -> ProgressCardView(progress, rememberNow())
            card != null -> {
                // 桥接回合 (#15364): 回的话和别的发言一样在气泡里, 字色跟气泡; 不写标题行
                val turn = card.face != null
                // 看对话 (#2120 一, 同 Web TurnCardView 的 conv 状态): 卡自己开临时窗口, 嵌卡上盖的那段会话
                var conv by remember(m.seq) { mutableStateOf<Pair<com.hengxin.aioa.proto.MsgCardConv, Long>?>(null) }
                if (!turn) MarkdownText(m.text.substringBefore('\n'), md)
                MsgCardView(
                    card, fg, { MarkdownText(it, md) }, { list -> MediaList(list.map { CaMedia(it.kind, it.name, it.url, it.mime, it.size) }) },
                    file = { f -> FileCard(FileRef(f.id, f.name, f.size, f.mime), fg) },
                    bitmap = { x -> x.file?.let { f -> cardBitmap(FileRef(f.id, f.name, f.size, f.mime)) } },
                    // 分段卡片 (#861): 我那段是账号头像, Agent 段按名字认品牌
                    segAvatar = { s -> if (s.user) SelfAvatar(CONV_AVATAR) else com.hengxin.aioa.kit.KitAvatar(s.who.orEmpty(), CONV_AVATAR, com.hengxin.aioa.kit.Face.Agent(com.hengxin.aioa.kit.brandOf(s.who.orEmpty(), ""))) },
                    segTime = ::hhmm,
                    // 回合卡里的补充气泡带补充人头像 (#29821); 旧卡没记 uid 时按主人画
                    insAvatar = { uid, name -> if (uid != null) PersonFace(uid, name, CONV_AVATAR) else SelfAvatar(CONV_AVATAR) },
                    onConv = if (botOf != null) { c, f -> conv = c to f.at } else null,
                )
                // 卡上 conv.grant 是裸令牌 id, 在读名单的 id 带 ctx: 前缀 (#2212 修过的同一个坑)
                conv?.let { (c, at) -> AgentChatSheet(botOf?.invoke(com.hengxin.aioa.proto.Ctx.sourceId(c.grant)), com.hengxin.aioa.proto.MsgCards.CONV_TITLE, null, conv = c, turnAt = at) { conv = null } }
            }
            bundle != null -> Box(Modifier.pointerTap(onBundle)) { BundleCard(bundle) }
            m.feed != null -> { FeedBubble(m, group) {}; m.acts?.let { NoticeActs(it) } }
            html != null -> HtmlCard(html)
            else -> {
                m.file?.let { FileCard(it, fg) }
                // 只发文件时正文就是 "[文件] 名字", 有文件卡就不重复
                if (m.file == null || !m.text.startsWith(FILE_TEXT_PREFIX)) MarkdownText(m.text, md)
                // 提醒直达: 消息带跳转目标 (data.open 或站内 data.url) 就给 "打开"
                m.nav?.let { n -> HxButton("打开", { NavRouter.open(NavCodec.parse(n)) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "external-link") }
                m.acts?.let { NoticeActs(it) }
            }
        }
        if (m.deleted == null) MessageSlot(model.views, parts, m.mine)
    }
}

/** 回合卡宫格里一张群图的缩略位图 (小图自动下载, 同聊天里的缩略图)。 */
@Composable
private fun cardBitmap(f: FileRef): ImageBitmap? {
    val context = LocalContext.current.applicationContext
    val b by produceState<ImageBitmap?>(null, f.id) { value = imageOf(context, f, THUMB_PX, autoImage(f)) }
    return b
}

